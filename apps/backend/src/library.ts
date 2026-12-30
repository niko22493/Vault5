import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { ApiError } from './errors.ts';
import type { GameInfo, GameInfoProvider } from './game-info.ts';
import type { Job, JobQueue } from './jobs.ts';
import { readPackageMetadata, type ReadAt } from './pkg-metadata.ts';
import { providerFor } from './providers/registry.ts';
import { normalizePath, type SourceProvider, type SourceStat } from './providers/types.ts';
import type { Game, GameChanges, MediaKind, NewGame, Source, Store } from './store.ts';

const STAT_TTL_MS = 30_000;
const MAX_SCAN_DEPTH = 8;
const MAX_SCAN_FILES = 10_000;
/** Cortesía con PlayStation Store: una biblioteca grande no debe parecer un ataque. */
const INFO_PAUSE_MS = 3_000;
const MAX_INFO_FAILURES = 3;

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

export interface InfoOptions {
  /** null si está desactivado. */
  provider: GameInfoProvider | null;
  /** Buscar también al terminar un escaneo. */
  automatic: boolean;
  pauseMs?: number;
}

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish);
  });

/** Une el catálogo con los orígenes: localizar, importar, escanear, verificar y documentar. */
export class Library {
  private readonly store: Store;
  private readonly jobs: JobQueue;
  private readonly createProvider: ProviderFactory;
  private readonly info: InfoOptions;
  private readonly stats = new Map<string, { expires: number; stat: Promise<SourceStat> }>();

  constructor(store: Store, jobs: JobQueue, createProvider: ProviderFactory, info: InfoOptions) {
    this.store = store;
    this.jobs = jobs;
    this.createProvider = createProvider;
    this.info = info;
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
      this.store.setCover(game.id, { mime: 'image/png', data: metadata.icon }, 'package');
    }
    if (metadata.backdrop && game.backdropId === null) {
      const image = { mime: 'image/png', data: metadata.backdrop };
      this.store.addMedia(game.id, 'backdrop', image, 'package');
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
      if (this.info.automatic && this.store.gamesWithoutInfo(false).length > 0) {
        this.findMissingInfo(false);
      }
      const summary = `${files.length - failed} paquetes en el catálogo`;
      return failed > 0 ? `${summary}; ${failed} no se pudieron leer` : summary;
    });
  }

  /** Busca la ficha de un juego. Con `query` manda el usuario y se sustituye lo que hubiera. */
  findInfo(game: Game, query: string | null): Job {
    const provider = this.infoProvider();
    return this.jobs.add('info', `Buscar ficha de ${game.title}`, async ({ signal, report }) => {
      report(null, 'Consultando PlayStation Store');
      // Si el usuario no cambia el título propuesto, los ID del paquete son más fiables.
      const known =
        query === null || query === game.title ? await provider.find(game, signal) : null;
      const info = known ?? (query === null ? null : await provider.lookup(query, signal));
      signal.throwIfAborted();
      this.applyInfo(game.id, info, query !== null);
      if (!info) throw new Error('No se ha encontrado ese juego en PlayStation Store.');
      return `Ficha de ${info.title}`;
    });
  }

  /** Busca las fichas que faltan. Con `retry` insiste en los juegos que no se encontraron. */
  findMissingInfo(retry: boolean): Job {
    const provider = this.infoProvider();
    return this.jobs.add('info', 'Buscar fichas', async ({ signal, report }) => {
      const ids = this.store.gamesWithoutInfo(retry);
      let found = 0;
      let failures = 0;
      for (const [index, id] of ids.entries()) {
        const game = this.store.getGame(id);
        if (!game) continue;
        report(index / ids.length, `Buscando ${game.title}`);
        try {
          const info = await provider.find(game, signal);
          signal.throwIfAborted();
          this.applyInfo(id, info, false);
          if (info) found += 1;
          failures = 0;
        } catch (error) {
          signal.throwIfAborted();
          failures += 1;
          if (failures >= MAX_INFO_FAILURES) throw error;
        }
        if (index < ids.length - 1) await pause(this.info.pauseMs ?? INFO_PAUSE_MS, signal);
        signal.throwIfAborted();
      }
      return `${found} de ${ids.length} fichas encontradas`;
    });
  }

  private infoProvider(): GameInfoProvider {
    if (this.info.provider) return this.info.provider;
    throw new ApiError(
      409,
      'INFO_DISABLED',
      'La búsqueda de fichas está desactivada con VAULT5_GAME_INFO.',
    );
  }

  private applyInfo(id: string, info: GameInfo | null, replace: boolean): void {
    this.store.transaction(() => {
      // Se relee: el usuario pudo editar o borrar el juego durante la búsqueda.
      const game = this.store.getGame(id);
      if (!game) return;
      const changes: GameChanges = { infoCheckedAt: new Date().toISOString() };
      if (info) {
        if (replace || game.description === '') changes.description = info.description;
        if (replace || game.genres.length === 0) changes.genres = info.genres;
        if (replace || game.developer === null) changes.developer = info.developer;
        if (replace || game.year === null) changes.year = info.year;
        if (replace || game.score === null) changes.score = info.score;
        if (info.cover && game.coverOrigin !== 'user') {
          this.store.setCover(id, info.cover, 'provider');
        }
        this.store.deleteMediaFrom(id, 'provider');
        const kept = this.store.listMedia(id);
        const missing = (kind: MediaKind) => !kept.some((media) => media.kind === kind);
        if (info.backdrop && missing('backdrop')) {
          this.store.addMedia(id, 'backdrop', info.backdrop, 'provider');
        }
        if (missing('screenshot')) {
          for (const image of info.screenshots) {
            this.store.addMedia(id, 'screenshot', image, 'provider');
          }
        }
      }
      this.store.updateGame(id, changes);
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
