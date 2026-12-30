import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import type { Job, JobQueue } from './jobs.ts';
import { readPackageMetadata, type ReadAt } from './pkg-metadata.ts';
import { providerFor } from './providers/registry.ts';
import { normalizePath, type SourceProvider, type SourceStat } from './providers/types.ts';
import type { Game, NewGame, Source, Store } from './store.ts';

const STAT_TTL_MS = 30_000;
const MAX_SCAN_DEPTH = 8;
const MAX_SCAN_FILES = 10_000;

export type ProviderFactory = (source: Source) => SourceProvider;

export function defaultProviderFactory(libraryDir: string): ProviderFactory {
  return (source) => providerFor(source.kind).create(source.config, { libraryDir });
}

async function readRange(
  provider: SourceProvider,
  path: string,
  offset: number,
  length: number,
): Promise<Buffer> {
  const parts: Buffer[] = [];
  const stream = await provider.open(path, { start: offset, end: offset + length - 1 });
  for await (const part of stream) parts.push(part as Buffer);
  return Buffer.concat(parts);
}

/** Une el catálogo con los orígenes: localizar, importar, escanear y verificar. */
export class Library {
  private readonly store: Store;
  private readonly jobs: JobQueue;
  private readonly createProvider: ProviderFactory;
  private readonly stats = new Map<string, { expires: number; stat: Promise<SourceStat> }>();

  constructor(store: Store, jobs: JobQueue, createProvider: ProviderFactory) {
    this.store = store;
    this.jobs = jobs;
    this.createProvider = createProvider;
  }

  provider(source: Source): SourceProvider {
    return this.createProvider(source);
  }

  providerOf(game: Game): SourceProvider {
    const source = this.store.getSource(game.sourceId);
    if (!source) throw new Error(`El juego ${game.id} no tiene origen.`);
    return this.createProvider(source);
  }

  /** La consola abre varias conexiones a la vez; esto evita un `stat` remoto por cada una. */
  stat(game: Game): Promise<SourceStat> {
    const cached = this.stats.get(game.id);
    if (cached && cached.expires > Date.now()) return cached.stat;
    for (const [id, entry] of this.stats) {
      if (entry.expires <= Date.now()) this.stats.delete(id);
    }
    const stat = this.providerOf(game).stat(game.path);
    stat.catch(() => this.stats.delete(game.id));
    this.stats.set(game.id, { expires: Date.now() + STAT_TTL_MS, stat });
    return stat;
  }

  /** Olvida datos en caché tras cambiar un juego o su origen. */
  invalidate(): void {
    this.stats.clear();
  }

  /** Crea o actualiza un juego. Lo que el usuario indique prevalece sobre lo detectado. */
  async importGame(
    source: Source,
    rawPath: string,
    overrides: Partial<Omit<NewGame, 'sourceId' | 'path'>> = {},
  ): Promise<Game> {
    const path = normalizePath(rawPath);
    const provider = this.createProvider(source);
    const stat = await provider.stat(path);
    const existing = this.store.findGame(source.id, path);
    if (existing && existing.sizeBytes === stat.size && Object.keys(overrides).length === 0) {
      return existing;
    }

    // Sin rangos habría que descargar el paquete entero para leer la cabecera.
    const readAt: ReadAt = (offset, length) => readRange(provider, path, offset, length);
    const size = stat.rangeable ? (stat.size ?? 0) : 0;
    const metadata = await readPackageMetadata(posix.basename(path), size, readAt);
    const detected = {
      title: metadata.title,
      titleId: metadata.titleId,
      contentId: metadata.contentId,
      version: metadata.version,
      platform: metadata.platform,
    };
    const given = Object.fromEntries(
      Object.entries(overrides).filter(([, value]) => value !== undefined),
    );

    let game: Game;
    if (existing) {
      // Fichero cambiado: el hash anterior ya no lo describe. Título y notas se respetan.
      const changed = existing.sizeBytes !== stat.size;
      game = this.store.updateGame(existing.id, {
        sizeBytes: stat.size,
        ...(changed
          ? { version: metadata.version, sha256: null, integrity: 'unverified' as const }
          : {}),
        ...given,
      }) as Game;
    } else {
      game = this.store.createGame({
        sourceId: source.id,
        path,
        ...detected,
        sizeBytes: stat.size,
        ...given,
      });
    }
    if (metadata.icon && game.coverUpdatedAt === null) {
      this.store.setCover(game.id, 'image/png', metadata.icon);
    }
    this.invalidate();
    return this.store.getGame(game.id) as Game;
  }

  scan(source: Source): Job {
    return this.jobs.add('scan', `Escanear ${source.name}`, async ({ signal, report }) => {
      const provider = this.createProvider(source);
      const files: string[] = [];
      const pending = [{ path: '', depth: 0 }];
      for (let folder = pending.pop(); folder; folder = pending.pop()) {
        signal.throwIfAborted();
        report(null, `Buscando paquetes: ${files.length} encontrados`);
        for (const entry of await provider.list(folder.path)) {
          if (entry.type === 'directory') {
            if (folder.depth < MAX_SCAN_DEPTH) {
              pending.push({ path: entry.path, depth: folder.depth + 1 });
            }
          } else if (/\.f?pkg$/i.test(entry.name) && files.length < MAX_SCAN_FILES) {
            files.push(entry.path);
          }
        }
      }

      let failed = 0;
      for (const [index, path] of files.entries()) {
        signal.throwIfAborted();
        report(index / files.length, `Leyendo ${posix.basename(path)}`);
        // Un paquete ilegible no debe impedir importar los demás.
        await this.importGame(source, path).catch(() => (failed += 1));
      }
      const summary = `${files.length - failed} paquetes en el catálogo`;
      return failed > 0 ? `${summary}; ${failed} no se pudieron leer` : summary;
    });
  }

  verify(game: Game): Job {
    return this.jobs.add('verify', `Verificar ${game.title}`, async ({ signal, report }) => {
      const provider = this.providerOf(game);
      const { size } = await provider.stat(game.path);
      const stream = await provider.open(game.path);
      const hash = createHash('sha256');
      let read = 0;
      const stop = () => stream.destroy(new Error('Cancelado'));
      signal.addEventListener('abort', stop, { once: true });
      try {
        for await (const chunk of stream) {
          hash.update(chunk as Buffer);
          read += (chunk as Buffer).length;
          report(size ? read / size : null, 'Calculando SHA-256');
        }
      } finally {
        signal.removeEventListener('abort', stop);
      }
      signal.throwIfAborted();
      if (size !== null && read !== size) {
        throw new Error(`Lectura incompleta: ${read} de ${size} bytes.`);
      }

      const actual = hash.digest('hex');
      // El valor de referencia se relee: pudo cambiar mientras se calculaba.
      const expected = this.store.getGame(game.id)?.sha256 ?? null;
      const matches = expected === null || expected === actual;
      this.store.updateGame(game.id, {
        sizeBytes: read,
        integrity: matches ? 'verified' : 'mismatch',
        ...(expected === null ? { sha256: actual } : {}),
      });
      if (!matches) throw new Error(`El hash no coincide. Calculado: ${actual}`);
      return expected === null ? 'Hash calculado y guardado' : 'El hash coincide';
    });
  }
}
