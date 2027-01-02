import { createSocket } from 'node:dgram';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DISCOVERY_MESSAGE,
  parseDiscoveryReply,
  parseGameDetail,
  parseGamePage,
} from '@vault5/contracts';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { hashPassword, hashToken, verifyPassword } from '../src/crypto.ts';
import { startDiscovery } from '../src/discovery.ts';
import { MIGRATIONS } from '../src/store.ts';
import { fakePackage } from './fixtures.ts';
import { app, call, env, pkg, restart, root, signIn, withServer, waitFor } from './api-server.ts';

withServer();

describe('configuración', () => {
  it('no arranca con secretos ausentes, cortos o de ejemplo', () => {
    expect(() => loadConfig({})).toThrow('VAULT5_SECRET_KEY');
    expect(() => loadConfig({ ...env, VAULT5_SECRET_KEY: 'corta' })).toThrow('32');
    expect(() => loadConfig({ ...env, VAULT5_ADMIN_PASSWORD: 'corta' })).toThrow('8 caracteres');
    const example = 'cambia-esto-por-tu-contraseña';
    expect(() => loadConfig({ ...env, VAULT5_ADMIN_PASSWORD: example })).toThrow('ejemplo');
  });

  it('exige una contraseña solo si no hay ningún administrador', async () => {
    await app.server.close();
    restart({ VAULT5_ADMIN_PASSWORD: '' });
    expect((await call('GET', '/admin/users')).statusCode).toBe(200);
    await app.server.close();
    await rm(join(root, 'vault5.sqlite'));
    expect(() => restart({ VAULT5_ADMIN_PASSWORD: '' })).toThrow('VAULT5_ADMIN_PASSWORD');
    restart();
  });
});

describe('al venir de la 0.4', () => {
  it('conserva las consolas y separa las actualizaciones que se tomaron por juegos', async () => {
    await app.server.close();
    await rm(join(root, 'vault5.sqlite'));
    const patch = fakePackage({ TITLE: 'Juego de prueba', APP_VER: '01.10', CATEGORY: 'gp' });
    await writeFile(join(root, 'library/parche.pkg'), patch);
    const old = new DatabaseSync(join(root, 'vault5.sqlite'));
    for (const sql of MIGRATIONS.slice(0, 2)) old.exec(sql);
    old.exec(`PRAGMA user_version = 2;
      INSERT INTO sources VALUES ('s', 'Disco', 'local', '{"path":""}', NULL, '2026-01-01');
      INSERT INTO devices VALUES ('d', 'PS5', '${hashToken('v5_antiguo')}', '2026-01-01', NULL);
      INSERT INTO games (id, source_id, path, title, platform, size_bytes, notes, added_at, title_id)
        VALUES ('g', 's', 'uno.pkg', 'Mi título', 'ps4', ${pkg.length}, 'Mis notas', '2026-01-01', 'CUSA00001'),
               ('p', 's', 'parche.pkg', 'Parche', 'ps4', ${patch.length}, '', '2026-01-01', 'CUSA00001');`);
    old.close();

    restart();
    await signIn();
    expect((await call('GET', '/games', { token: 'v5_antiguo' })).statusCode).toBe(200);
    expect((await call('GET', '/admin/devices')).json()).toMatchObject([{ username: 'nadie' }]);
    await call('POST', '/admin/sources/s/scan');
    await waitFor(() => expect(app.jobs.list()[0]?.state).toBe('completed'));
    const { items } = parseGamePage((await call('GET', '/games')).json());
    expect(items.map(({ title }) => title)).toEqual(['Mi título', 'Otro']);
    const game = parseGameDetail((await call('GET', '/games/g')).json());
    expect(game).toMatchObject({ notes: 'Mis notas', addons: [{ version: '01.10' }] });
  });
});

describe('búsqueda en la red local', () => {
  it('responde solo a la pregunta exacta', async () => {
    const reply = { name: 'Salón', version: '1.0.0', port: 8787 };
    const server = await startDiscovery({ host: '127.0.0.1', port: 0, reply }, () => undefined);
    const client = createSocket('udp4');
    const answers: string[] = [];
    client.on('message', (message) => answers.push(message.toString()));
    const { port } = server?.address() ?? { port: 0 };
    client.send('otra cosa', port, '127.0.0.1');
    client.send(DISCOVERY_MESSAGE, port, '127.0.0.1');
    await waitFor(() => expect(answers).toHaveLength(1));
    expect(parseDiscoveryReply(answers[0] ?? '')).toEqual(reply);
    expect(parseDiscoveryReply('{"name":"otro","version":"1","port":80}')).toBeNull();
    client.close();
    server?.close();
  });
});

describe('contraseñas', () => {
  it('se guardan con sal y con el coste recomendado', async () => {
    const [first, second] = [hashPassword('contraseña'), hashPassword('contraseña', 16)];
    expect(first).toMatch(/^scrypt\$32768\$/);
    expect(first.slice(-20)).not.toBe(second.slice(-20));
    expect(await verifyPassword('contraseña', first)).toBe(true);
    expect(await verifyPassword('contraseña', second)).toBe(true);
    expect(await verifyPassword('Contraseña', first)).toBe(false);
    expect(await verifyPassword('contraseña', null)).toBe(false);
  });
});
