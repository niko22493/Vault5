import type { GameSummary, Page } from '@vault5/contracts';
import { describe, expect, it } from 'vitest';
import type { ApiClient, CatalogQuery } from './api-client.ts';
import { Catalog } from './catalog.ts';
import { AppError } from './errors.ts';

const summary = (id: string) => ({ id, title: id }) as GameSummary;

function setup(answer: (query: CatalogQuery) => Promise<string[]>, totalPages = 2) {
  const queries: CatalogQuery[] = [];
  const games = async (query: CatalogQuery): Promise<Page<GameSummary>> => {
    queries.push(query);
    const items = (await answer(query)).map(summary);
    return { items, page: query.page, pageSize: 2, total: 3, totalPages };
  };
  return { catalog: new Catalog({ games } as unknown as ApiClient), queries };
}

describe('Catalog', () => {
  it('añade páginas sin repetir juegos y se detiene al final', async () => {
    const { catalog, queries } = setup(async ({ page }) => (page === 1 ? ['a', 'b'] : ['b', 'c']));
    await catalog.reload();
    await Promise.all([catalog.loadMore(), catalog.loadMore()]);
    await catalog.loadMore();
    expect(catalog.state.items.map(({ id }) => id)).toEqual(['a', 'b', 'c']);
    expect(queries).toHaveLength(2);
  });

  it('una respuesta lenta no pisa una búsqueda posterior', async () => {
    let release = () => {};
    const { catalog } = setup(async ({ search }) => {
      if (search === 'nuevo') return ['nuevo'];
      await new Promise<void>((resolve) => (release = resolve));
      return ['viejo'];
    });
    const slow = catalog.reload();
    await catalog.filter({ search: 'nuevo' });
    release();
    await slow;
    expect(catalog.state.items.map(({ id }) => id)).toEqual(['nuevo']);
  });

  it('muestra el error de la primera página y se recupera', async () => {
    let broken = true;
    const { catalog } = setup(async () => {
      if (broken) throw new AppError('NETWORK', 'sin red');
      return ['a'];
    });
    await catalog.reload();
    expect(catalog.state).toMatchObject({ status: 'error', error: { code: 'NETWORK' } });
    broken = false;
    await catalog.reload();
    expect(catalog.state).toMatchObject({ status: 'ready', error: null });
  });

  it('un fallo en otra página conserva lo ya cargado', async () => {
    let broken = false;
    const { catalog } = setup(async ({ page }) => {
      if (broken) throw new AppError('NETWORK', 'sin red');
      return [`p${page}`];
    });
    await catalog.reload();
    broken = true;
    await catalog.loadMore();
    expect(catalog.state).toMatchObject({ status: 'ready', items: [{ id: 'p1' }] });
    broken = false;
    await catalog.loadMore();
    expect(catalog.state.items).toHaveLength(2);
  });

  it('recorre los órdenes y vuelve al primero', async () => {
    const { catalog } = setup(async () => []);
    const seen: unknown[] = [];
    for (let index = 0; index < 4; index += 1) {
      await catalog.nextSort();
      seen.push(catalog.state.filters.sort);
    }
    expect(seen).toEqual(['recent', 'score', 'size', 'title']);
  });

  it('quitar filtros conserva el orden y la selección de juegos', async () => {
    const { catalog, queries } = setup(async () => []);
    await catalog.filter({ ids: ['a'], genre: 'Acción', platform: 'ps5', sort: 'size' });
    expect(catalog.filtered).toBe(true);
    await catalog.clearFilters();
    expect(catalog.filtered).toBe(false);
    expect(queries.at(-1)).toMatchObject({ ids: ['a'], genre: null, platform: null, sort: 'size' });
  });
});
