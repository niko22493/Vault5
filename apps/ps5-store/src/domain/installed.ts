import { compareVersions, type GameFormat, type GameSummary } from '@vault5/contracts';
import type { ApiClient } from './api-client.ts';
import { NO_FILTERS } from './catalog.ts';

export interface InstalledTitle {
  titleId: string;
  /** Nombre en la consola, si se sabe. */
  title: string | null;
  format: GameFormat;
  sizeBytes: number | null;
  /** Su imagen o su carpeta, que hay que borrar al desinstalarlo. */
  path: string | null;
  canUninstall: boolean;
  /** Sin contar la actualización, si la consola las distingue. null si no se sabe. */
  version: string | null;
  hasPatch: boolean;
}

/** De dónde sale lo que hay en la consola. */
export interface InstalledSource {
  /** Rechaza si la consola no deja saberlo. */
  list(): Promise<InstalledTitle[]>;
  /** Versión de la actualización instalada, o null si no tiene ninguna. */
  patchVersion(titleId: string): Promise<string | null>;
  /** Lo quita de la consola y espera a que termine. Rechaza con `AppError`. */
  uninstall(title: InstalledTitle): Promise<void>;
}

export type InstalledStatus = 'installed' | 'update';

export interface InstalledState {
  /** Los juegos de la consola, por ID. */
  titles: ReadonlyMap<string, InstalledTitle>;
  /** Título de los que tienen una versión más nueva en el servidor, por ID. */
  updates: ReadonlyMap<string, string>;
  /** ID de los que se están desinstalando. */
  removing: ReadonlySet<string>;
}

/** Van en la dirección de una petición, y el servidor admite 5000 caracteres. */
const CHUNK = 400;

export function statusOf(state: InstalledState, titleId: string | null): InstalledStatus | null {
  if (titleId === null || !state.titles.has(titleId)) return null;
  return state.updates.has(titleId) ? 'update' : 'installed';
}

/** Compara lo que hay en la consola con el catálogo del servidor en uso. */
export class InstalledGames {
  private readonly source: InstalledSource;
  private readonly listeners = new Set<() => void>();
  private client: ApiClient | null = null;
  private current: InstalledState = {
    titles: new Map(),
    updates: new Map(),
    removing: new Set(),
  };
  /** Ya se ha mirado alguna vez, con o sin resultado. */
  checked = false;
  /** La última consulta ha podido saber qué hay. */
  known = false;
  /** Número de la última consulta: las anteriores que lleguen después no valen. */
  private turn = 0;

  constructor(source: InstalledSource) {
    this.source = source;
  }

  get state(): InstalledState {
    return this.current;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  connect(client: ApiClient | null): Promise<void> {
    this.client = client;
    return this.refresh();
  }

  /** Si algo falla se queda lo que se supiera: la tienda funciona igual sin esto. */
  async refresh(): Promise<void> {
    this.turn += 1;
    const { turn, client } = this;
    const update = (changes: Partial<InstalledState>) => {
      if (turn === this.turn) this.change(changes);
    };
    try {
      this.known = false;
      const titles = new Map((await this.source.list()).map((title) => [title.titleId, title]));
      this.known = true;
      // Se muestra ya: comparar versiones puede tardar.
      const { updates } = this.current;
      update({
        titles,
        updates: new Map([...updates].filter(([titleId]) => titles.has(titleId))),
      });
      if (client === null) return;
      update({ updates: await this.findUpdates(client, titles) });
    } catch {
      // Sin ShadowMount+ ni acceso a los ficheros, o sin red.
    } finally {
      this.checked = true;
    }
  }

  /** Rechaza con `AppError`. */
  async uninstall(title: InstalledTitle): Promise<void> {
    const { titleId } = title;
    if (this.current.removing.has(titleId)) return;
    this.change({ removing: new Set([...this.current.removing, titleId]) });
    try {
      await this.source.uninstall(title);
    } finally {
      await this.refresh();
      const removing = [...this.current.removing].filter((id) => id !== titleId);
      this.change({ removing: new Set(removing) });
    }
  }

  private change(changes: Partial<InstalledState>): void {
    this.current = { ...this.current, ...changes };
    for (const listener of this.listeners) listener();
  }

  private async findUpdates(
    client: ApiClient,
    titles: ReadonlyMap<string, InstalledTitle>,
  ): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    for (const game of await this.fetchGames(client, [...titles.keys()])) {
      const title = titles.get(game.titleId ?? '');
      const { newestVersion } = game;
      if (!title || title.version === null || newestVersion === null) continue;
      if (compareVersions(newestVersion, title.version) <= 0) continue;
      try {
        const patch = await this.source.patchVersion(title.titleId);
        if (patch !== null && compareVersions(newestVersion, patch) <= 0) continue;
      } catch {
        // Tiene una actualización y no se sabe cuál: mejor no avisar en falso.
        if (title.hasPatch) continue;
      }
      found.set(title.titleId, game.title);
    }
    return found;
  }

  private async fetchGames(client: ApiClient, titleIds: string[]): Promise<GameSummary[]> {
    const games: GameSummary[] = [];
    for (let start = 0; start < titleIds.length; start += CHUNK) {
      const query = { ...NO_FILTERS, titleIds: titleIds.slice(start, start + CHUNK) };
      for (let page = 1, pages = 1; page <= pages; page += 1) {
        const result = await client.games({ ...query, page });
        games.push(...result.items);
        pages = result.totalPages;
      }
    }
    return games;
  }
}
