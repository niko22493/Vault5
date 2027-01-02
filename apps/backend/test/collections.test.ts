import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseDiscover, parseGamePage, parseSimilarGames } from '@vault5/contracts';
import { describe, expect, it } from 'vitest';
import {
  call,
  connectConsole,
  firstGame,
  login,
  root,
  scanLibrary,
  withServer,
} from './api-server.ts';

withServer();

describe('permisos y colecciones', () => {
  const ana = { username: 'ana', password: 'clave-de-ana', role: 'user' };
  const setup = async () => {
    await scanLibrary();
    const [game, other] = [await firstGame(), await firstGame('Otro')];
    const { id } = (await call('POST', '/admin/users', { body: ana })).json<{ id: string }>();
    const token = await connectConsole(ana.username, ana.password);
    const see = async () =>
      parseGamePage((await call('GET', '/games', { token })).json()).items.map((item) => item.id);
    const limit = (body: object) => call('PATCH', `/admin/users/${id}`, { body });
    return { game, other, token, see, limit };
  };

  it('una cuenta no ve los juegos ocultos por ningún camino', async () => {
    const { game, other, token, see, limit } = await setup();
    await call('PATCH', `/admin/games/${game.id}`, { body: { genres: ['Miedo'] } });
    expect(await see()).toHaveLength(2);
    expect((await limit({ hiddenGames: [game.id, 'no-existe'] })).json()).toMatchObject({
      hiddenGames: [game.id],
    });
    expect(await see()).toEqual([other.id]);
    const get = (url: string) => call('GET', url, { token });
    for (const url of ['', '/download', '/files']) {
      expect((await get(`/games/${game.id}${url}`)).statusCode).toBe(404);
    }
    expect((await get('/genres')).json()).toEqual([]);
    expect((await get('/discover')).body).not.toContain(game.id);
    // Tampoco desde su sesión del navegador, y el administrador los sigue viendo.
    const session = await login(ana.username, ana.password);
    expect((await call('GET', `/games/${game.id}`, { token: session })).statusCode).toBe(404);
    expect(parseGamePage((await call('GET', '/games')).json()).total).toBe(2);

    await call('POST', '/console/sync', { token, body: { received: [], jobs: [] } });
    const [device] = (await call('GET', '/admin/devices')).json<{ id: string }[]>();
    const install = await call('POST', `/admin/devices/${device?.id}/installs`, {
      body: { gameId: game.id, game: true, addonIds: [] },
    });
    expect(install.json()).toMatchObject({ error: { code: 'NOT_ALLOWED' } });
  });

  it('una dirección de instalación deja de servir con el permiso o la consola', async () => {
    const { game, token, limit } = await setup();
    const { livePath } = await firstGame('prueba', token);
    const status = async () =>
      (await call('GET', (livePath ?? '').slice(7), { token: null })).statusCode;
    expect(await status()).toBe(200);
    await limit({ hiddenGames: [game.id] });
    expect(await status()).toBe(404);
    await limit({ hiddenGames: [] });
    expect(await status()).toBe(200);
    const [device] = (await call('GET', '/admin/devices')).json<{ id: string }[]>();
    await call('DELETE', `/admin/devices/${device?.id}`);
    expect(await status()).toBe(403);
  });

  it('con límite de edad solo salen los que se sabe que son aptos', async () => {
    const { game, other, see, limit } = await setup();
    const rate = (id: string, minAge: number | null) =>
      call('PATCH', `/admin/games/${id}`, { body: { minAge } });
    await limit({ maxAge: 12 });
    expect(await see()).toEqual([]);
    await rate(game.id, 12);
    await rate(other.id, 16);
    expect(await see()).toEqual([game.id]);
    await limit({ maxAge: null });
    expect(await see()).toHaveLength(2);
    expect((await limit({ maxAge: 99 })).statusCode).toBe(400);
    // A un administrador no se le aplica.
    await limit({ maxAge: 3, role: 'admin' });
    expect(await see()).toHaveLength(2);
  });

  it('las colecciones salen en Descubrir, en su orden y sin lo que no se puede ver', async () => {
    const { game, other, token, limit } = await setup();
    const create = async (name: string, gameIds: string[]) =>
      (await call('POST', '/admin/collections', { body: { name, gameIds } })).json<{ id: string }>()
        .id;
    const family = await create('Para jugar en familia', [game.id, other.id]);
    const empty = await create('Vacía', []);
    const short = await create('Cortos', [game.id]);
    const rows = async () =>
      parseDiscover((await call('GET', '/discover', { token })).json())
        .rows.filter(({ id }) => id.startsWith('collection:'))
        .map(({ title, items }) => [title, items.length]);
    expect(await rows()).toEqual([
      ['Para jugar en familia', 2],
      ['Cortos', 1],
    ]);
    await call('PUT', '/admin/collections', { body: { ids: [short, empty, family] } });
    await call('PATCH', `/admin/collections/${family}`, { body: { name: 'Familia' } });
    await limit({ hiddenGames: [game.id] });
    expect(await rows()).toEqual([['Familia', 1]]);
    expect((await call('DELETE', `/admin/collections/${family}`)).statusCode).toBe(204);
    expect((await call('DELETE', `/admin/collections/${family}`)).statusCode).toBe(404);
    expect(await rows()).toEqual([]);
  });
});

