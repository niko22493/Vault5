import type { GameSort, GameSummary, Platform } from '@vault5/contracts';
import type { ApiClient } from './api-client.ts';
import { toAppError, type AppError } from './errors.ts';
import type { InstalledStatus } from './installed.ts';

export interface Filters {
  search: string;
  platform: Platform | null;
  genre: string | null;
  /** Limita el catálogo a estos juegos; null para todos. */
  ids: string[] | null;
  /** Solo lo instalado en la consola, o lo que tiene una versión más nueva. */
  installed: InstalledStatus | null;
  /** Los ID de consola que corresponden a `installed`. */
  titleIds: string[] | null;
  sort: GameSort;
}

export const NO_FILTERS: Filters = {
  search: '',
  platform: null,
  genre: null,
  ids: null,
  installed: null,
  titleIds: null,
  sort: 'title',
};

export interface CatalogState {
  filters: Filters;
  status: 'loading' | 'ready' | 'error';
  items: GameSummary[];
  total: number;
  error: AppError | null;
}

/** En el orden en que se ofrecen. */
export const SORTS: GameSort[] = ['title', 'recent', 'score', 'size'];

/** Catálogo de un servidor, con filtros y carga por páginas. */
export class Catalog {
  private readonly client: ApiClient;
  private readonly listeners = new Set<() => void>();
  private page = 0;
  private totalPages = 1;
  private loading = false;
  /** Descarta respuestas de filtros que ya no están puestos. */
  private generation = 0;
  private current: CatalogState = {
    filters: NO_FILTERS,
    status: 'loading',
    items: [],
    total: 0,
    error: null,
  };

  constructor(client: ApiClient, filters: Partial<Filters> = {}) {
    this.client = client;
    this.current = { ...this.current, filters: { ...NO_FILTERS, ...filters } };
  }

  get state(): CatalogState {
    return this.current;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  reload(): Promise<void> {
    this.generation += 1;
    this.page = 0;
    this.totalPages = 1;
    this.loading = false;
    this.update({ status: 'loading', items: [], total: 0, error: null });
    return this.loadPage();
  }

  /** Si falla una página posterior, lo ya cargado sigue en pantalla y se reintenta al avanzar. */
  loadMore(): Promise<void> {
    if (this.current.status !== 'ready' || this.page >= this.totalPages) return Promise.resolve();
    return this.loadPage();
  }

  /** Hay algún filtro que el usuario puede quitar. */
  get filtered(): boolean {
    const { search, platform, genre, installed } = this.current.filters;
    return search !== '' || platform !== null || genre !== null || installed !== null;
  }

  clearFilters(): Promise<void> {
    return this.filter({
      ...{ search: '', platform: null, genre: null },
      ...{ installed: null, titleIds: null },
    });
  }

  filter(changes: Partial<Filters>): Promise<void> {
    this.update({ filters: { ...this.current.filters, ...changes } });
    return this.reload();
  }

  private async loadPage(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    const { generation } = this;
    try {
      const result = await this.client.games({ ...this.current.filters, page: this.page + 1 });
      if (generation !== this.generation) return;
      this.page = result.page;
      this.totalPages = result.totalPages;
      // Si el catálogo cambió entre páginas, un juego puede venir repetido.
      const known = new Set(this.current.items.map((game) => game.id));
      const { titleIds } = this.current.filters;
      const items = [
        ...this.current.items,
        // Un servidor anterior a la 0.8 no entiende `titleIds` y los envía todos.
        ...result.items.filter(
          (game) => !known.has(game.id) && (titleIds?.includes(game.titleId ?? '') ?? true),
        ),
      ];
      this.update({ status: 'ready', items, total: result.total, error: null });
    } catch (error) {
      if (generation !== this.generation) return;
      if (this.page === 0) this.update({ status: 'error', error: toAppError(error) });
    } finally {
      if (generation === this.generation) this.loading = false;
    }
  }

  private update(changes: Partial<CatalogState>): void {
    this.current = { ...this.current, ...changes };
    for (const listener of this.listeners) listener();
  }
}
