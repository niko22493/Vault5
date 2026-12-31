import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { z } from 'zod';
import { ApiError, notFound } from './errors.ts';
import type { ByteRange } from './providers/types.ts';
import { t, type Language } from './i18n.ts';

const REPOSITORY = 'niko22493/Vault5';
const LATEST = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;
const DOWNLOADS = `https://github.com/${REPOSITORY}/releases/download/`;
/** GitHub admite 60 consultas por hora y dirección IP sin identificarse. */
const FRESH_MS = 60 * 60 * 1000;
const RETRY_MS = 60 * 1000;
const CHECK_TIMEOUT_MS = 15_000;
const DOWNLOAD_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_BYTES = 1024 ** 3;
const MAX_NOTES = 8;

const release = z.object({
  tag_name: z.string().regex(/^v\d+\.\d+\.\d+$/),
  body: z.string().nullish(),
  assets: z.array(
    z.object({
      name: z.string(),
      size: z.number().int().positive().max(MAX_BYTES),
      digest: z.string().nullish(),
      browser_download_url: z.string(),
    }),
  ),
});

export interface StoreRelease {
  version: string;
  notes: string[];
  sizeBytes: number;
  sha256: string;
  url: string;
}

/** Cada novedad está escrita como «inglés / español». Las anteriores a la 0.11, solo en español. */
export const notesIn = (notes: string[], language: Language): string[] =>
  notes.map((note) => {
    const [english = note, spanish] = note.split(' / ');
    const text = language === 'es' ? (spanish ?? english) : english;
    return text.charAt(0).toUpperCase() + text.slice(1);
  });

/** Las novedades del CHANGELOG, sin enlaces, ámbitos ni marcas: en la tele solo se lee texto. */
export function plainNotes(body: string): string[] {
  return body
    .split(/\r?\n/)
    .filter((line) => /^[*-] /.test(line))
    .map((line) =>
      line
        .slice(2)
        .replace(/\s*\(\[[0-9a-f]{7,40}\]\([^)]*\)\)/g, '')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/^\*\*[^*]+:\*\*\s*/, '')
        .replace(/[*`_]{1,2}/g, '')
        .trim()
        .slice(0, 400),
    )
    .filter(Boolean)
    .slice(0, MAX_NOTES);
}

/** La versión publicada, o null si no trae un paquete para la consola que se pueda comprobar. */
export function parseRelease(value: unknown): StoreRelease | null {
  const { tag_name: tag, body, assets } = release.parse(value);
  const asset = assets.find(({ name }) => name === `Vault5-PS5-${tag}.pkg`);
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest ?? '')?.[1];
  if (!asset || sha256 === undefined || !asset.browser_download_url.startsWith(DOWNLOADS)) {
    return null;
  }
  return {
    version: tag.slice(1),
    notes: plainNotes(body ?? ''),
    sizeBytes: asset.size,
    sha256,
    url: asset.browser_download_url,
  };
}

/**
 * Versiones nuevas de la tienda. El servidor consulta GitHub y guarda el paquete, y la consola lo
 * descarga de aquí: así no necesita salir a internet.
 */
export class StoreUpdates {
  private readonly dir: string;
  private readonly fetch: typeof fetch;
  private latest: StoreRelease | null = null;
  private checkedAt = -Infinity;
  private failure: ApiError | null = null;
  private checking: Promise<void> | null = null;
  private readonly preparing = new Map<string, Promise<void>>();
  private readonly closing = new AbortController();

  constructor(dataDir: string, fetchFrom: typeof fetch = fetch) {
    this.dir = join(dataDir, 'store-update');
    this.fetch = fetchFrom;
  }

  /** La última versión publicada. `refresh` la vuelve a consultar aunque sea reciente. */
  async check(refresh = false): Promise<StoreRelease | null> {
    const validFor = refresh || this.failure ? RETRY_MS : FRESH_MS;
    if (Date.now() - this.checkedAt >= validFor) {
      this.checking ??= this.query().finally(() => (this.checking = null));
      await this.checking;
    }
    if (this.failure) throw this.failure;
    return this.latest;
  }

  private async query(): Promise<void> {
    try {
      const response = await this.fetch(LATEST, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'Vault5' },
        signal: AbortSignal.any([this.closing.signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)]),
      });
      // Sin ninguna versión publicada, GitHub responde 404.
      if (!response.ok && response.status !== 404) throw new Error(`HTTP ${response.status}`);
      this.latest = response.ok ? parseRelease(await response.json()) : null;
      this.failure = null;
    } catch (error) {
      this.failure = new ApiError(
        502,
        'UPDATE_UNAVAILABLE',
        t`El servidor no ha podido consultar las versiones en GitHub.`,
        error,
      );
    }
    this.checkedAt = Date.now();
  }

  private pathOf({ version }: StoreRelease): string {
    return join(this.dir, `${version}.pkg`);
  }

  /** Descarga y comprueba el paquete, si aún no está guardado. */
  prepare(target: StoreRelease): Promise<void> {
    const running = this.preparing.get(target.version);
    if (running) return running;
    const started = this.download(target).finally(() => this.preparing.delete(target.version));
    this.preparing.set(target.version, started);
    return started;
  }

  private async download(target: StoreRelease): Promise<void> {
    const path = this.pathOf(target);
    const saved = await stat(path).catch(() => null);
    if (saved?.size === target.sizeBytes) return;

    await mkdir(this.dir, { recursive: true });
    const partial = `${path}.part`;
    try {
      const response = await this.fetch(target.url, {
        headers: { 'user-agent': 'Vault5' },
        signal: AbortSignal.any([this.closing.signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]),
      });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      const hash = createHash('sha256');
      let size = 0;
      const check = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          size += chunk.length;
          hash.update(chunk);
          done(size > target.sizeBytes ? new Error('Demasiados datos') : null, chunk);
        },
      });
      await pipeline(response.body as ReadableStream, check, createWriteStream(partial));
      if (size !== target.sizeBytes || hash.digest('hex') !== target.sha256) {
        throw new Error('El paquete no coincide con el publicado');
      }
      await rename(partial, path);
    } catch (error) {
      await rm(partial, { force: true });
      throw new ApiError(
        502,
        'UPDATE_UNAVAILABLE',
        t`El servidor no ha podido descargar la actualización de GitHub.`,
        error,
      );
    }
    // Las versiones anteriores ya no hacen falta.
    for (const name of await readdir(this.dir)) {
      if (join(this.dir, name) !== path) await rm(join(this.dir, name), { force: true });
    }
  }

  /** El paquete de esa versión, ya comprobado. Solo se sirve la última. */
  async open(version: string): Promise<{
    release: StoreRelease;
    read: (range: ByteRange | null) => Readable;
  }> {
    const target = await this.check();
    if (target?.version !== version) throw notFound(t`La actualización`);
    await this.prepare(target);
    const path = this.pathOf(target);
    return { release: target, read: (range) => createReadStream(path, range ?? {}) };
  }

  async close(): Promise<void> {
    this.closing.abort();
    await Promise.allSettled([this.checking, ...this.preparing.values()]);
  }
}