describe('Descubrir', () => {
  const setup = async () => {
    await scanLibrary();
    const token = await connectConsole();
    const { items } = parseGamePage((await call('GET', '/games')).json());
    const [first, second] = items;
    if (!first || !second) throw new Error('Faltan juegos');
    const change = (id: string, body: object) => call('PATCH', `/admin/games/${id}`, { body });
    const row = async (id: string) =>
      parseDiscover((await call('GET', '/discover', { token })).json())
        .rows.find((item) => item.id.startsWith(id))
        ?.items.map((game) => game.id) ?? null;
    return { first, second, token, change, row };
  };

  it('las colecciones automáticas siguen a sus reglas', async () => {
    const { first, second, change, row } = await setup();
    await change(first.id, { genres: ['Rol'], score: 85, platform: 'ps5', year: 2022 });
    await change(second.id, { genres: ['Rol'], score: 60, platform: 'ps5', year: 2024 });
    const create = (rules: object, extra = {}) =>
      call('POST', '/admin/collections', { body: { name: 'Lo mejor', rules, ...extra } });
    const made = await create({ platform: 'ps5', genres: ['Rol', 'Otro'], minScore: 80 });
    expect(made.statusCode).toBe(201);
    const { id, gameIds } = made.json<{ id: string; gameIds: string[] }>();
    expect(gameIds).toEqual([first.id]);
    expect(await row('collection:')).toEqual([first.id]);
    await change(second.id, { score: 90 });
    expect(await row('collection:')).toHaveLength(2);

    const preview = (rules: object) => call('POST', '/admin/collections/preview', { body: rules });
    expect((await preview({ fromYear: 2023 })).json()).toMatchObject({ total: 1 });
    expect((await preview({ toYear: 2023, addedDays: 1 })).json()).toMatchObject({ total: 1 });
    expect((await preview({ maxAge: 12 })).json()).toMatchObject({ total: 0 });
    expect((await preview({ sort: 'recent' })).statusCode).toBe(400);

    const patch = (body: object) => call('PATCH', `/admin/collections/${id}`, { body });
    expect((await create({ minScore: 1 }, { gameIds: [first.id] })).statusCode).toBe(400);
    expect((await patch({ gameIds: [first.id] })).statusCode).toBe(409);
    expect((await patch({ gameIds: [second.id], rules: null })).json()).toMatchObject({
      gameIds: [second.id],
      rules: null,
    });
    expect(await row('collection:')).toEqual([second.id]);
  });

  it('enseña lo que ha llegado desde la última visita', async () => {
    const { first, second, row } = await setup();
    expect(await row('new')).toBeNull();
    const db = new DatabaseSync(join(root, 'vault5.sqlite'));
    const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
    try {
      db.prepare('UPDATE games SET added_at = ? WHERE id = ?').run(ago(48), second.id);
      // Un rato después sigue siendo la misma visita.
      db.prepare('UPDATE devices SET last_seen_at = ?').run(ago(2));
      expect(await row('new')).toBeNull();
      db.prepare('UPDATE devices SET last_seen_at = ?').run(ago(24));
      expect(await row('new')).toEqual([first.id]);
      // Y no desaparece mientras dura la visita.
      expect(await row('new')).toEqual([first.id]);
      db.prepare(
        `INSERT INTO addons (id, game_id, source_id, path, kind, title, added_at)
         SELECT 'dlc', id, source_id, 'dlc.pkg', 'dlc', 'DLC', ? FROM games WHERE id = ?`,
      ).run(new Date(Date.now() + 1000).toISOString(), second.id);
      expect(await row('new')).toEqual([second.id, first.id]);
    } finally {
      db.close();
    }
  });

  it('propone juegos parecidos que la cuenta puede ver', async () => {
    const { first, second, change } = await setup();
    const similar = async () =>
      parseSimilarGames((await call('GET', `/games/${first.id}/similar`)).json()).map(
        ({ id }) => id,
      );
    expect(await similar()).toEqual([]);
    await change(first.id, { genres: ['Rol'] });
    await change(second.id, { genres: ['Rol'] });
    expect(await similar()).toEqual([second.id]);
    expect((await call('GET', '/games/no-existe/similar')).statusCode).toBe(404);
  });
});
