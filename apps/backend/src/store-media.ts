import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sendContent } from './download.ts';
import { ApiError } from './errors.ts';
import { t } from './i18n.ts';
import { MAX_IMAGE_BYTES, consoleImageMime } from './pkg-metadata.ts';
import type { ImageData } from './store.ts';

export const IMAGE_HOST = 'https://image.api.playstation.com';
export const VIDEO_HOST = 'https://vulcan.dl.playstation.net';
const TIMEOUT_MS = 20_000;
const TRAILER_TIMEOUT_MS = 30 * 60_000;
const MAX_TRAILER_BYTES = 1024 ** 3;
/** Lo que se repite al hacer de intermediario de un tráiler. */
const RELAYED_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'etag',
];

/** La dirección de un tráiler si es de PlayStation Store y la consola puede reproducirlo. */
export function trailerUrl(url: string): string | null {
  const path = /^https?:\/\/vulcan\.dl\.playstation\.net(\/[\w./-]+\.mp4)(?:\?.*)?$/.exec(url)?.[1];
  return path === undefined || path.includes('..') ? null : VIDEO_HOST + path;
}

export async function readLimited(response: Response, maxBytes: number): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body ?? []) {
    size += part.length;
    if (size > maxBytes) throw new Error(`Respuesta de más de ${maxBytes} bytes.`);
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** null si falta o si la consola no la puede dibujar. */
export async function downloadImage(
  fetchFrom: typeof fetch,
  url: string,
  signal: AbortSignal,
): Promise<ImageData | null> {
  try {
    const response = await fetchFrom(url, {
      redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
    if (!response.ok) return null;
    const data = await readLimited(response, MAX_IMAGE_BYTES);
    const mime = consoleImageMime(data);
    return mime === null ? null : { mime, data, url };
  } catch (error) {
    if (signal.aborted) throw error;
    return null;
  }
}

const unreachable = (cause?: unknown) =>
  new ApiError(
    502,
    'STORE_UNREACHABLE',
    t`El servidor no ha podido conectar con PlayStation Store.`,
    cause,
  );

/**
 * Lo que viene de PlayStation Store. La consola y el panel lo ven directamente de allí, salvo que se
 * haya elegido guardarlo. Las imágenes guardadas están en la base de datos; los tráilers, en ficheros.
 */
export class StoreMedia {
  private readonly dir: string;
  private readonly fetch: typeof fetch;
  private readonly closing = new AbortController();
  /** Ficheros a medio descargar. */
  private readonly saving = new Set<string>();
  private cleaning: Promise<void> = Promise.resolve();

  constructor(dataDir: string, fetchFrom: typeof fetch = fetch) {
    this.dir = join(dataDir, 'trailers');
    this.fetch = fetchFrom;
  }

  private pathOf(id: string): string {
    return join(this.dir, `${id}.mp4`);
  }

  /** Lo que ocupa un tráiler guardado, o null si no lo está. */
  async savedSize(id: string): Promise<number | null> {
    const saved = await stat(this.pathOf(id)).catch(() => null);
    return saved?.size ?? null;
  }

  async saveTrailer(
    { id, url }: { id: string; url: string },
    signal: AbortSignal,
    onProgress: (fraction: number | null) => void,
  ): Promise<void> {
    if ((await this.savedSize(id)) !== null) return;
    await mkdir(this.dir, { recursive: true });
    const path = this.pathOf(id);
    const partial = `${path}.part`;
    this.saving.add(`${id}.mp4.part`);
    const stop = AbortSignal.any([signal, AbortSignal.timeout(TRAILER_TIMEOUT_MS)]);
    try {
      const response = await this.fetch(url, { redirect: 'manual', signal: stop });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      const total = Number(response.headers.get('content-length')) || null;
      let size = 0;
      const count = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          size += chunk.length;
          onProgress(total === null ? null : Math.min(1, size / total));
          done(size > MAX_TRAILER_BYTES ? new Error('Demasiados datos') : null, chunk);
        },
      });
      await pipeline(response.body as ReadableStream, count, createWriteStream(partial), {
        signal: stop,
      });
      if (total !== null && size !== total) throw new Error('Descarga incompleta');
      await rename(partial, path);
    } catch (error) {
      await rm(partial, { force: true });
      throw signal.aborted ? error : unreachable(error);
    } finally {
      this.saving.delete(`${id}.mp4.part`);
    }
  }

  image(url: string, signal: AbortSignal = this.closing.signal): Promise<ImageData | null> {
    return downloadImage(this.fetch, url, signal);
  }

  /** Borra los tráilers de juegos que ya no están o que ahora tienen otro. */
  clean(known: readonly string[]): Promise<void> {
    const kept = new Set(known.map((id) => `${id}.mp4`));
    this.cleaning = this.cleaning.then(async () => {
      const names = await readdir(this.dir).catch(() => []);
      for (const name of names) {
        if (kept.has(name) || this.saving.has(name)) continue;
        await rm(join(this.dir, name), { force: true }).catch(() => undefined);
      }
    });
    return this.cleaning;
  }

  /** `relay` pasa el vídeo por el servidor: la consola puede no llegar a PlayStation Store. */
  async sendTrailer(
    { id, url }: { id: string; url: string },
    relay: boolean,
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply> {
    const size = await this.savedSize(id);
    if (size !== null) {
      return sendContent(
        {
          fileName: `${id}.mp4`,
          contentType: 'video/mp4',
          size,
          rangeable: true,
          etag: `"${id}"`,
          open: (range) => createReadStream(this.pathOf(id), range ?? {}),
        },
        request,
        reply,
      );
    }
    return relay ? this.relay(url, request, reply) : redirectToStore(url, reply);
  }

  private async relay(
    url: string,
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<FastifyReply> {
    const gone = new AbortController();
    reply.raw.once('close', () => gone.abort());
    const { range } = request.headers;
    const response = await this.fetch(url, {
      method: request.method,
      redirect: 'manual',
      headers: range === undefined ? {} : { range },
      signal: AbortSignal.any([gone.signal, this.closing.signal]),
    }).catch((error: unknown) => {
      throw unreachable(error);
    });
    if (!response.ok && response.status !== 416) {
      await response.body?.cancel();
      throw unreachable(new Error(`HTTP ${response.status}`));
    }
    reply.code(response.status).header('cache-control', 'private, no-store');
    for (const name of RELAYED_HEADERS) {
      const value = response.headers.get(name);
      if (value !== null) reply.header(name, value);
    }
    if (!response.body || request.method === 'HEAD') return reply.send();
    return reply.send(Readable.fromWeb(response.body as ReadableStream));
  }

  async close(): Promise<void> {
    this.closing.abort();
    await this.cleaning;
  }
}

/** Dura poco en la caché: después se puede elegir guardarlo en el servidor. */
export const redirectToStore = (url: string, reply: FastifyReply) =>
  reply.header('cache-control', 'private, max-age=3600').redirect(url, 302);
