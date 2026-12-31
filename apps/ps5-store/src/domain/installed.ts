import { compareVersions, type GameSummary } from '@vault5/contracts';
import type { ApiClient } from './api-client.ts';
import { NO_FILTERS } from './catalog.ts';

export interface InstalledTitle {
  titleId: string;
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
}

export type InstalledStatus = 'installed' | 'update';

export interface InstalledState {
  /** ID de cada juego de la consola. */
  titleIds: ReadonlySet<string>;
  /** Título de los que tienen una versión más nueva en el servidor, por ID. */
  updates: ReadonlyMap<string, string>;
}

/** Van en la dirección de una petición, y el servidor admite 5000 caracteres. */
const CHUNK = 400;

export function statusOf(state: InstalledState, titleId: string | null): InstalledStatus | null {
  if (titleId === null || !state.titleIds.has(titleId)) return null;
  return state.updates.has(titleId) ? 'update' : 'installed';
}

/** Compara lo que hay en la consola con el catálogo del servidor en uso. */
export class InstalledGames {
  private readonly source: InstalledSource;
  private readonly listeners = new Set<() => void>();
  private client: ApiClient | null = null;
  private current: InstalledState = { titleIds: new Set(), updates: new Map() };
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
    const update = (state: InstalledState) => {
      if (turn !== this.turn) return;
      this.current = state;
      for (const listener of this.listeners) listener();
    };
    try {
      const titles = new Map((await this.source.list()).map((title) => [title.titleId, title]));
      const titleIds = new Set(titles.keys());
      // Se muestra ya: comparar versiones puede tardar.
      const { updates } = this.current;
      update({
        titleIds,
        updates: new Map([...updates].filter(([titleId]) => titleIds.has(titleId))),
      });
      if (client === null) return;
      update({ titleIds, updates: await this.findUpdates(client, titles) });
    } catch {
      // Sin ShadowMount+ ni acceso a los ficheros, o sin red.
    }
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
