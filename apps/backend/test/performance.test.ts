/** Lo que no debe crecer con el tamaño del catálogo ni repetirse en cada visita. */
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { Discover, GameDetail, GameSummary, Page } from '@vault5/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp, type App } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { PNG } from './fixtures.ts';

const PASSWORD = 'contraseña de prueba';
const GAMES = 40;

let root = '';
let app: App;
let token = '';

const get = async <T>(url: string): Promise<T> => {
  const headers = { authorization: `Bearer ${token}` };
  const response = await app.server.inject({ url: `/api/v1${url}`, headers });
  expect(response.statusCode).toBe(200);
  return response.json<T>();
};

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'vault5-rendimiento-'));
  app = createApp({
    config: loadConfig({
      VAULT5_ADMIN_USER: 'nadie',
      VAULT5_ADMIN_PASSWORD: PASSWORD,
      VAULT5_SECRET_KEY: 'clave-de-prueba-0123456789abcdefghij',
      ...{ VAULT5_STORE_UPDATES: 'off', VAULT5_GAME_INFO: 'off', LOG_LEVEL: 'silent' },
      VAULT5_DATA_DIR: root,
    }),
    databaseFile: join(root, 'vault5.sqlite'),
    passwordCost: 16,
  });
  const login = await app.server.inject({
    method: 'POST',
    url: '/api/v1/login',
    payload: { username: 'nadie', password: PASSWORD },
  });
  token = login.json<{ token: string }>().token;

  const { store } = app;
  const { id: sourceId } = store.sources.create('Disco', 'local', {});
  store.transaction(() => {
    for (let index = 0; index < GAMES; index += 1) {
      const common = { sourceId, titleId: `CUSA${index + 10_000}`, sizeBytes: 1000 + index };
      const game = store.games.create({
        ...{ ...common, path: `juego-${index}.pkg`, title: `Juego ${index}`, version: '01.00' },
        ...{ contentId: null, platform: 'ps4', format: 'pkg', minAge: null },
      });
      // Los impares no tienen nada.
      if (index % 2 === 1) continue;
      store.media.add(game.id, 'screenshot', { mime: 'image/png', data: PNG }, 'user');
      for (const [kind, version] of [
        ['dlc', null],
        ['update', '01.02'],
        ['update', `01.${index + 10}`],
      ] as const) {
        store.addons.create({
          ...{ ...common, gameId: game.id, kind, version, title: `Extra de ${index}` },
          minFirmware: null,
          path: `extra-${index}-${version ?? kind}.pkg`,
        });
      }
    }
  });
});
afterAll(async () => {
  await app.server.close();
  await rm(root, { recursive: true, force: true });
});

describe('catálogo', () => {
  async function queries(url: string): Promise<number> {
    const prepare = vi.spyOn(DatabaseSync.prototype, 'prepare');
    try {
      await get(url);
      return prepare.mock.calls.length;
    } finally {
      prepare.mockRestore();
    }
  }

  it.each(['/games', '/admin/games'])(
    '%s hace las mismas consultas con 2 juegos o 40',
    async (url) => {
      expect(await queries(`${url}?pageSize=40`)).toBe(await queries(`${url}?pageSize=2`));
    },
  );

  it('da a cada juego lo suyo', async () => {
    const { items } = await get<Page<GameSummary>>(`/games?pageSize=${GAMES}`);
    const admin = await get<Page<GameDetail>>(`/admin/games?pageSize=${GAMES}`);
    expect(items).toHaveLength(GAMES);
    for (const game of items) {
      const index = Number(game.title.split(' ')[1]);
      const even = index % 2 === 0;
      const newest = even ? `01.${index + 10}` : '01.00';
      expect(game.newestVersion).toBe(newest);
      const detail = await get<GameDetail>(`/games/${game.id}`);
      expect(detail.newestVersion).toBe(newest);
      expect(detail.screenshots).toHaveLength(even ? 1 : 0);
      expect(detail.addons.map(({ version }) => version)).toEqual(
        even ? [newest, '01.02', null] : [],
      );
      const listed = admin.items.find(({ id }) => id === game.id);
      expect(listed?.addons.map(({ id }) => id)).toEqual(detail.addons.map(({ id }) => id));
      expect(listed?.screenshots).toEqual(detail.screenshots);
    }
  });

  it('repite en Descubrir el mismo juego en varias filas', async () => {
    const { featured, rows } = await get<Discover>('/discover');
    const shown = [...featured, ...rows.flatMap((row) => row.items)];
    expect(featured).toHaveLength(5);
    expect(new Set(shown.map(({ id }) => id)).size).toBeLessThan(shown.length);
    for (const game of shown) {
      expect(game).toEqual(shown.find(({ id }) => id === game.id));
    }
  });
});

describe('panel', () => {
  const load = (name: string, headers: Record<string, string> = {}) =>
    app.server.inject({ url: `/admin/${name}`, headers });
  const original = (name: string) => readFile(new URL(`../panel/${name}`, import.meta.url));

  it.each(['index.html', 'panel.js', 'inter.ttf'])('envía %s comprimido', async (name) => {
    const plain = await load(name);
    const small = await load(name, { 'accept-encoding': 'gzip, deflate' });
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(plain.rawPayload.equals(await original(name))).toBe(true);
    expect(small.headers).toMatchObject({ 'content-encoding': 'gzip', vary: 'Accept-Encoding' });
    expect(gunzipSync(small.rawPayload).equals(plain.rawPayload)).toBe(true);
    expect(small.rawPayload.length).toBeLessThan(plain.rawPayload.length * 0.8);
  });

  it('no repite lo que el navegador ya tiene', async () => {
    const { headers } = await load('panel.js');
    const again = await load('panel.js', {
      ...{ 'if-none-match': `"otro", ${String(headers.etag)}`, 'accept-encoding': 'gzip' },
    });
    expect(again.statusCode).toBe(304);
    expect(again.rawPayload).toHaveLength(0);
    expect(again.headers['cache-control']).toBe('no-cache');
    expect((await load('panel.js', { 'if-none-match': 'W/"viejo"' })).statusCode).toBe(200);
  });

  it('respeta a quien no admite gzip', async () => {
    const { headers } = await load('panel.js', { 'accept-encoding': 'gzip;q=0, identity' });
    expect(headers['content-encoding']).toBeUndefined();
  });

  it('pide de una vez todos sus módulos', async () => {
    const page = (await original('index.html')).toString();
    const asked = [...page.matchAll(/modulepreload" href="\/admin\/([^"]+)"/g)].map(
      ([, name]) => name,
    );
    const names = await readdir(new URL('../panel/', import.meta.url), { recursive: true });
    const modules = names
      .map((name) => name.replaceAll('\\', '/'))
      .filter((name) => /\.js$/.test(name));
    expect(asked.sort()).toEqual(modules.sort());
    for (const name of modules) {
      const { statusCode, headers } = await load(name);
      expect([statusCode, headers['content-type']], name).toEqual([
        200,
        expect.stringContaining('javascript'),
      ]);
    }
  });

  it('no sirve otros ficheros', async () => {
    for (const name of ['OFL.txt', '..%2fpackage.json', 'constructor', 'views', 'views/']) {
      expect((await load(name)).statusCode).toBe(404);
    }
  });
});
