import { describe, expect, it } from 'vitest';
import { app, call, connectConsole, firstGame, scanLibrary, withServer } from './api-server.ts';

withServer();

const edit = (body: object) => call('PATCH', '/admin/games', { body });
const both = async () => [(await firstGame()).id, (await firstGame('Otro')).id];

describe('edición en lote', () => {
  it('cambia el género y la edad de varios, y deja lo demás como estaba', async () => {
    await scanLibrary();
    const ids = await both();
    await call('PATCH', `/admin/games/${ids[0]}`, {
      body: { genres: ['Rol', 'Acción'], notes: 'Mías', minAge: 7 },
    });
    const changes = { addGenres: ['rol', 'Cooperativo'], removeGenres: ['Acción'], minAge: 12 };
    expect((await edit({ ids: [...ids, 'no-existe'], ...changes })).json()).toEqual({ changed: 2 });
    expect(app.store.games.get(ids[0] ?? '')).toMatchObject({
      ...{ genres: ['Rol', 'Cooperativo'], minAge: 12, notes: 'Mías' },
    });
    expect(app.store.games.get(ids[1] ?? '')).toMatchObject({
      ...{ genres: ['Rol', 'Cooperativo'], minAge: 12 },
    });
    await edit({ ids, minAge: null });
    expect(app.store.games.get(ids[0] ?? '')).toMatchObject({
      ...{ genres: ['Rol', 'Cooperativo'], minAge: null },
    });
  });

  it('añade y quita de las colecciones y de lo que ve cada cuenta sin tocar los demás', async () => {
    await scanLibrary();
    const [one = '', two = ''] = await both();
    const created = async (url: string, body: object) =>
      (await call('POST', url, { body })).json<{ id: string }>().id;
    const first = await created('/admin/collections', { name: 'Una', gameIds: [one] });
    const second = await created('/admin/collections', { name: 'Dos', gameIds: [one, two] });
    const account = { username: 'ana', password: 'clave-de-ana', role: 'user' };
    const user = await created('/admin/users', { ...account, hiddenGames: [one] });
    const token = await connectConsole('ana', account.password);
    const seen = async () =>
      (await call('GET', '/games', { token }))
        .json<{ items: { id: string }[] }>()
        .items.map(({ id }) => id);

    await edit({ ids: [two], addTo: [first], removeFrom: [second], hideFrom: [user] });
    const games = () => app.store.collections.list().map(({ gameIds }) => gameIds.sort());
    expect(games()).toEqual([[one, two].sort(), [one]]);
    expect(await seen()).toEqual([]);
    await edit({ ids: [one, two], showTo: [user] });
    expect(await seen()).toHaveLength(2);
  });

  it('si algo no se puede, no cambia nada', async () => {
    await scanLibrary();
    const ids = await both();
    const rules = { platform: 'ps4' };
    const automatic = (
      await call('POST', '/admin/collections', { body: { name: 'PS4', rules } })
    ).json<{ id: string }>();
    const refused = await edit({ ids, minAge: 18, addTo: [automatic.id] });
    expect(refused.json()).toMatchObject({ error: { code: 'AUTOMATIC_COLLECTION' } });
    expect((await edit({ ids, minAge: 18, hideFrom: ['nadie'] })).statusCode).toBe(404);

    const genres = Array.from({ length: 10 }, (_, index) => `Género ${index}`);
    await call('PATCH', `/admin/games/${ids[1]}`, { body: { genres } });
    const full = await edit({ ids, minAge: 18, addGenres: ['Otro más'] });
    expect(full.json()).toMatchObject({ error: { code: 'TOO_MANY_GENRES' } });
    for (const id of ids) expect(app.store.games.get(id)?.minAge).not.toBe(18);
    // Quitar uno en la misma edición deja sitio.
    const swap = { addGenres: ['Otro más'], removeGenres: ['Género 3'] };
    expect((await edit({ ids, ...swap })).statusCode).toBe(200);

    expect((await edit({ ids: [], minAge: 3 })).statusCode).toBe(400);
    expect((await edit({ ids, title: 'Todos iguales' })).statusCode).toBe(400);
    const token = await connectConsole();
    expect((await call('PATCH', '/admin/games', { token, body: { ids } })).statusCode).toBe(403);
  });

  it('da los identificadores de una búsqueda entera', async () => {
    await scanLibrary();
    const ids = async (search: string) =>
      (await call('GET', `/admin/games/ids?${search}`)).json<{ ids: string[] }>().ids;
    expect((await ids('pageSize=1')).sort()).toEqual((await both()).sort());
    expect(await ids('q=otro')).toEqual([(await firstGame('Otro')).id]);
  });
});
