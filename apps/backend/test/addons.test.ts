import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseGamePage } from '@vault5/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { fakePackage } from './fixtures.ts';
import {
  app,
  call,
  connectConsole,
  firstGame,
  root,
  scanLibrary,
  withServer,
  waitFor,
} from './api-server.ts';

withServer();

describe('actualizaciones y DLC', () => {
  const update = fakePackage({ TITLE: 'Juego de prueba', APP_VER: '01.10', CATEGORY: 'gp' });
  const older = fakePackage({ TITLE: 'Juego de prueba', APP_VER: '01.09', CATEGORY: 'gp' });
  const dlc = fakePackage({ TITLE: 'Traje dorado', CATEGORY: 'ac' });
  const scanned = (count: number) =>
    waitFor(() =>
      expect(app.jobs.list().filter((job) => job.state === 'completed')).toHaveLength(count),
    );
  beforeEach(async () => {
    await writeFile(join(root, 'library/a-parche-nuevo.pkg'), update);
    await writeFile(join(root, 'library/z-parche-viejo.pkg'), older);
    await writeFile(join(root, 'library/a-extra.pkg'), dlc);
    await writeFile(join(root, 'library/Suelto DLC CUSA09999.pkg'), Buffer.alloc(500, 1));
  });

  it('los asocia al juego por su ID y los sirve a la consola', async () => {
    const sourceId = await scanLibrary();
    const token = await connectConsole();
    expect(parseGamePage((await call('GET', '/games')).json()).total).toBe(2);
    const game = await firstGame();
    expect(game.addons.map(({ kind, title, version }) => [kind, title, version])).toEqual([
      ['update', 'Juego de prueba', '01.10'],
      ['update', 'Juego de prueba', '01.09'],
      ['dlc', 'Traje dorado', null],
    ]);
    const download = await call('GET', (game.addons[0]?.downloadPath ?? '').slice(7), { token });
    expect(download.rawPayload.equals(update)).toBe(true);

    // Volver a escanear no duplica nada ni deshace lo que se cambie a mano.
    const loose = (await call('GET', '/admin/addons')).json<{ id: string; title: string }[]>();
    expect(loose).toMatchObject([{ title: 'Suelto', gameId: null }]);
    const change = { gameId: game.id, title: 'Mapa extra' };
    await call('PATCH', `/admin/addons/${loose[0]?.id}`, { body: change });
    await call('POST', `/admin/sources/${sourceId}/scan`);
    await scanned(2);
    expect((await firstGame()).addons.map(({ title }) => title)).toContain('Mapa extra');
    expect((await firstGame()).addons).toHaveLength(4);
  });

  it('se verifican como los juegos, y un fichero cambiado hay que volver a verificarlo', async () => {
    const sourceId = await scanLibrary();
    const first = async () => (await firstGame()).addons[0]!;
    const { id } = await first();
    expect(await first()).toMatchObject({ sha256: null, integrity: 'unverified' });
    const verify = async (state: string) => {
      const job = (await call('POST', `/admin/addons/${id}/verify`)).json<{ id: string }>();
      await waitFor(() =>
        expect(app.jobs.list().find((item) => item.id === job.id)?.state).toBe(state),
      );
      return first();
    };
    const sha256 = createHash('sha256').update(update).digest('hex');
    expect(await verify('completed')).toMatchObject({ sha256, integrity: 'verified' });
    await call('PATCH', `/admin/addons/${id}`, { body: { sha256: 'b'.repeat(64) } });
    expect((await first()).integrity).toBe('unverified');
    expect((await verify('failed')).integrity).toBe('mismatch');
    // Un fichero dañado no se manda a ninguna consola.
    await connectConsole();
    const [device] = (await call('GET', '/admin/devices')).json<{ id: string }[]>();
    const wanted = { gameId: (await firstGame()).id, game: false, addonIds: [id] };
    const install = await call('POST', `/admin/devices/${device?.id}/installs`, { body: wanted });
    expect(install.json()).toMatchObject({ error: { code: 'DAMAGED_FILE' } });

    await writeFile(join(root, 'library/a-parche-nuevo.pkg'), Buffer.concat([update, dlc]));
    await call('POST', `/admin/sources/${sourceId}/scan`);
    await waitFor(async () =>
      expect(await first()).toMatchObject({ sha256: null, integrity: 'unverified' }),
    );
  });

  it('se quedan sueltos al borrar el juego y vuelven con él', async () => {
    const sourceId = await scanLibrary();
    await call('DELETE', `/admin/games/${(await firstGame()).id}`);
    expect((await call('GET', '/admin/addons')).json()).toHaveLength(4);
    await call('POST', `/admin/sources/${sourceId}/scan`);
    await scanned(2);
    expect((await firstGame()).addons).toHaveLength(3);
  });

  it('un juego que en realidad era un DLC se convierte a mano', async () => {
    await scanLibrary();
    const [game, other] = [await firstGame(), await firstGame('Otro')];
    const convert = (id: string, gameId: string) =>
      call('POST', `/admin/games/${id}/convert`, { body: { gameId, kind: 'dlc' } });
    expect((await convert(game.id, game.id)).statusCode).toBe(400);
    expect((await convert(other.id, game.id)).statusCode).toBe(200);
    expect(parseGamePage((await call('GET', '/games')).json()).total).toBe(1);
    expect((await firstGame()).addons.map(({ title }) => title)).toContain('Otro');
  });

  it('se añaden por su ruta desde la ficha, no como juegos', async () => {
    const source = await call('POST', '/admin/sources', {
      body: { name: 'Disco', kind: 'local', config: {} },
    });
    const { id: sourceId } = source.json<{ id: string }>();
    const add = (url: string, path: string) =>
      call('POST', url, { body: { sourceId, path, kind: null } });
    const plain = (path: string) => call('POST', '/admin/games', { body: { sourceId, path } });
    expect((await plain('a-extra.pkg')).json()).toMatchObject({ error: { code: 'NOT_A_GAME' } });
    const { id } = (await plain('uno.pkg')).json<{ id: string }>();
    const added = await add(`/admin/games/${id}/addons`, 'a-extra.pkg');
    expect(added.json()).toMatchObject({ kind: 'dlc', gameId: id });
    expect((await add(`/admin/games/${id}/addons`, 'uno.pkg')).statusCode).toBe(409);
  });
});
