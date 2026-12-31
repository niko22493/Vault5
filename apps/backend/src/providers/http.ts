import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { z } from 'zod';
import {
  SourceError,
  normalizePath,
  toSourceError,
  type ByteRange,
  type SourceEntry,
  type SourceProvider,
  type SourceStat,
} from './types.ts';
import { t } from '../i18n.ts';

const MAX_REDIRECTS = 5;
const HEADERS_TIMEOUT_MS = 20_000;
/** Las controla el transporte: permitir cambiarlas rompería los rangos. */
const RESERVED_HEADERS = ['host', 'range', 'connection', 'content-length', 'accept-encoding'];

export const httpConfigSchema = z.object({
  baseUrl: z.url({ protocol: /^https?$/ }).refine(
    (value) => {
      const url = new URL(value);
      return url.username === '' && url.password === '';
    },
    { error: () => t`Las credenciales van en las cabeceras, no en la URL.` },
  ),
  headers: z
    .record(
      z.string().regex(/^[A-Za-z0-9-]{1,128}$/),
      z
        .string()
        .max(2048)
        .regex(/^[^\r\n]*$/),
    )
    .refine(
      (headers) =>
        Object.keys(headers).every((key) => !RESERVED_HEADERS.includes(key.toLowerCase())),
      { error: () => t`No se pueden fijar estas cabeceras: ${RESERVED_HEADERS.join(', ')}.` },
    )
    .default({}),
});
export type HttpConfig = z.infer<typeof httpConfigSchema>;

/**
 * Los orígenes de la LAN son legítimos aquí, pero las direcciones de enlace
 * local no: en la nube dan acceso a los metadatos y credenciales de la máquina.
 */
export async function assertAllowedTarget(url: URL): Promise<void> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SourceError('FORBIDDEN_TARGET', t`Solo se admiten direcciones HTTP y HTTPS.`);
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host)
    ? [host]
    : (await lookup(host, { all: true })).map(({ address }) => address);
  const linkLocal = /^(169\.254\.|fe[89ab][0-9a-f]:|::ffff:169\.254\.|::ffff:a9fe:)/i;
  if (addresses.some((address) => linkLocal.test(address))) {
    throw new SourceError('FORBIDDEN_TARGET', t`La dirección de destino no está permitida.`);
  }
}

export class HttpProvider implements SourceProvider {
  private readonly config: HttpConfig;
  private readonly base: URL;

  constructor(config: HttpConfig) {
    this.config = config;
    this.base = new URL(config.baseUrl.endsWith('/') ? config.baseUrl : `${config.baseUrl}/`);
  }

  async check(): Promise<string> {
    const response = await this.request(this.base, {});
    await response.body?.cancel();
    if (response.status === 401 || response.status === 403) this.assertOk(response);
    return t`El servidor responde (HTTP ${response.status}).`;
  }

  list(): Promise<SourceEntry[]> {
    return Promise.reject(
      new SourceError(
        'UNSUPPORTED',
        t`HTTP no permite listar carpetas. Añade cada juego indicando su ruta.`,
      ),
    );
  }

  async stat(path: string): Promise<SourceStat> {
    // Un GET de un byte dice a la vez el tamaño y si hay rangos; HEAD no siempre está disponible.
    const response = await this.request(this.resolve(path), { range: 'bytes=0-0' });
    await response.body?.cancel();
    const total = /\/(\d+)$/.exec(response.headers.get('content-range') ?? '')?.[1];
    // Un fichero vacío no puede satisfacer el rango 0-0.
    if (response.status !== 416) this.assertOk(response);
    const rangeable = response.status === 206 && total !== undefined;
    const length =
      rangeable || response.status === 416 ? total : response.headers.get('content-length');
    const modified = Date.parse(response.headers.get('last-modified') ?? '');
    return {
      size: length === undefined || length === null ? null : Number(length),
      modifiedAt: Number.isNaN(modified) ? null : modified,
      etag: response.headers.get('etag'),
      rangeable,
    };
  }

  async open(path: string, range?: ByteRange): Promise<Readable> {
    const response = await this.request(
      this.resolve(path),
      range ? { range: `bytes=${range.start}-${range.end}` } : {},
    );
    try {
      this.assertOk(response);
      if (range && !response.headers.get('content-range')?.startsWith(`bytes ${range.start}-`)) {
        throw new SourceError('PROTOCOL', t`El servidor remoto ignoró el rango solicitado.`);
      }
      if (response.body === null) return Readable.from([]);
    } catch (error) {
      await response.body?.cancel();
      throw error;
    }
    return Readable.fromWeb(response.body as ReadableStream);
  }

  private resolve(path: string): URL {
    const encoded = normalizePath(path).split('/').map(encodeURIComponent).join('/');
    return new URL(encoded, this.base);
  }

  private async request(target: URL, extra: Record<string, string>): Promise<Response> {
    let url = target;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), HEADERS_TIMEOUT_MS);
      let response: Response;
      try {
        await assertAllowedTarget(url);
        response = await fetch(url, {
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            // Las cabeceras pueden llevar credenciales: no se envían a otro host.
            ...(url.origin === this.base.origin ? this.config.headers : {}),
            'accept-encoding': 'identity',
            ...extra,
          },
        });
      } catch (error) {
        if (controller.signal.aborted) {
          throw new SourceError('UNREACHABLE', t`${url.host} tardó demasiado en responder.`);
        }
        throw toSourceError(error, url.host);
      } finally {
        clearTimeout(timer);
      }
      const location = response.headers.get('location');
      if (![301, 302, 303, 307, 308].includes(response.status) || location === null)
        return response;
      await response.body?.cancel();
      const next = new URL(location, url);
      if (url.protocol === 'https:' && next.protocol === 'http:') {
        throw new SourceError('FORBIDDEN_TARGET', t`El servidor redirige de HTTPS a HTTP.`);
      }
      url = next;
    }
    throw new SourceError('PROTOCOL', t`El servidor remoto redirige demasiadas veces.`);
  }

  private assertOk(response: Response): void {
    if (response.ok) return;
    if (response.status === 401 || response.status === 403) {
      throw new SourceError('AUTH', t`El servidor remoto rechazó las credenciales.`);
    }
    if (response.status === 404 || response.status === 410) {
      throw new SourceError('NOT_FOUND', t`El fichero no existe en el servidor remoto.`);
    }
    throw new SourceError('PROTOCOL', t`El servidor remoto respondió HTTP ${response.status}.`);
  }
}
