import { describe, expect, it } from 'vitest';
import {
  app,
  call,
  connectConsole,
  firstGame,
  restart,
  scanLibrary,
  signIn,
  withServer,
} from './api-server.ts';

withServer();

interface History {
  items: Record<string, unknown>[];
  total: number;
  devices: { id: string; name: string }[];
  usernames: string[];
}
const history = async (query = '') =>
  (await call('GET', `/admin/activity${query}`)).json<History>();

/** Lo que cuenta la tienda de sus trabajos: [identificador, estado]. */
const sync = (token: string, gameId: string, ...jobs: [id: string, state: string][]) =>
  call('POST', '/console/sync', {
    token,
    body: {
      received: [],
      jobs: jobs.map(([id, state]) => ({
        ...{ id, gameId, state, title: `Paquete ${id}`, fraction: null, message: 'Sin espacio.' },
      })),
    },
  });

describe('historial', () => {
  it('cuenta quién instaló qué, dónde y qué falló', async () => {
    await scanLibrary();
    const { id: gameId } = await firstGame();
    const account = { username: 'ana', password: 'clave-de-ana', role: 'user' };
    await call('POST', '/admin/users', { body: account });
    const [mine, hers] = [
      await connectConsole(),
      await connectConsole(account.username, account.password),
    ];
    expect(await history()).toMatchObject({ items: [], total: 0, devices: [], usernames: [] });

    // Lo que ya estaba hecho al conectar no se sabe cuándo fue.
    await sync(mine, gameId, ['a', 'completed'], ['b', 'downloading']);
    await sync(mine, gameId, ['a', 'completed'], ['b', 'completed']);
    await sync(mine, gameId, ['a', 'completed'], ['b', 'completed']);
    await sync(hers, 'otro-juego', ['c', 'installing'], ['d', 'installing']);
    await sync(hers, 'otro-juego', ['c', 'failed'], ['d', 'cancelled']);
    const { items, total, devices, usernames } = await history();
    expect(total).toBe(2);
    expect(items).toMatchObject([
      {
        username: 'ana',
        device: 'Salón',
        title: 'Paquete c',
        gameId: null,
        failure: 'Sin espacio.',
      },
      { username: 'nadie', device: 'Salón', title: 'Paquete b', gameId, failure: null },
    ]);
    expect(devices).toHaveLength(2);
    expect(usernames).toEqual(['ana', 'nadie']);

    const titles = async (query: string) => (await history(query)).items.map(({ title }) => title);
    expect(await titles('?result=failed')).toEqual(['Paquete c']);
    expect(await titles('?user=nadie')).toEqual(['Paquete b']);
    expect(await titles(`?device=${String(items[0]?.deviceId)}`)).toEqual(['Paquete c']);
    expect(await titles('?pageSize=1&page=2')).toEqual(['Paquete b']);
    expect((await call('GET', '/admin/activity', { token: mine })).statusCode).toBe(403);
  });

  it('se conserva al reiniciar y aunque se borren el juego y la cuenta, hasta que se vacía', async () => {
    await scanLibrary();
    const { id: gameId } = await firstGame();
    const account = { username: 'ana', password: 'clave-de-ana', role: 'user' };
    const user = (await call('POST', '/admin/users', { body: account })).json<{ id: string }>();
    const token = await connectConsole(account.username, account.password);
    await sync(token, gameId, ['a', 'installing']);
    await sync(token, gameId, ['a', 'completed']);
    await call('DELETE', `/admin/games/${gameId}`);
    await call('DELETE', `/admin/users/${user.id}`);
    await app.server.close();
    restart();
    await signIn();
    expect((await history()).items).toMatchObject([
      { username: 'ana', device: 'Salón', title: 'Paquete a', gameId: null },
    ]);
    expect((await call('DELETE', '/admin/activity')).statusCode).toBe(204);
    expect((await history()).total).toBe(0);
  });

  it('olvida lo más antiguo', () => {
    const entry = { username: null, deviceId: 'd', device: 'PS5', gameId: null, failure: null };
    app.store.transaction(() => {
      for (let index = 1; index <= 5003; index += 1) {
        app.store.activity.add({ ...entry, title: String(index) });
      }
    });
    const all = { failed: false, deviceId: null, username: null };
    const { total, items } = app.store.activity.list({ ...all, page: 5000, pageSize: 1 });
    expect(total).toBe(5000);
    expect(items).toMatchObject([{ title: '4' }]);
  });
});
