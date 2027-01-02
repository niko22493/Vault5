import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseGamePage } from '@vault5/contracts';
import { describe, expect, it, vi } from 'vitest';
import { JobQueue } from '../src/jobs.ts';
import { LocalProvider } from '../src/providers/local.ts';
import { SourceError } from '../src/providers/types.ts';
import { fakePackage, PNG } from './fixtures.ts';
import {
  admin,
  app,
  call,
  firstGame,
  pkg,
  pkgHash,
  root,
  scanLibrary,
  withServer,
  waitFor,
} from './api-server.ts';

withServer();

describe('catálogo', () => {
  it('escanea carpetas y extrae los metadatos', async () => {
    await scanLibrary();
    const page = parseGamePage((await call('GET', '/games')).json());
    expect(page.items.map(({ title, version }) => [title, version])).toEqual([
      ['Juego de prueba', '01.00'],
      ['Otro', '2.00'],
    ]);
    expect((await firstGame()).coverPath).not.toBeNull();
  });

  it('volver a escanear no duplica ni pisa lo editado', async () => {
    const sourceId = await scanLibrary();
    const game = await firstGame();
    await call('PATCH', `/admin/games/${game.id}`, { body: { title: 'Mi prueba', notes: 'Hola' } });
    await writeFile(join(root, 'library/uno.pkg'), Buffer.concat([pkg, Buffer.alloc(10)]));
    await call('POST', `/admin/sources/${sourceId}/scan`);
    await waitFor(() =>
      expect(app.jobs.list().map((job) => job.state)).toEqual(['completed', 'completed']),
    );
    expect(parseGamePage((await call('GET', '/games')).json()).total).toBe(2);
    expect(await firstGame()).toMatchObject({
      title: 'Mi prueba',
      notes: 'Hola',
      sizeBytes: pkg.length + 10,
    });
  });

  const rescan = async (sourceId: string, state = 'completed') => {
    const { id } = (await call('POST', `/admin/sources/${sourceId}/scan`)).json<{ id: string }>();
    const job = () => app.jobs.list().find((item) => item.id === id);
    await waitFor(() => expect(job()?.state).toBe(state));
    return job()?.message;
  };
  const total = async (path = '/games') => parseGamePage((await call('GET', path)).json()).total;

  it('aparta lo que ya no está en el origen y lo recupera si vuelve', async () => {
    const sourceId = await scanLibrary();
    const game = await firstGame();
    await call('PATCH', `/admin/games/${game.id}`, { body: { title: 'Mi prueba' } });
    await rm(join(root, 'library/uno.pkg'));
    expect(await rescan(sourceId)).toBe('1 paquetes en el catálogo; 1 ya no están en el origen');
    expect(await total()).toBe(1);
    expect(await total('/admin/games')).toBe(2);
    expect((await call('GET', '/admin/missing')).json()).toEqual(['Mi prueba']);

    // En otra carpeta y con otro nombre sigue siendo el mismo juego.
    await writeFile(join(root, 'library/sub/movido.pkg'), pkg);
    expect(await rescan(sourceId)).toBe('2 paquetes en el catálogo');
    expect(await firstGame()).toMatchObject({ id: game.id, title: 'Mi prueba' });

    await rm(join(root, 'library/sub/movido.pkg'));
    await rescan(sourceId);
    expect((await call('DELETE', '/admin/missing')).statusCode).toBe(204);
    expect(await total('/admin/games')).toBe(1);
  });

  it('una carpeta que no se puede abrir no impide ver las demás', async () => {
    const sourceId = await scanLibrary();
    const list = LocalProvider.prototype.list;
    const broken = (code: 'AUTH' | 'UNREACHABLE') =>
      vi.spyOn(LocalProvider.prototype, 'list').mockImplementation(function (
        this: LocalProvider,
        path,
      ) {
        if (path === 'sub') return Promise.reject(new SourceError(code, 'Sin permiso'));
        return list.call(this, path);
      });
    try {
      broken('AUTH');
      await writeFile(join(root, 'library/nuevo.pkg'), Buffer.alloc(600, 1));
      // Lo que había dentro no se da por perdido, aunque al preguntar por ello tampoco se encuentre.
      await rm(join(root, 'library/sub/Otro CUSA00002 v2.00.pkg'));
      expect(await rescan(sourceId)).toBe(
        '2 paquetes en el catálogo; 1 nuevos; 1 carpetas no se pudieron abrir',
      );
      expect(await total()).toBe(3);
      // Sin conexión no se sabe nada: falla entero.
      broken('UNREACHABLE');
      await rescan(sourceId, 'failed');
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('un fichero que reaparece se puede volver a añadir a mano', async () => {
    await writeFile(
      join(root, 'library/a-extra.pkg'),
      fakePackage({ TITLE: 'Traje dorado', CATEGORY: 'ac' }),
    );
    const sourceId = await scanLibrary();
    const game = await firstGame();
    const extra = await readFile(join(root, 'library/a-extra.pkg'));
    const add = (url: string, path: string) => call('POST', url, { body: { sourceId, path } });
    for (const name of ['uno.pkg', 'a-extra.pkg']) await rm(join(root, 'library', name));
    await rescan(sourceId);
    expect((await call('GET', '/admin/missing')).json()).toHaveLength(2);

    const addons = `/admin/games/${game.id}/addons`;
    expect((await add(addons, 'a-extra.pkg')).statusCode).toBe(404);
    await writeFile(join(root, 'library/uno.pkg'), pkg);
    await writeFile(join(root, 'library/a-extra.pkg'), extra);
    expect((await add('/admin/games', 'uno.pkg')).statusCode).toBe(201);
    expect((await add(addons, 'a-extra.pkg')).statusCode).toBe(201);
    expect((await call('GET', '/admin/missing')).json()).toEqual([]);
    expect(await firstGame()).toMatchObject({ id: game.id, addons: [{ title: 'Traje dorado' }] });
  });

  it('un trabajo en espera se cancela sin aguardar su turno', async () => {
    const jobs = new JobQueue();
    let finish = (_message: string) => {};
    jobs.add('scan', 'uno', () => new Promise((resolve) => (finish = resolve)));
    const work = vi.fn(async () => 'hecho');
    const { id } = jobs.add('scan', 'dos', work);
    await waitFor(() => expect(jobs.list()[1]?.state).toBe('running'));
    expect(jobs.cancel(id)).toBe(true);
    expect(jobs.list()[0]).toMatchObject({
      state: 'cancelled',
      finishedAt: expect.any(String) as string,
    });
    expect(jobs.cancel(id)).toBe(false);
    finish('hecho');
    await jobs.close();
    expect(jobs.list().map(({ state }) => state)).toEqual(['cancelled', 'completed']);
    expect(work).not.toHaveBeenCalled();
  });

  it('un disco desmontado no vacía el catálogo', async () => {
    const sourceId = await scanLibrary();
    await rm(join(root, 'library'), { recursive: true });
    await mkdir(join(root, 'library'));
    expect(await rescan(sourceId, 'failed')).toContain('Comprueba que el disco está conectado');
    expect(await total()).toBe(2);
  });

  it('escanea solo cuando toca, y nunca si se desactiva', async () => {
    const sourceId = await scanLibrary();
    const later = new Date(Date.now() + 7 * 60 * 60_000);
    const jobs = () => app.jobs.list().map(({ id }) => id);
    const [first] = jobs();
    app.schedule.check(new Date());
    expect(jobs()).toEqual([first]);
    expect((await call('GET', '/admin/settings')).json()).toEqual({
      scanMinutes: 360,
      backupDays: 7,
      saveMedia: false,
      language: null,
    });
    await call('PATCH', '/admin/settings', { body: { scanMinutes: 0 } });
    app.schedule.check(later);
    expect(jobs()).toEqual([first]);
    const wrong = await call('PATCH', '/admin/settings', { body: { scanMinutes: 1 } });
    expect(wrong.statusCode).toBe(400);
    await call('PATCH', '/admin/settings', { body: { scanMinutes: 60 } });
    app.schedule.check(later);
    app.schedule.check(later);
    // El automático sustituye al anterior en la lista, y no se repite si aún no ha terminado.
    expect(jobs()).toHaveLength(1);
    expect(jobs()).not.toEqual([first]);
    const [source] = (await call('GET', '/admin/sources')).json<{ scannedAt: string }[]>();
    expect(source).toMatchObject({ id: sourceId, scannedAt: expect.any(String) as string });
  });

  it('dice a la consola qué hay de lo que tiene instalado y su versión más nueva', async () => {
    const patch = fakePackage({ TITLE: 'x', APP_VER: '01.10', CATEGORY: 'gp' });
    await writeFile(join(root, 'library/parche.pkg'), patch);
    await scanLibrary();
    const installed = parseGamePage((await call('GET', '/games?titleIds=CUSA00001,X')).json());
    expect(installed.items).toMatchObject([{ version: '01.00', newestVersion: '01.10' }]);
    expect(await total('/games?titleIds=')).toBe(0);
  });

  it('pagina, filtra y trata los comodines como texto', async () => {
    await scanLibrary();
    const query = async (params: string) =>
      parseGamePage((await call('GET', `/games?${params}`)).json());
    expect(await query('pageSize=1&page=2')).toMatchObject({ total: 2, totalPages: 2, page: 2 });
    expect((await query('q=cusa00002')).items[0]?.title).toBe('Otro');
    expect((await query('q=%25')).total).toBe(0);
    // Con el mando se escribe sin acentos.
    await call('PATCH', `/admin/games/${(await firstGame()).id}`, {
      body: { title: 'Ñandú Ágil' },
    });
    expect((await query('q=nandu%20agil')).total).toBe(1);
    expect((await query('q=ÑANDÚ')).total).toBe(1);
    expect((await query('platform=ps5')).total).toBe(0);
    expect((await call('GET', '/games?pageSize=5000')).statusCode).toBe(400);
  });

  it('verifica la integridad con y sin hash de referencia', async () => {
    await scanLibrary();
    const { id } = await firstGame();
    const verify = async () => {
      await call('POST', `/admin/games/${id}/verify`);
      await waitFor(() => expect(app.jobs.list()[0]?.finishedAt).not.toBeNull());
      return firstGame();
    };
    expect(await verify()).toMatchObject({ sha256: pkgHash, integrity: 'verified' });
    await call('PATCH', `/admin/games/${id}`, { body: { sha256: 'a'.repeat(64) } });
    expect((await firstGame()).integrity).toBe('unverified');
    expect(await verify()).toMatchObject({ sha256: 'a'.repeat(64), integrity: 'mismatch' });
  });

  it('sirve carátulas solo con una firma válida', async () => {
    await scanLibrary();
    const { coverPath } = await firstGame();
    const get = (url: string) => app.server.inject({ url });
    const cover = await get(coverPath ?? '');
    expect(cover.headers['content-type']).toBe('image/png');
    expect(cover.rawPayload.equals(PNG)).toBe(true);
    expect((await get(`${coverPath}x`)).statusCode).toBe(403);
    expect((await get((coverPath ?? '').replace(/exp=\d+/, 'exp=9999999999999'))).statusCode).toBe(
      403,
    );
  });

  it('rechaza carátulas que no son imágenes', async () => {
    await scanLibrary();
    const { id } = await firstGame();
    const put = (payload: Buffer) =>
      app.server.inject({
        method: 'PUT',
        url: `/api/v1/admin/games/${id}/cover`,
        headers: { authorization: `Bearer ${admin}`, 'content-type': 'image/png' },
        payload,
      });
    expect((await put(PNG)).statusCode).toBe(200);
    expect((await put(Buffer.from('<svg xmlns="x"></svg>'))).statusCode).toBe(415);
  });
});
