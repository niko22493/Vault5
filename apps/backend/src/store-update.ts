import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { z } from 'zod';
import { ApiError, notFound } from './errors.ts';
import type { ByteRange } from './providers/types.ts';
import { t, type Language } from './i18n.ts';
import { readLimited } from './store-media.ts';

const REPOSITORY = 'niko22493/Vault5';
/**
 * Lleva a la página de la última versión. No se usa la API: solo admite 60 consultas por hora para toda la
 * red, y al agotarse no habría forma de saber que hay una versión nueva.
 */
const LATEST = `https://github.com/${REPOSITORY}/releases/latest`;
const DOWNLOADS = `https://github.com/${REPOSITORY}/releases/download`;
const SOURCES = `https://raw.githubusercontent.com/${REPOSITORY}`;
const FRESH_MS = 10 * 60 * 1000;
const RETRY_MS = 60 * 1000;
const WATCH_MS = 60 * 60 * 1000;
const CHECK_TIMEOUT_MS = 15_000;
const DOWNLOAD_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_BYTES = 1024 ** 3;
const MAX_TEXT_BYTES = 4 * 1024 * 1024;
const MAX_NOTES = 8;
/** Lo último que se supo, para cuando GitHub no responda. */
const KNOWN = 'latest.json';

const storeRelease = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  notes: z.array(z.string()),
  sizeBytes: z.number().int().positive().max(MAX_BYTES),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type StoreRelease = z.infer<typeof storeRelease>;

export interface KnownRelease {
  /** La última versión que se conoce, o null si no hay ninguna. */
  release: StoreRelease | null;
  /** Por qué no se ha podido consultar la última vez. */
  failure: ApiError | null;
}

const packageUrl = (version: string) => `${DOWNLOADS}/v${version}/Vault5-PS5-v${version}.pkg`;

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

