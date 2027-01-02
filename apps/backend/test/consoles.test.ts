import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { parseInstallRequests } from '@vault5/contracts';
import { describe, expect, it } from 'vitest';
import {
  admin,
  call,
  connectConsole,
  firstGame,
  root,
  scanLibrary,
  withServer,
  waitFor,
} from './api-server.ts';

withServer();

describe('instalar desde el panel', () => {
  it('la consola conectada recoge lo que se le manda y cuenta cómo va', async () => {
    await scanLibrary();
    const token = await connectConsole();
    const game = await firstGame();
    const sync = async (received: string[] = [], jobs: object[] = []) =>
      parseInstallRequests(
        (await call('POST', '/console/sync', { token, body: { received, jobs } })).json(),
      );
    const devices = async () => (await call('GET', '/admin/devices')).json<{ id: string }[]>();
    const id = (await devices())[0]?.id;
    const install = (body: object) => call('POST', `/admin/devices/${id}/installs`, { body });
    const wanted = { gameId: game.id, game: true, addonIds: ['no-existe'] };

    expect((await install(wanted)).json()).toMatchObject({ error: { code: 'CONSOLE_OFFLINE' } });
    expect(await sync()).toEqual([]);
    expect((await install({ ...wanted, game: false })).statusCode).toBe(400);
    expect((await install(wanted)).statusCode).toBe(202);
    const [request] = await sync();
    expect(request).toMatchObject({ gameId: game.id, game: true, addonIds: [] });
    // Sin confirmar se repite, por si la respuesta se perdió.
    expect(await sync()).toHaveLength(1);
    const job = { id: 'x', gameId: game.id, title: 'Juego', state: 'installing' };
    expect(await sync([request?.id ?? ''], [{ ...job, fraction: 0.5, message: 'Va' }])).toEqual([]);
    expect(await devices()).toMatchObject([
      { connected: true, pending: 0, jobs: [{ fraction: 0.5, message: 'Va' }] },
    ]);
    // El navegador no puede hacerse pasar por una consola.
    const fake = await call('POST', '/console/sync', { body: { received: [], jobs: [] } });
    expect(fake.statusCode).toBe(403);
  });

  it('la consola cuenta qué tiene y deja su diagnóstico en el panel', async () => {
    await scanLibrary();
    const token = await connectConsole();
    const { id: gameId, titleId } = await firstGame();
    const sync = (info?: object) =>
      call('POST', '/console/sync', { token, body: { jobs: [], received: [], info } });
    const device = async () =>
      (await call('GET', '/admin/devices')).json<Record<string, unknown>[]>()[0];
    expect(await device()).toMatchObject({ info: null, report: null });

    const title = { title: 'X', version: '1.0', sizeBytes: 5, format: 'pkg', update: true };
    const info = {
      storeVersion: '0.13.0',
      firmware: '14.23',
      disks: [{ root: '/data', total: 100, free: 40 }],
      titles: [
        { ...title, titleId },
        { ...title, titleId: 'PPSA99999' },
      ],
    };
    expect((await sync(info)).statusCode).toBe(200);
    expect(await device()).toMatchObject({
      info: {
        ...info,
        titles: [
          { titleId, gameId },
          { titleId: 'PPSA99999', gameId: null },
        ],
      },
    });
    // Sin nada nuevo se conserva lo anterior.
    await sync();
    expect(await device()).toMatchObject({ info: { firmware: '14.23' } });
    expect((await sync({ ...info, firmware: 'x'.repeat(200) })).statusCode).toBe(400);

    const checks = [{ label: 'Servidor', state: 'ok', detail: 'Responde.' }];
    const report = (body: object, as = token) =>
      call('POST', '/console/report', { token: as, body });
    expect((await report({ checks })).statusCode).toBe(204);
    expect(await device()).toMatchObject({ report: { checks } });
    expect((await report({ checks: [{ ...checks[0], state: 'regular' }] })).statusCode).toBe(400);
    expect((await report({ checks }, admin)).statusCode).toBe(403);
  });

  it('los favoritos son de la cuenta y los comparten sus consolas', async () => {
    await scanLibrary();
    const [one, two] = [(await firstGame()).id, (await firstGame('Otro')).id];
    const [first, second] = [await connectConsole(), await connectConsole()];
    const change = async (token: string, add: string[], remove: string[] = []) =>
      (await call('POST', '/favorites', { token, body: { add, remove } })).json<{ ids: string[] }>()
        .ids;
    expect(await change(first, [one])).toEqual([one]);
    expect(await change(second, [two, 'no-existe'])).toEqual([two, one]);
    expect(await change(first, [], [one])).toEqual([two]);
    // Repetir una petición cuya respuesta se perdió no cambia nada.
    expect(await change(second, [two], [one])).toEqual([two]);
    await call('DELETE', `/admin/games/${two}`);
    expect(await change(first, [])).toEqual([]);
  });

  it('no manda a la consola lo que ya no está en su origen', async () => {
    const sourceId = await scanLibrary();
    const { id: gameId } = await firstGame();
    const token = await connectConsole();
    await call('POST', '/console/sync', { token, body: { received: [], jobs: [] } });
    await rm(join(root, 'library/uno.pkg'));
    await call('POST', `/admin/sources/${sourceId}/scan`);
    await waitFor(async () =>
      expect((await call('GET', '/admin/missing')).json()).toEqual(['Juego de prueba']),
    );
    const [device] = (await call('GET', '/admin/devices')).json<{ id: string }[]>();
    const install = await call('POST', `/admin/devices/${device?.id}/installs`, {
      body: { gameId, game: true, addonIds: [] },
    });
    expect(install.statusCode).toBe(409);
    expect(install.json()).toMatchObject({ error: { code: 'MISSING_FILE' } });
  });
});
