import { ApiError } from './errors.ts';
import type { GameInfo, GameInfoProvider } from './game-info.ts';
import { t } from './i18n.ts';
import type { Job, JobQueue } from './jobs.ts';
import type { StoreMedia } from './store-media.ts';
import type { Game, GameChanges, MediaKind, Store } from './store.ts';

/** Cortesía con PlayStation Store: una biblioteca grande no debe parecer un ataque. */
const INFO_PAUSE_MS = 3_000;

const MAX_INFO_FAILURES = 3;

export interface InfoOptions {
  /** null si está desactivado. */
  provider: GameInfoProvider | null;
  /** Buscar también al terminar un escaneo. */
  automatic: boolean;
  pauseMs?: number;
  /** Dónde se guarda lo de PlayStation Store, y si se ha elegido guardarlo. Sin esto, no se guarda. */
  media?: { files: StoreMedia; keep: () => boolean };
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

/** Completa las fichas de los juegos con lo que publica PlayStation Store. */
export class InfoFinder {
  private readonly store: Store;
  private readonly jobs: JobQueue;
  private readonly options: InfoOptions;

  constructor(store: Store, jobs: JobQueue, options: InfoOptions) {
    this.store = store;
    this.jobs = jobs;
    this.options = options;
  }

  /** Busca las de los juegos nuevos, si se ha elegido que se haga sola. */
  afterScan(): void {
    if (this.options.automatic && this.store.games.withoutInfo(false).length > 0) {
      this.findMissing(false);
    }
  }

  /** Busca la ficha de un juego. Con `query` manda el usuario y se sustituye lo que hubiera. */
  find(game: Game, query: string | null): Job {
    const provider = this.provider();
    return this.jobs.add('info', t`Buscar ficha de ${game.title}`, async ({ signal, report }) => {
      report(null, t`Consultando PlayStation Store`);
      // Si el usuario no cambia el título propuesto, los ID del paquete son más fiables.
      const known =
        query === null || query === game.title ? await provider.find(game, signal) : null;
      const info = known ?? (query === null ? null : await provider.lookup(query, signal));
      signal.throwIfAborted();
      this.apply(game.id, info, query !== null);
      if (!info) throw new Error(t`No se ha encontrado ese juego en PlayStation Store.`);
      await this.keepTrailer(game.id, signal, (progress) =>
        report(progress, t`Guardando el tráiler`),
      );
      return t`Ficha de ${info.title}`;
    });
  }

  /** Busca las fichas que faltan. Con `retry` insiste en los juegos que no se encontraron. */
  findMissing(retry: boolean): Job {
    const provider = this.provider();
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
          this.apply(id, info, false);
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
        if (index < ids.length - 1) await pause(this.options.pauseMs ?? INFO_PAUSE_MS, signal);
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
    const { media } = this.options;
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

  private provider(): GameInfoProvider {
    if (this.options.provider) return this.options.provider;
    throw new ApiError(
      409,
      'INFO_DISABLED',
      t`La búsqueda de fichas está desactivada con VAULT5_GAME_INFO.`,
    );
  }

  private apply(id: string, info: GameInfo | null, replace: boolean): void {
    const keep = this.options.media?.keep() ?? true;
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
}
