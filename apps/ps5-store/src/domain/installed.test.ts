import type { GameSummary } from '@vault5/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ConsoleGames } from '../installer/console-games.ts';
import type { ApiClient, CatalogQuery, HttpRequest } from './api-client.ts';
import { InstalledGames, statusOf, type InstalledTitle } from './installed.ts';

const title = (titleId: string, version: string | null, hasPatch = false): InstalledTitle => ({
  ...{ titleId, version, hasPatch },
  ...{ title: null, format: 'pkg', sizeBytes: null, path: null, canUninstall: true },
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
    uninstall: vi.fn(async ({ titleId }: InstalledTitle) => {
      titles = titles.filter((title) => title.titleId !== titleId);
    }),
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

it('al desinstalar lo cuenta, y si falla sigue instalado', async () => {
  const { games, source } = setup([title('A', '1.0'), title('B', '1.0')]);
  await games.connect(null);
  source.uninstall.mockRejectedValueOnce(new Error('abierto'));
  await expect(games.uninstall(title('A', null))).rejects.toThrow('abierto');
  expect(statusOf(games.state, 'A')).toBe('installed');
  const done = games.uninstall(title('A', null));
  expect([...games.state.removing]).toEqual(['A']);
  await done;
  expect(games.state.removing.size).toBe(0);
  expect([...games.state.titles.keys()]).toEqual(['B']);
});

describe('ConsoleGames', () => {
  type Answer = object | ((body: Record<string, unknown>) => object);
  const calls: string[] = [];
  const answer =
    (bodies: Record<string, Answer>): HttpRequest =>
    async (url, options) => {
      const path = url.replace('http://127.0.0.1:10101/api/v1/', '');
      calls.push(path);
      const found = bodies[path];
      const body =
        typeof found === 'function'
          ? (found as (body: unknown) => object)(JSON.parse(options?.body ?? '{}'))
          : found;
      if (body === undefined) throw new Error('refused');
      return {
        ...{ status: 200, ok: true, url, headers: {} },
        text: async () => '',
        json: async () => body,
      };
    };
  const files = { readDir: () => [{ name: 'CUSA00009' }, { name: 'NPXS40000' }] };
  const consoleGames = (bodies: Record<string, Answer>) =>
    new ConsoleGames({
      ...{ request: answer(bodies), files, delay: async () => {} },
      ownId: 'PPSA99105',
    });
  const installedImage = {
    ...{ title_id: 'PPSA00005', installed: true, source_type: 'image', can_uninstall: true },
    ...{ can_manage_source: true, path: '/mnt/usb0/homebrew/x.ffpkg' },
  };

  it('pregunta a ShadowMount+ y descarta lo que no está instalado', async () => {
    const games = [
      {
        ...{ title_id: 'PPSA00001', version: '01.002.000', installed: true, has_patch: true },
        ...{ title_name: 'Uno', source_type: 'pkg', app_db_size_bytes: 5000, can_uninstall: true },
        path: '/user/app/PPSA00001/app.pkg',
      },
      { title_id: 'PPSA00002', version: '', installed: true },
      { title_id: 'PPSA00003', version: '01.00', installed: false },
      { title_id: 'raro', installed: true },
      { title_id: 'PPSA99105', installed: true, can_uninstall: true },
      installedImage,
    ];
    const info = { status: 0, patch: { installed: true, version: '01.004.000' } };
    const source = consoleGames({ games: { status: 0, games }, 'games/info': info });
    expect(await source.list()).toMatchObject([
      {
        ...{ titleId: 'PPSA00001', title: 'Uno', version: '01.002.000', hasPatch: true },
        ...{ format: 'pkg', sizeBytes: 5000, path: null, canUninstall: true },
      },
      { titleId: 'PPSA00002', version: null, hasPatch: false, canUninstall: false },
      { titleId: 'PPSA99105', canUninstall: false },
      { titleId: 'PPSA00005', format: 'image', path: '/mnt/usb0/homebrew/x.ffpkg' },
    ]);
    expect(await source.patchVersion('PPSA00001')).toBe('01.004.000');
  });

  it('sin ShadowMount+ mira las carpetas', async () => {
    const source = consoleGames({});
    expect(await source.list()).toMatchObject([
      { titleId: 'CUSA00009', version: null, sizeBytes: null, canUninstall: false },
    ]);
    expect(await source.checkAvailability()).toMatchObject({ available: false });
    await expect(source.patchVersion('CUSA00009')).rejects.toThrow();
    expect(await consoleGames({ games: { status: 5 } }).list()).toHaveLength(1);
  });

  it('desinstala y después borra la imagen, sin tocar el paquete de otro', async () => {
    let installed = true;
    let polls = 0;
    const bodies = {
      games: () => ({ status: 0, games: [{ ...installedImage, installed }] }),
      'games/uninstall': () => {
        installed = false;
        return { status: 0, uninstall_requested: true };
      },
      'games/delete': (body: object) => {
        expect(body).toEqual({ title_id: 'PPSA00005', confirm: true });
        return { status: 0, job_id: 7 };
      },
      'games/storage/status': () => {
        polls += 1;
        return { status: 0, state: polls < 3 ? 'deleting' : 'completed' };
      },
    };
    const source = consoleGames(bodies);
    const [image] = await source.list();
    calls.length = 0;
    await source.uninstall(image as InstalledTitle);
    expect(calls.filter((path) => path !== 'games')).toEqual([
      'games/uninstall',
      'games/delete',
      ...Array.from({ length: 3 }, () => 'games/storage/status'),
    ]);
    installed = true;
    calls.length = 0;
    await source.uninstall({ ...(image as InstalledTitle), path: null });
    expect(calls).not.toContain('games/delete');
  });

  it('explica por qué no se desinstala', async () => {
    const image = title('PPSA00005', null);
    const active = { status: 16, error_reason: 'game_active' };
    await expect(consoleGames({ 'games/uninstall': active }).uninstall(image)).rejects.toThrow(
      'está abierto',
    );
    const stuck = consoleGames({
      games: { status: 0, games: [installedImage] },
      'games/uninstall': { status: 0 },
    });
    await expect(stuck.uninstall(image)).rejects.toMatchObject({ code: 'UNINSTALL_FAILED' });
    await expect(consoleGames({}).uninstall(image)).rejects.toThrow('no responde');
  });

  it('espera a que aparezca lo que se acaba de copiar', async () => {
    let polls = 0;
    const game = { ...installedImage, title_id: 'PPSA00006', path: '/user/data/homebrew/y.exfat' };
    const source = consoleGames({
      scan: { status: 0, queued: true },
      games: () => {
        polls += 1;
        return { status: 0, games: polls < 3 ? [installedImage] : [installedImage, game] };
      },
    });
    await source.mount({ path: '/data/homebrew/y.exfat', titleId: null });
    expect(polls).toBe(3);
    const missing = source.mount({ path: '/data/homebrew/z.exfat', titleId: null });
    await expect(missing).rejects.toMatchObject({ code: 'NOT_MOUNTED' });
  });
});
