import type { GameSort, GameSummary, Platform } from '@vault5/contracts';
import type { ApiClient } from './api-client.ts';
import { toAppError, type AppError } from './errors.ts';

export interface Filters {
  search: string;
  platform: Platform | null;
  sort: GameSort;
}

export interface CatalogState {
  filters: Filters;
  status: 'loading' | 'ready' | 'error';
  items: GameSummary[];
  total: number;
  error: AppError | null;
}

const PLATFORM_CYCLE: (Platform | null)[] = [null, 'ps5', 'ps4'];
const SORT_CYCLE: GameSort[] = ['title', 'recent', 'size'];

const after = <T>(cycle: T[], current: T): T =>
  cycle[(cycle.indexOf(current) + 1) % cycle.length] as T;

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
    filters: { search: '', platform: null, sort: 'title' },
    status: 'loading',
    items: [],
    total: 0,
    error: null,
  };

  constructor(client: ApiClient) {
    this.client = client;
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

  search(search: string): Promise<void> {
    return this.filter({ search: search.trim() });
  }
  nextPlatform(): Promise<void> {
    return this.filter({ platform: after(PLATFORM_CYCLE, this.current.filters.platform) });
  }
  nextSort(): Promise<void> {
    return this.filter({ sort: after(SORT_CYCLE, this.current.filters.sort) });
  }
  clearFilters(): Promise<void> {
    return this.filter({ search: '', platform: null });
  }

  private filter(changes: Partial<Filters>): Promise<void> {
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
      const items = [...this.current.items, ...result.items.filter((game) => !known.has(game.id))];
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