/** Lo que dice el CHANGELOG de una versión. */
export function changesOf(changelog: string, version: string): string {
  const sections = changelog.split(/^## /m);
  return sections.find((section) => section.startsWith(`[${version}]`)) ?? '';
}

/**
 * Versiones nuevas de la tienda. El servidor consulta GitHub y guarda el paquete, y la consola lo
 * descarga de aquí: así no necesita salir a internet.
 */
export class StoreUpdates {
  private readonly dir: string;
  private readonly fetch: typeof fetch;
  private latest: StoreRelease | null = null;
  private loading: Promise<void> | null = null;
  private checkedAt = -Infinity;
  private failure: ApiError | null = null;
  private checking: Promise<void> | null = null;
  private readonly preparing = new Map<string, Promise<void>>();
  private readonly closing = new AbortController();
  private timer: NodeJS.Timeout | undefined;

  constructor(dataDir: string, fetchFrom: typeof fetch = fetch) {
    this.dir = join(dataDir, 'store-update');
    this.fetch = fetchFrom;
  }

  /** Busca y descarga cada versión en cuanto sale, para que la consola no tenga que esperar. */
  watch(onError: (error: unknown) => void): void {
    const turn = async () => {
      const { release, failure } = await this.check();
      if (failure) throw failure;
      if (release) await this.prepare(release);
    };
    const run = () => void turn().catch(onError);
    run();
    this.timer = setInterval(run, WATCH_MS);
    this.timer.unref();
  }

  /** La última versión publicada. `refresh` la vuelve a consultar aunque sea reciente. */
  async check(refresh = false): Promise<KnownRelease> {
    await (this.loading ??= this.load());
    const validFor = refresh || this.failure ? RETRY_MS : FRESH_MS;
    if (Date.now() - this.checkedAt >= validFor) {
      this.checking ??= this.query().finally(() => (this.checking = null));
      await this.checking;
    }
    return { release: this.latest, failure: this.failure };
  }

  private async load(): Promise<void> {
    try {
      this.latest = storeRelease.parse(JSON.parse(await readFile(join(this.dir, KNOWN), 'utf8')));
    } catch {
      // Todavía no se conoce ninguna.
    }
  }

  private async query(): Promise<void> {
    try {
      const version = await this.latestVersion();
      if (version === null) this.latest = null;
      else if (version !== this.latest?.version) {
        this.latest = await this.describe(version);
        await mkdir(this.dir, { recursive: true });
        await writeFile(join(this.dir, KNOWN), JSON.stringify(this.latest));
      }
      this.failure = null;
    } catch (error) {
      this.failure =
        error instanceof ApiError
          ? error
          : new ApiError(
              502,
              'UPDATE_UNAVAILABLE',
              t`El servidor no ha podido consultar las versiones en GitHub.`,
              error,
            );
    }
    this.checkedAt = Date.now();
  }

  private request(url: string, init: RequestInit = {}): Promise<Response> {
    return this.fetch(url, {
      ...init,
      headers: { 'user-agent': 'Vault5' },
      signal: AbortSignal.any([this.closing.signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)]),
    });
  }

  /** null si no hay ninguna publicada: entonces GitHub lleva a la lista, que está vacía. */
  private async latestVersion(): Promise<string | null> {
    const response = await this.request(LATEST, { method: 'HEAD', redirect: 'manual' });
    const target = response.headers.get('location') ?? '';
    const version = /\/releases\/tag\/v(\d+\.\d+\.\d+)$/.exec(target)?.[1];
    if (version !== undefined) return version;
    if (target.endsWith('/releases')) return null;
    throw new Error(`HTTP ${response.status} ${target}`);
  }

  private async describe(version: string): Promise<StoreRelease> {
    const url = packageUrl(version);
    const [hash, pkg] = await Promise.all([
      this.request(`${url}.sha256`),
      this.request(url, { method: 'HEAD' }),
    ]);
    if (hash.status === 404 || pkg.status === 404) {
      // La versión sale en GitHub unos minutos antes que su paquete.
      await hash.body?.cancel();
      throw new ApiError(
        502,
        'UPDATE_PENDING',
        t`La versión ${version} todavía se está publicando. Prueba dentro de unos minutos.`,
      );
    }
    if (!hash.ok || !pkg.ok) throw new Error(`HTTP ${hash.status} y ${pkg.status}`);
    const text = (await readLimited(hash, MAX_TEXT_BYTES)).toString('utf8');
    return storeRelease.parse({
      version,
      notes: await this.notesOf(version),
      sizeBytes: Number(pkg.headers.get('content-length')),
      sha256: text.split(/\s/)[0],
    });
  }

  /** Sin ellas también se puede actualizar. */
  private async notesOf(version: string): Promise<string[]> {
    try {
      const response = await this.request(`${SOURCES}/v${version}/CHANGELOG.md`);
      if (!response.ok) return [];
      const changelog = (await readLimited(response, MAX_TEXT_BYTES)).toString('utf8');
      return plainNotes(changesOf(changelog, version));
    } catch {
      return [];
    }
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
      const response = await this.fetch(packageUrl(target.version), {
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
        // Quizá se ha vuelto a publicar: la próxima vez se consulta de nuevo.
        this.latest = null;
        this.checkedAt = -Infinity;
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
      if (name !== KNOWN && join(this.dir, name) !== path)
        await rm(join(this.dir, name), { force: true });
    }
  }

  /** El paquete de esa versión, ya comprobado. Solo se sirve la última. */
  async open(version: string): Promise<{
    release: StoreRelease;
    read: (range: ByteRange | null) => Readable;
  }> {
    const { release: target } = await this.check();
    if (target?.version !== version) throw notFound(t`La actualización`);
    await this.prepare(target);
    const path = this.pathOf(target);
    return { release: target, read: (range) => createReadStream(path, range ?? {}) };
  }

  async close(): Promise<void> {
    clearInterval(this.timer);
    this.closing.abort();
    await Promise.allSettled([this.checking, ...this.preparing.values()]);
  }
}
