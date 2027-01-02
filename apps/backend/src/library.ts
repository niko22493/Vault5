import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import type { AddonKind, GameFile, GameFormat } from '@vault5/contracts';
import { ApiError } from './errors.ts';
import type { GameInfo, GameInfoProvider } from './game-info.ts';
import {
  EXECUTABLE,
  folderVersion,
  imageMetadata,
  isGameFolder,
  isImage,
  listFolder,
  readFolderMetadata,
} from './game-files.ts';
import type { Job, JobContext, JobQueue } from './jobs.ts';
import { readPackageMetadata, type PackageMetadata, type ReadAt } from './pkg-metadata.ts';
import { providerFor } from './providers/registry.ts';
import {
  SourceError,
  normalizePath,
  type SourceEntry,
  type SourceProvider,
  type SourceStat,
} from './providers/types.ts';
import type {
  Game,
  GameChanges,
  MediaKind,
  NewGame,
  PackageFile,
  Source,
  Store,
  StoredAddon,
} from './store.ts';
import type { StoreMedia } from './store-media.ts';
import { t } from './i18n.ts';

const STAT_TTL_MS = 30_000;
/** Una carpeta grande se descarga fichero a fichero durante mucho rato. */
const FILES_TTL_MS = 30 * 60_000;
/** Lo que se lee de una vez de un paquete: suele bastar para todo menos las imágenes grandes. */
const READ_BLOCK = 256 * 1024;
const MAX_SCAN_DEPTH = 8;
const MAX_SCAN_FILES = 10_000;
/** Cortesía con PlayStation Store: una biblioteca grande no debe parecer un ataque. */
const INFO_PAUSE_MS = 3_000;
const MAX_INFO_FAILURES = 3;

interface Found {
  format: GameFormat;
  /** Tamaño que da la lista del origen; null en las carpetas. */
  size: number | null;
}

interface Inspected {
  size: number | null;
  format: GameFormat;
  read: () => Promise<PackageMetadata>;
}

const sum = (files: GameFile[]) => files.reduce((total, { sizeBytes }) => total + sizeBytes, 0);

const isMissing = (error: unknown) => error instanceof SourceError && error.code === 'NOT_FOUND';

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

/** Lee por bloques, para no hacer una petición por cada dato de la cabecera. */
function blockReader(provider: SourceProvider, path: string, size: number): ReadAt {
  let block: Buffer = Buffer.alloc(0);
  let start = 0;
  return async (offset, length) => {
    if (offset < start || offset + length > start + block.length) {
      const wanted = Math.max(length, Math.min(READ_BLOCK, size - offset));
      block = await readRange(provider, path, offset, wanted);
      start = offset;
    }
    return block.subarray(offset - start, offset - start + length);
  };
}

/** Hace todo con las mismas conexiones y las cierra al terminar. */
async function connected<T>(
  provider: SourceProvider,
  work: (provider: SourceProvider) => Promise<T>,
): Promise<T> {
  const release = provider.hold?.();
  try {
    return await work(provider);
  } finally {
    await release?.();
  }
}

export interface InfoOptions {
  /** null si está desactivado. */
  provider: GameInfoProvider | null;
  /** Buscar también al terminar un escaneo. */
  automatic: boolean;
  pauseMs?: number;
  /** Dónde se guarda lo de PlayStation Store, y si se ha elegido guardarlo. Sin esto, no se guarda. */
  media?: { files: StoreMedia; keep: () => boolean };
}

