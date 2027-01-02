import { readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseGamePage } from '@vault5/contracts';
import { describe, expect, it } from 'vitest';
import {
  admin,
  app,
  call,
  connectConsole,
  firstGame,
  restart,
  root,
  scanLibrary,
  withServer,
} from './api-server.ts';

withServer();

describe('copias de seguridad', () => {
  interface Copy {
    name: string;
    kind: string;
  }
  const list = async () => (await call('GET', '/admin/backups')).json<Copy[]>();
  const create = async () => (await call('POST', '/admin/backups')).json<Copy>().name;
  const upload = (payload: Buffer) =>
    app.server.inject({
      method: 'POST',
      url: '/api/v1/admin/backups/upload',
      headers: { authorization: `Bearer ${admin}`, 'content-type': 'application/octet-stream' },
      payload,
    });
  const total = async () => parseGamePage((await call('GET', '/games')).json()).total;

  it('restaura el catálogo y guarda antes lo que había', async () => {
    await scanLibrary();
    const copy = await create();
    const game = await firstGame();
    await call('DELETE', `/admin/games/${game.id}`);
    const token = await connectConsole();
    await call('POST', '/console/sync', { token, body: { received: [], jobs: [] } });
    expect(await total()).toBe(1);
    expect((await call('POST', `/admin/backups/${copy}/restore`)).statusCode).toBe(204);

    expect(await total()).toBe(2);
    expect((await firstGame()).coverPath).not.toBeNull();
    // Esa consola se conectó después de hacer la copia.
    expect((await call('GET', '/games', { token })).statusCode).toBe(401);
    const [previous] = await list();
    expect(previous?.kind).toBe('previa');
    await call('POST', `/admin/backups/${previous?.name}/restore`);
    expect(await total()).toBe(1);
    // Sigue siendo la misma base de datos al volver a arrancar.
    await app.server.close();
    restart();
    expect(await total()).toBe(1);
  });

  it('se descarga y se vuelve a subir', async () => {
    await scanLibrary();
    const name = await create();
    const file = (await call('GET', `/admin/backups/${name}`)).rawPayload;
    expect(file.subarray(0, 15).toString()).toBe('SQLite format 3');
    expect((await call('DELETE', `/admin/backups/${name}`)).statusCode).toBe(204);
    expect(await list()).toEqual([]);
    const uploaded = (await upload(file)).json<Copy>();
    expect(uploaded.kind).toBe('subida');
    expect((await call('POST', `/admin/backups/${uploaded.name}/restore`)).statusCode).toBe(204);
    expect(await total()).toBe(2);
  });

  it('rechaza lo que no es una copia y no deja restos', async () => {
    const other = join(root, 'otra.sqlite');
    const make = async (sql: string) => {
      const db = new DatabaseSync(other);
      db.exec(sql);
      db.close();
      const data = await readFile(other);
      await rm(other);
      return data;
    };
    const tables = 'CREATE TABLE games (id); CREATE TABLE sources (id); PRAGMA user_version = ';
    const good = (await call('GET', `/admin/backups/${await create()}`)).rawPayload;
    const broken = Buffer.from(good);
    broken.fill(0xff, 5000, 40_000);
    for (const data of [
      Buffer.from('hola, esto no es una base de datos'),
      Buffer.from('corto'),
      await make('CREATE TABLE otra (id); PRAGMA user_version = 3;'),
      await make(`${tables} 999;`),
      await make(`CREATE VIEW v AS SELECT 1; ${tables} 1;`),
      broken,
    ]) {
      expect((await upload(data)).json()).toMatchObject({ error: { code: 'INVALID_BACKUP' } });
    }
    expect(await readdir(join(root, 'backups'))).toHaveLength(1);
    for (const name of ['..%2Fvault5.sqlite', 'vault5.sqlite']) {
      expect((await call('GET', `/admin/backups/${name}`)).statusCode).toBe(404);
    }
  });

  it('una copia que no se puede usar deja todo como estaba', async () => {
    await scanLibrary();
    const copy = await create();
    const db = new DatabaseSync(join(root, 'backups', copy));
    db.exec('DROP TABLE users');
    db.close();
    expect((await call('POST', `/admin/backups/${copy}/restore`)).statusCode).toBe(500);
    expect(await total()).toBe(2);
  });

  it('se hace sola cuando toca y conserva las últimas', async () => {
    const day = 24 * 60 * 60_000;
    const kinds = async () => (await list()).map(({ kind }) => kind);
    await app.backups.check(new Date());
    await app.backups.check(new Date());
    expect(await kinds()).toEqual(['auto']);
    for (let count = 0; count < 8; count += 1) {
      await app.backups.check(new Date(Date.now() + 8 * day));
    }
    await create();
    expect((await kinds()).filter((kind) => kind === 'auto')).toHaveLength(7);
    await call('PATCH', '/admin/settings', { body: { backupDays: 0 } });
    const [newest] = await list();
    await app.backups.check(new Date(Date.now() + 90 * day));
    expect((await list())[0]).toEqual(newest);
  });
});
