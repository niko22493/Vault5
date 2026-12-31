import type { GameSummary } from '@vault5/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ConsoleGames } from '../installer/console-games.ts';
import type { ApiClient, CatalogQuery, HttpRequest } from './api-client.ts';
import { InstalledGames, statusOf, type InstalledTitle } from './installed.ts';

const title = (titleId: string, version: string | null, hasPatch = false): InstalledTitle => ({
  titleId,
  version,
  hasPatch,
});

function setup(titles: InstalledTitle[], patches: Record<string, string | Error | null> = {}) {
  const versions: Record<string, string> = { A: '1.10', B: '1.00', C: '2.00', D: '3.00' };
  const queries: CatalogQuery[] = [];
  const client = {
    games: async (query: CatalogQuery) => {
      queries.push(query);
      const items = (query.titleIds ?? []).map((id) => ({
        id,
        titleId: id,
        title: `Juego ${id}`,
        newestVersion: versions[id] ?? null,
      })) as GameSummary[];
      return { items, page: 1, pageSize: 30, total: items.length, totalPages: 1 };
    },
  } as unknown as ApiClient;
  const source = {
    list: vi.fn(async () => titles),
    patchVersion: async (id: string) => {
      const patch = patches[id] ?? null;
      if (patch instanceof Error) throw patch;
      return patch;
    },
  };
  return { games: new InstalledGames(source), client, source, queries };
}

describe('InstalledGames', () => {
  it('avisa solo de lo que de verdad es más nuevo que lo instalado', async () => {
    const unknown = new Error('no responde');
    const { games, client } = setup(
      [
        title('A', '1.9'),
        title('B', '01.000.000'),
        title('C', '1.00', true),
        title('D', '1.00', true),
        title('E', null),
      ],
      { C: '2.00', D: unknown },
    );
    await games.connect(client);
    const status = (id: string | null) => statusOf(games.state, id);
    expect(['A', 'B', 'C', 'D', 'E'].map(status)).toEqual([
      'update',
      'installed',
      'installed',
      'installed',
      'installed',
    ]);
    expect(status('X')).toBeNull();
    expect(status(null)).toBeNull();
    expect([...games.state.updates.values()]).toEqual(['Juego A']);
  });

  it('sin servidor dice qué hay instalado, y si la consola no contesta conserva lo que sabía', async () => {
    const { games, source, queries } = setup([title('A', '1.0')]);
    await games.connect(null);
    expect(statusOf(games.state, 'A')).toBe('installed');
    expect(queries).toEqual([]);
    source.list.mockRejectedValueOnce(new Error('cerrado'));
    await games.refresh();
    expect(statusOf(games.state, 'A')).toBe('installed');
  });
});

describe('ConsoleGames', () => {
  const answer =
    (bodies: Record<string, unknown>): HttpRequest =>
    async (url) => {
      const body = bodies[url.replace('http://127.0.0.1:10101/api/v1/', '')];
      if (body === undefined) throw new Error('refused');
      return {
        ...{ status: 200, ok: true, url, headers: {} },
        text: async () => '',
        json: async () => body,
      };
    };
  const files = { readDir: () => [{ name: 'CUSA00009' }, { name: 'NPXS40000' }] };

  it('pregunta a ShadowMount+ y descarta lo que no está instalado', async () => {
    const games = [
      { title_id: 'PPSA00001', version: '01.002.000', installed: true, has_patch: true },
      { title_id: 'PPSA00002', version: '', installed: true },
      { title_id: 'PPSA00003', version: '01.00', installed: false },
      { title_id: 'raro', installed: true },
    ];
    const info = { status: 0, patch: { installed: true, version: '01.004.000' } };
    const source = new ConsoleGames(
      answer({ games: { status: 0, games }, 'games/info': info }),
      files,
    );
    expect(await source.list()).toEqual([
      { titleId: 'PPSA00001', version: '01.002.000', hasPatch: true },
      { titleId: 'PPSA00002', version: null, hasPatch: false },
    ]);
    expect(await source.patchVersion('PPSA00001')).toBe('01.004.000');
  });

  it('sin ShadowMount+ mira las carpetas', async () => {
    const source = new ConsoleGames(answer({}), files);
    expect(await source.list()).toEqual([{ titleId: 'CUSA00009', version: null, hasPatch: false }]);
    await expect(source.patchVersion('CUSA00009')).rejects.toThrow();
    const broken = new ConsoleGames(answer({ games: { status: 5 } }), files);
    expect(await broken.list()).toHaveLength(1);
  });
});