/** Lo que ha cambiado un fichero en el catálogo. */
interface Imported {
  isNew: boolean;
  /** El título del juego, si es uno nuevo. */
  game: string | null;
}
const NOTHING: Imported = { isNew: false, game: null };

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
  private readonly files = new Map<string, { expires: number; list: Promise<GameFile[]> }>();
  /** El último de cada origen. */
  private readonly scans = new Map<string, Job>();
  private readonly onNewGames: (titles: string[]) => void;

  constructor(
    store: Store,
    jobs: JobQueue,
    createProvider: ProviderFactory,
    info: InfoOptions,
    onNewGames: (titles: string[]) => void = () => undefined,
  ) {
    this.onNewGames = onNewGames;
    this.store = store;
    this.jobs = jobs;
    this.createProvider = (source) => {
      if (!source.locked) return createProvider(source);
      throw new SourceError(
        'AUTH',
        t`No se pueden descifrar las credenciales de «${source.name}» porque ha cambiado VAULT5_SECRET_KEY. Vuelve a escribirlas en Orígenes.`,
      );
    };
    this.info = info;
  }

  provider(source: Source): SourceProvider {
    return this.createProvider(source);
  }

  providerOf(file: PackageFile): SourceProvider {
    const source = this.store.sources.get(file.sourceId);
    if (!source) throw new Error(`El paquete ${file.id} no tiene origen.`);
    return this.createProvider(source);
  }

  /** La consola abre varias conexiones a la vez; esto evita un `stat` remoto por cada una. */
  stat(file: PackageFile): Promise<SourceStat> {
    const cached = this.stats.get(file.id);
    if (cached && cached.expires > Date.now()) return cached.stat;
    for (const [id, entry] of this.stats) {
      if (entry.expires <= Date.now()) this.stats.delete(id);
    }
    const stat = this.providerOf(file).stat(file.path);
    stat.catch(() => this.stats.delete(file.id));
    this.stats.set(file.id, { expires: Date.now() + STAT_TTL_MS, stat });
    return stat;
  }

  /** Olvida datos en caché tras cambiar un juego o su origen. */
  invalidate(): void {
    this.stats.clear();
    this.files.clear();
  }

  /** Ficheros que hay que copiar a la consola para un juego que no es un paquete. */
  listFiles(game: Game): Promise<GameFile[]> {
    const known = this.files.get(game.id);
    if (known && known.expires > Date.now()) return known.list;
    const list = this.readFiles(game);
    list.catch(() => this.files.delete(game.id));
    this.files.set(game.id, { expires: Date.now() + FILES_TTL_MS, list });
    return list;
  }

  private async readFiles(game: Game): Promise<GameFile[]> {
    if (game.format !== 'folder') {
      const { size } = await this.stat(game);
      if (size === null) {
        throw new ApiError(409, 'UNKNOWN_SIZE', t`El origen no dice cuánto ocupa el fichero.`);
      }
      return [{ path: posix.basename(game.path), sizeBytes: size }];
    }
    const files = await connected(this.providerOf(game), (provider) =>
      listFolder(provider, game.path),
    );
    // La carpeta pudo cambiar desde el último escaneo.
    const size = sum(files);
    if (size !== game.sizeBytes) this.store.games.update(game.id, { sizeBytes: size });
    return files;
  }

  private async inspect(provider: SourceProvider, path: string): Promise<Inspected> {
    const folder = async (): Promise<Inspected> => ({
      size: sum(await listFolder(provider, path)),
      format: 'folder',
      read: () => readFolderMetadata(provider, path),
    });
    let stat: SourceStat;
    try {
      stat = await provider.stat(path);
    } catch (error) {
      const isFolder = await provider.stat(`${path}/${EXECUTABLE}`).then(
        () => true,
        () => false,
      );
      if (isFolder) return folder();
      throw error;
    }
    if (isImage(path)) {
      const metadata = imageMetadata(posix.basename(path));
      return { size: stat.size, format: 'image', read: () => Promise.resolve(metadata) };
    }
    // Sin rangos habría que descargar el paquete entero para leer la cabecera.
    const size = stat.rangeable ? (stat.size ?? 0) : 0;
    const readAt = blockReader(provider, path, size);
    return {
      size: stat.size,
      format: 'pkg',
      read: () => readPackageMetadata(posix.basename(path), size, readAt),
    };
  }

  private read(source: Source, path: string) {
    return connected(this.createProvider(source), async (provider) => {
      const { size, format, read } = await this.inspect(provider, path);
      return { size, format, metadata: await read() };
    });
  }

  /**
   * Lo que encuentra un escaneo: decide si es un juego o algo que se instala encima de uno. `listed`
   * es el tamaño que ya dio la lista de la carpeta: si no ha cambiado, no hace falta abrir el fichero.
   */
  private async importPackage(
    source: Source,
    provider: SourceProvider,
    path: string,
    { format: found, size: listed }: Found,
  ): Promise<Imported> {
    const addon = this.store.addons.find(source.id, path);
    let game = this.store.games.find(source.id, path);
    const existing = addon ?? game;
    const known = existing?.classified ? existing : null;
    if (known && listed !== null && known.sizeBytes === listed) return NOTHING;
    if (known && found === 'folder') {
      // Recorrerla entera en cada escaneo sería muy lento en una carpeta de red.
      const version = await folderVersion(provider, path);
      if (version === (game as Game).version) return NOTHING;
    }
    const { size, format, read } = await this.inspect(provider, path);
    if (addon) {
      const changed = addon.sizeBytes !== size;
      if (!changed && addon.classified) return NOTHING;
      const { version, minFirmware } = await read();
      this.store.addons.update(addon.id, {
        minFirmware,
        ...(changed
          ? { sizeBytes: size, version, sha256: null, integrity: 'unverified' as const }
          : {}),
      });
      this.store.files.markClassified(addon.id);
      this.invalidate();
      return NOTHING;
    }
    if (game?.classified && game.sizeBytes === size && format !== 'folder') return NOTHING;
    const metadata = await read();
    if (metadata.kind === 'game' || game?.classified) {
      const moved = game ? null : this.store.games.findMoved(source.id, size, metadata.contentId);
      if (moved) {
        // Mismo contenido en otra ruta: conserva su ficha, y las consolas, sus favoritos.
        game = this.store.games.update(moved.id, { path });
        this.store.files.setMissing(moved.id, false);
      }
      const { title } = this.saveGame(source, path, { size, format }, metadata, {});
      return game === null ? { isNew: true, game: title } : NOTHING;
    }
    this.store.transaction(() => {
      // Una versión anterior de Vault5 lo tomó por un juego.
      if (game) this.store.games.delete(game.id);
      this.saveAddon(source, path, size, metadata, metadata.kind as AddonKind, null);
    });
    return { isNew: true, game: null };
  }

  /**
   * Compara el catálogo de un origen con los ficheros encontrados y anota los que faltan. Antes de
   * dar uno por perdido se pregunta por él: pudo añadirse a mano fuera de lo que recorre el escaneo.
   * De lo que hay en las carpetas que no se pudieron abrir (`unread`) no se sabe nada.
   */
  private async updateMissing(
    source: Source,
    provider: SourceProvider,
    found: ReadonlySet<string>,
    unread: readonly string[],
    signal: AbortSignal,
  ): Promise<void> {
    const files = this.store.files.list(source.id);
    // Un disco desmontado se ve como una carpeta vacía: no es motivo para dar todo por perdido.
    if (found.size === 0 && files.some(({ missing }) => !missing)) {
      throw new Error(
        t`No hay ningún paquete en el origen. Comprueba que el disco está conectado; el catálogo no ha cambiado.`,
      );
    }
    for (const file of files) {
      signal.throwIfAborted();
      if (unread.some((folder) => file.path.startsWith(`${folder}/`))) continue;
      const lost =
        !found.has(file.path) &&
        (await provider
          .stat(file.format === 'folder' ? `${file.path}/${EXECUTABLE}` : file.path)
          .then(
            () => false,
            // Con cualquier otro fallo no se sabe, así que se deja como estaba.
            (error: unknown) => (isMissing(error) ? true : file.missing),
          ));
      if (lost !== file.missing) this.store.files.setMissing(file.id, lost);
    }
  }

  /** Añade un juego por su ruta. Lo que el usuario indique prevalece sobre lo detectado. */
  async importGame(
    source: Source,
    rawPath: string,
    overrides: Partial<Omit<NewGame, 'sourceId' | 'path'>> = {},
  ): Promise<Game> {
    const path = normalizePath(rawPath);
    const { size, format, metadata } = await this.read(source, path);
    if (metadata.kind !== 'game' || this.store.addons.find(source.id, path)) {
      throw new ApiError(
        409,
        'NOT_A_GAME',
        t`Ese paquete es una actualización o un DLC. Añádelo desde la ficha de su juego.`,
      );
    }
    return this.saveGame(source, path, { size, format }, metadata, overrides);
  }

  /** Asocia un paquete a un juego, aunque por sus datos no parezca suyo. */
  async importAddon(
    source: Source,
    rawPath: string,
    game: Game,
    kind: AddonKind | null,
  ): Promise<StoredAddon> {
    const path = normalizePath(rawPath);
    if (this.store.games.find(source.id, path)) {
      throw new ApiError(
        409,
        'ALREADY_A_GAME',
        t`Ese paquete ya está en la biblioteca como juego. Asócialo desde su propia ficha.`,
      );
    }
    const existing = this.store.addons.find(source.id, path);
    if (existing) {
      if (existing.missing) {
        // Si ha reaparecido deja de faltar; si no, aquí se explica.
        await this.inspect(this.createProvider(source), path);
        this.store.files.setMissing(existing.id, false);
      }
      const changes = { gameId: game.id, ...(kind ? { kind } : {}) };
      return this.store.addons.update(existing.id, changes) as StoredAddon;
    }
    const { size, format, metadata } = await this.read(source, path);
    if (format !== 'pkg') throw this.onlyPackages();
    const detected = metadata.kind === 'game' ? 'update' : metadata.kind;
    return this.saveAddon(source, path, size, metadata, kind ?? detected, game.id);
  }

  /** Convierte un juego de la biblioteca en actualización o DLC de otro. */
  convertToAddon(game: Game, target: Game, kind: AddonKind): StoredAddon {
    if (game.id === target.id) {
      throw new ApiError(400, 'INVALID_INPUT', t`Un juego no se puede asociar a sí mismo.`);
    }
    if (game.format !== 'pkg') throw this.onlyPackages();
    return this.store.transaction(() => {
      for (const { id } of this.store.addons.list(game.id)) {
        this.store.addons.update(id, { gameId: target.id });
      }
      this.store.games.delete(game.id);
      const { id } = this.store.addons.create({
        gameId: target.id,
        sourceId: game.sourceId,
        path: game.path,
        kind,
        title: game.title,
        titleId: game.titleId,
        version: game.version,
        sizeBytes: game.sizeBytes,
        minFirmware: game.minFirmware,
      });
      const { sha256, integrity } = game;
      return this.store.addons.update(id, { sha256, integrity }) as StoredAddon;
    });
  }

  private onlyPackages(): ApiError {
    return new ApiError(
      409,
      'NOT_A_PACKAGE',
      t`Una actualización o un DLC tiene que ser un paquete, no una imagen ni una carpeta.`,
    );
  }

  private saveAddon(
    source: Source,
    path: string,
    sizeBytes: number | null,
    { title, titleId, version, minFirmware }: PackageMetadata,
    kind: AddonKind,
    gameId: string | null,
  ): StoredAddon {
    const owner = gameId ?? (titleId && this.store.games.findByTitleId(titleId)?.id) ?? null;
    return this.store.addons.create({
      gameId: owner || null,
      sourceId: source.id,
      path,
      kind,
      title,
      titleId,
      version,
      sizeBytes,
      minFirmware,
    });
  }

  private saveGame(
    source: Source,
    path: string,
    { size, format }: { size: number | null; format: GameFormat },
    metadata: PackageMetadata,
    overrides: Partial<Omit<NewGame, 'sourceId' | 'path'>>,
  ): Game {
    const existing = this.store.games.find(source.id, path);
    const detected = {
      title: metadata.title,
      titleId: metadata.titleId,
      contentId: metadata.contentId,
      version: metadata.version,
      platform: metadata.platform,
      minAge: metadata.minAge,
      minFirmware: metadata.minFirmware,
      format,
    };
    const given = Object.fromEntries(
      Object.entries(overrides).filter(([, value]) => value !== undefined),
    );

    let game: Game;
    if (existing) {
      // Fichero cambiado: el hash anterior ya no lo describe. Título y notas se respetan.
      const changed = existing.sizeBytes !== size || format === 'folder';
      game = this.store.games.update(existing.id, {
        sizeBytes: size,
        // Antes de la 0.5 no se leían los paquetes de PS5: se completa lo que falte.
        ...(existing.titleId === null ? { titleId: metadata.titleId } : {}),
        ...(existing.contentId === null ? { contentId: metadata.contentId } : {}),
        ...(existing.version === null ? { version: metadata.version } : {}),
        ...(existing.minAge === null ? { minAge: metadata.minAge } : {}),
        ...(existing.minFirmware === null ? { minFirmware: metadata.minFirmware } : {}),
        ...(changed
          ? {
              version: metadata.version,
              minFirmware: metadata.minFirmware,
              sha256: null,
              integrity: 'unverified' as const,
            }
          : {}),
        ...given,
      }) as Game;
      this.store.files.markClassified(game.id);
      // Se acaba de leer, así que está.
      if (existing.missing) this.store.files.setMissing(game.id, false);
    } else {
      game = this.store.games.create({
        sourceId: source.id,
        path,
        ...detected,
        sizeBytes: size,
        ...given,
      });
    }
    this.store.addons.adopt(game);
    if (metadata.icon && game.coverUpdatedAt === null) {
      this.store.media.setCover(game.id, { mime: 'image/png', data: metadata.icon }, 'package');
    }
    if (metadata.backdrop && game.backdropId === null) {
      const image = { mime: 'image/png', data: metadata.backdrop };
      this.store.media.add(game.id, 'backdrop', image, 'package');
    }
    this.invalidate();
    return this.store.games.get(game.id) as Game;
  }

  /** Si ya hay uno de ese origen sin terminar, devuelve ese. */
  scan(source: Source, automatic = false): Job {
    const current = this.scans.get(source.id);
    if (current && current.finishedAt === null) return current;
    this.store.sources.markScanned(source.id);
    const work = this.scanWork(source);
    const job = this.jobs.add('scan', t`Escanear ${source.name}`, work, { replace: automatic });
    this.scans.set(source.id, job);
    return job;
  }

  private scanWork(source: Source) {
    const work = async (
      provider: SourceProvider,
      { signal, report }: JobContext,
    ): Promise<string> => {
      const files = new Map<string, Found>();
      const unread: string[] = [];
      const pending = [{ path: '', depth: 0 }];
      for (let folder = pending.pop(); folder; folder = pending.pop()) {
        signal.throwIfAborted();
        report(null, t`Buscando juegos: ${files.size} encontrados`);
        let entries: SourceEntry[];
        try {
          entries = await provider.list(folder.path);
        } catch (error) {
          // Una carpeta del sistema o que se acaba de borrar no impide ver las demás. Sin conexión, sí.
          const lost = !(error instanceof SourceError) || error.code === 'UNREACHABLE';
          if (folder.path === '' || lost) throw error;
          unread.push(normalizePath(folder.path));
          continue;
        }
        if (folder.path !== '' && isGameFolder(entries)) {
          files.set(normalizePath(folder.path), { format: 'folder', size: null });
          continue;
        }
        for (const entry of entries) {
          const format = /\.f?pkg$/i.test(entry.name)
            ? 'pkg'
            : isImage(entry.name)
              ? 'image'
              : null;
          if (entry.type === 'directory') {
            if (folder.depth < MAX_SCAN_DEPTH) {
              pending.push({ path: entry.path, depth: folder.depth + 1 });
            }
          } else if (format !== null && files.size < MAX_SCAN_FILES) {
            files.set(normalizePath(entry.path), { format, size: entry.size });
          }
        }
      }

      // Antes de importar, para reconocer los que solo han cambiado de sitio.
      await this.updateMissing(source, provider, new Set(files.keys()), unread, signal);
      let failed = 0;
      let added = 0;
      const games: string[] = [];
      for (const [index, [path, found]] of [...files].entries()) {
        signal.throwIfAborted();
        report(index / files.size, t`Leyendo ${posix.basename(path)}`);
        try {
          const { isNew, game } = await this.importPackage(source, provider, path, found);
          if (isNew) added += 1;
          if (game !== null) games.push(game);
        } catch {
          // Un paquete ilegible no debe impedir importar los demás.
          failed += 1;
        }
      }
      this.onNewGames(games);
      const missing = this.store.files.list(source.id).filter((file) => file.missing).length;
      if (this.info.automatic && this.store.games.withoutInfo(false).length > 0) {
        this.findMissingInfo(false);
      }
      return [
        t`${files.size - failed} paquetes en el catálogo`,
        added > 0 ? t`${added} nuevos` : '',
        missing > 0 ? t`${missing} ya no están en el origen` : '',
        failed > 0 ? t`${failed} no se pudieron leer` : '',
        unread.length > 0 ? t`${unread.length} carpetas no se pudieron abrir` : '',
      ]
        .filter(Boolean)
        .join('; ');
    };
    return (context: JobContext) =>
      connected(this.createProvider(source), (provider) => work(provider, context));
  }

  /** Busca la ficha de un juego. Con `query` manda el usuario y se sustituye lo que hubiera. */
  findInfo(game: Game, query: string | null): Job {
    const provider = this.infoProvider();
    return this.jobs.add('info', t`Buscar ficha de ${game.title}`, async ({ signal, report }) => {
      report(null, t`Consultando PlayStation Store`);
      // Si el usuario no cambia el título propuesto, los ID del paquete son más fiables.
      const known =
        query === null || query === game.title ? await provider.find(game, signal) : null;
      const info = known ?? (query === null ? null : await provider.lookup(query, signal));
      signal.throwIfAborted();
      this.applyInfo(game.id, info, query !== null);
      if (!info) throw new Error(t`No se ha encontrado ese juego en PlayStation Store.`);
      await this.keepTrailer(game.id, signal, (progress) =>
        report(progress, t`Guardando el tráiler`),
      );
      return t`Ficha de ${info.title}`;
    });
  }

  /** Busca las fichas que faltan. Con `retry` insiste en los juegos que no se encontraron. */
  findMissingInfo(retry: boolean): Job {
    const provider = this.infoProvider();
    return this.jobs.add('info', t`Buscar fichas`, async ({ signal, report }) => {
      const ids = this.store.games.withoutInfo(retry);
      let found = 0;
      let failures = 0;
      for (const [index, id] of ids.entries()) {
        const game = this.store.games.get(id);
        if (!game) continue;
        report(index / ids.length, t`Buscando ${game.title}`);
        try {
          const info = await provider.find(game, signal);
          signal.throwIfAborted();
          this.applyInfo(id, info, false);
          if (info) found += 1;
          failures = 0;
          await this.keepTrailer(id, signal, () =>
            report(index / ids.length, t`Guardando el tráiler de ${game.title}`),
          );
        } catch (error) {
          signal.throwIfAborted();
          failures += 1;
          if (failures >= MAX_INFO_FAILURES) throw error;
        }
        if (index < ids.length - 1) await pause(this.info.pauseMs ?? INFO_PAUSE_MS, signal);
        signal.throwIfAborted();
      }
      return t`${found} de ${ids.length} fichas encontradas`;
    });
  }

  /** Un tráiler que no se puede guardar se sigue viendo de PlayStation Store. */
  private async keepTrailer(
    gameId: string,
    signal: AbortSignal,
    onProgress: (fraction: number | null) => void,
  ): Promise<void> {
    const { media } = this.info;
    if (!media) return;
    await media.files.clean(this.store.media.trailers().map(({ id }) => id));
    const trailer = media.keep() ? this.store.media.getTrailer(gameId) : null;
    if (!trailer) return;
    try {
      await media.files.saveTrailer(trailer, signal, onProgress);
    } catch {
      signal.throwIfAborted();
    }
  }

  /** Guarda en el servidor lo que hasta ahora se veía directamente de PlayStation Store. */
  keepMedia({ files }: NonNullable<InfoOptions['media']>): Job {
    return this.jobs.add('info', t`Guardar imágenes y tráilers`, async ({ signal, report }) => {
      const images = this.store.media.remoteImages();
      const trailers = this.store.media.trailers();
      const total = images.length + trailers.length;
      let failed = 0;
      for (const [index, remote] of images.entries()) {
        signal.throwIfAborted();
        report(index / total, t`Guardando imágenes`);
        const image = await files.image(remote.url, signal);
        if (image) this.store.media.keepImage(remote, image);
        else failed += 1;
      }
      for (const [index, trailer] of trailers.entries()) {
        const title = this.store.games.get(trailer.gameId)?.title ?? '';
        const text = t`Guardando el tráiler de ${title}`;
        try {
          await files.saveTrailer(trailer, signal, (fraction) =>
            report((images.length + index + (fraction ?? 0)) / total, text),
          );
        } catch {
          signal.throwIfAborted();
          failed += 1;
        }
      }
      const saved = t`${total - failed} de ${total} ficheros guardados`;
      if (failed > 0) throw new Error(t`${saved}. Los demás se ven de PlayStation Store.`);
      return saved;
    });
  }

  private infoProvider(): GameInfoProvider {
    if (this.info.provider) return this.info.provider;
    throw new ApiError(
      409,
      'INFO_DISABLED',
      t`La búsqueda de fichas está desactivada con VAULT5_GAME_INFO.`,
    );
  }

  private applyInfo(id: string, info: GameInfo | null, replace: boolean): void {
    const keep = this.info.media?.keep() ?? true;
    this.store.transaction(() => {
      // Se relee: el usuario pudo editar o borrar el juego durante la búsqueda.
      const game = this.store.games.get(id);
      if (!game) return;
      const changes: GameChanges = { infoCheckedAt: new Date().toISOString() };
      if (info) {
        if (replace || game.description === '') changes.description = info.description;
        if (replace || game.genres.length === 0) changes.genres = info.genres;
        if (replace || game.developer === null) changes.developer = info.developer;
        if (replace || game.year === null) changes.year = info.year;
        if (replace || game.score === null) changes.score = info.score;
        // La que diga el paquete o el usuario no se cambia por la de otra edición.
        if (game.minAge === null) changes.minAge = info.minAge;
        if (info.cover && game.coverOrigin !== 'user') {
          this.store.media.setCover(id, info.cover, 'provider', keep);
        }
        this.store.media.deleteFrom(id, 'provider');
        const kept = this.store.media.list(id);
        const missing = (kind: MediaKind) => !kept.some((media) => media.kind === kind);
        if (info.backdrop && missing('backdrop')) {
          this.store.media.add(id, 'backdrop', info.backdrop, 'provider', keep);
        }
        if (missing('screenshot')) {
          for (const image of info.screenshots) {
            this.store.media.add(id, 'screenshot', image, 'provider', keep);
          }
        }
        this.store.media.setTrailer(id, info.trailer);
      }
      this.store.games.update(id, changes);
    });
  }

  /** Calcula el hash de un juego, una actualización o un DLC, y lo compara con el de referencia. */
  verify(file: Game | StoredAddon): Job {
    if (file.format === 'folder') {
      throw new ApiError(409, 'NOT_A_FILE', t`Solo se puede verificar un paquete o una imagen.`);
    }
    return this.jobs.add('verify', t`Verificar ${file.title}`, async ({ signal, report }) => {
      const provider = this.providerOf(file);
      const { size } = await provider.stat(file.path);
      const stream = await provider.open(file.path);
      const hash = createHash('sha256');
      let read = 0;
      const stop = () => stream.destroy(new Error('Cancelado'));
      signal.addEventListener('abort', stop, { once: true });
      try {
        for await (const chunk of stream) {
          hash.update(chunk as Buffer);
          read += (chunk as Buffer).length;
          report(size ? read / size : null, t`Calculando SHA-256`);
        }
      } finally {
        signal.removeEventListener('abort', stop);
      }
      signal.throwIfAborted();
      if (size !== null && read !== size) {
        throw new Error(t`Lectura incompleta: ${read} de ${size} bytes.`);
      }

      const actual = hash.digest('hex');
      // El valor de referencia se relee: pudo cambiar mientras se calculaba.
      const isAddon = 'kind' in file;
      const saved = isAddon ? this.store.addons.get(file.id) : this.store.games.get(file.id);
      const expected = saved?.sha256 ?? null;
      const matches = expected === null || expected === actual;
      const changes = {
        sizeBytes: read,
        integrity: matches ? ('verified' as const) : ('mismatch' as const),
        ...(expected === null ? { sha256: actual } : {}),
      };
      if (isAddon) this.store.addons.update(file.id, changes);
      else this.store.games.update(file.id, changes);
      if (!matches) throw new Error(t`El hash no coincide. Calculado: ${actual}`);
      return expected === null ? t`Hash calculado y guardado` : t`El hash coincide`;
    });
  }
}
