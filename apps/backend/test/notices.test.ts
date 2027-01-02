import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type App } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { noticeRequest } from '../src/notifier.ts';
import { findDuplicates } from '../src/stats.ts';
import type { StoredFile } from '../src/store.ts';
import { fakePackage } from './fixtures.ts';

/** Con el equipo cargado, el segundo que espera vitest no basta. */
const waitFor = <T>(check: () => T | Promise<T>) => vi.waitFor(check, { timeout: 10_000 });

const PASSWORD = 'contraseña de prueba';
let root: string;
let app: App;
let admin: string;
let service: Server;
let received: Record<string, unknown>[];
let status: number;

const start = () =>
  createApp({
    config: loadConfig({
      VAULT5_ADMIN_PASSWORD: PASSWORD,
      VAULT5_SECRET_KEY: 'clave-de-prueba-0123456789abcdefghij',
      VAULT5_LIBRARY_DIR: join(root, 'library'),
      LOG_LEVEL: 'silent',
    }),
    databaseFile: join(root, 'vault5.sqlite'),
    passwordCost: 16,
    noticeRetries: [1],
  });

const call = async (
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  url: string,
  body?: object,
  options: { token?: string; language?: string } = {},
) => {
  const response = await app.server.inject({
    method,
    url: `/api/v1${url}`,
    headers: {
      authorization: `Bearer ${options.token ?? admin}`,
      ...(options.language ? { 'accept-language': options.language } : {}),
    },
    ...(body ? { payload: body } : {}),
  });
  return { status: response.statusCode, body: response.body ? response.json() : null };
};

async function scan(): Promise<void> {
  const known = (await call('GET', '/admin/sources')).body[0];
  const source =
    known ??
    (await call('POST', '/admin/sources', { name: 'Disco', kind: 'local', config: {} })).body;
  const { body: job } = await call('POST', `/admin/sources/${source.id}/scan`);
  await waitFor(() =>
    expect(app.jobs.list().find(({ id }) => id === job.id)?.state).toBe('completed'),
  );
  await app.notifier.idle;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'vault5-notices-'));
  await mkdir(join(root, 'library'));
  const game = fakePackage({ TITLE: 'Cartógrafos', APP_VER: '01.00', TITLE_ID: 'CUSA00001' });
  await writeFile(join(root, 'library/uno.pkg'), game);
  received = [];
  status = 200;
  service = createServer((request, response) => {
    let text = '';
    request.on('data', (chunk) => (text += chunk));
    request.on('end', () => {
      received.push({ path: request.url, ...(JSON.parse(text) as object) });
      response.writeHead(status).end();
    });
  });
  await new Promise<void>((resolve) => service.listen(0, '127.0.0.1', resolve));
  app = start();
  const session = await call('POST', '/login', { username: 'admin', password: PASSWORD });
  admin = session.body.token as string;
});
afterEach(async () => {
  await app.server.close();
  service.closeAllConnections();
  await new Promise((resolve) => service.close(resolve));
  await rm(root, { recursive: true, force: true });
});

const address = () => `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
const configure = (changes: object) =>
  call('PUT', '/admin/notifications', {
    ...{ url: `${address()}/tema`, format: 'ntfy', events: ['game', 'installed', 'failed'] },
    ...changes,
  });

describe('avisos', () => {
  it('cada servicio recibe lo que espera', () => {
    const notice = { title: 'Hola', message: '@everyone' };
    const url = 'https://ntfy.sh/mi-tema?auth=x';
    expect(noticeRequest({ url, format: 'ntfy' }, 'game', notice)).toEqual({
      url: 'https://ntfy.sh/?auth=x',
      body: { topic: 'mi-tema', ...notice },
    });
    expect(noticeRequest({ url, format: 'json' }, 'game', notice).body).toEqual({
      event: 'game',
      ...notice,
    });
    expect(noticeRequest({ url, format: 'discord' }, 'game', notice).body).toEqual({
      content: '**Hola**\n@everyone',
      allowed_mentions: { parse: [] },
    });
  });

  it('avisa de los juegos nuevos una sola vez, y no enseña la dirección', async () => {
    const { host } = new URL(address());
    expect((await configure({})).body).toEqual({
      ...{ host, format: 'ntfy', failure: null },
      events: ['game', 'installed', 'failed'],
    });
    expect(app.store.settings.get('notifications')).not.toContain('tema');
    await scan();
    await scan();
    expect(received).toEqual([
      { path: '/', topic: 'tema', title: 'Juego nuevo', message: 'Cartógrafos' },
    ]);
    // Sin indicar la dirección se conserva la guardada.
    await call('PUT', '/admin/notifications', { format: 'json', events: [] });
    expect((await call('POST', '/admin/notifications/test')).status).toBe(204);
    expect(received.at(-1)).toMatchObject({ path: '/tema', event: 'test' });
  });

  it('cuenta en el idioma elegido lo que termina en la consola', async () => {
    await scan();
    await call('PATCH', '/admin/settings', { language: 'en' });
    await configure({ format: 'json' });
    const login = { username: 'admin', password: PASSWORD, deviceName: 'Salón' };
    const { token } = (await call('POST', '/console/login', login)).body;
    const game = (await call('GET', '/games')).body.items[0];
    const sync = (...jobs: [id: string, state: string][]) =>
      call(
        'POST',
        '/console/sync',
        {
          received: [],
          jobs: jobs.map(([id, state]) => ({
            ...{ id, state, gameId: game.id, title: game.title, fraction: null },
            message: 'Sin espacio.',
          })),
        },
        { token },
      );
    const [first, extra] = [`p:${game.id}`, 'p:extra'];
    // Lo que ya estaba hecho al conectar no cuenta.
    await sync([first, 'completed']);
    await sync([first, 'queued']);
    await sync([first, 'completed'], [extra, 'installing']);
    await sync([first, 'completed'], [extra, 'failed']);
    await sync([first, 'completed'], [extra, 'failed']);
    await app.notifier.idle;
    expect(received.map(({ event, title, message }) => [event, title, message])).toEqual([
      ['installed', 'Installation finished', 'Cartógrafos on Salón'],
      ['failed', 'Installation failed', 'Cartógrafos on Salón. Sin espacio.'],
    ]);
    const { installed } = (await call('GET', '/admin/stats')).body;
    expect(installed).toEqual([{ id: game.id, title: 'Cartógrafos', installs: 1 }]);
  });

  it('explica por qué no salen y no admite direcciones de enlace local', async () => {
    expect((await call('POST', '/admin/notifications/test')).body.error.code).toBe('NOTICE_FAILED');
    await configure({});
    status = 500;
    await scan();
    expect(received).toHaveLength(2);
    expect((await call('GET', '/admin/notifications')).body.failure).toContain('HTTP 500');
    await configure({ url: 'http://169.254.169.254/latest' });
    expect((await call('POST', '/admin/notifications/test')).status).toBe(502);
    expect((await configure({ url: 'file:///etc/passwd' })).status).toBe(400);
  });
});

describe('idiomas', () => {
  it('responde en el de quien pregunta y, si no lo dice, en el del servidor', async () => {
    const message = async (language?: string) =>
      (await call('GET', '/games/nada', undefined, language ? { language } : {})).body.error
        .message as string;
    expect(await message()).toBe('El juego no existe.');
    expect(await message('fr-FR')).toBe("The game doesn't exist.");
    expect(await message('es-MX,en;q=0.5')).toBe('El juego no existe.');
    expect((await call('GET', '/admin/settings')).body.language).toBeNull();
    await call('PATCH', '/admin/settings', { language: 'en' });
    expect(await message()).toBe("The game doesn't exist.");
    // También los errores que salen al leer el cuerpo de la petición.
    const invalid = { password: 'corta', username: 'ana', role: 'user' };
    const answer = await call('POST', '/admin/users', invalid, { language: 'es' });
    expect(answer.body.error.message).toContain('al menos 8 caracteres');
  });
});

describe('estadísticas', () => {
  it('suma lo que ocupa cada origen', async () => {
    const update = fakePackage({ TITLE: 'Cartógrafos', APP_VER: '01.10', CATEGORY: 'gp' }, 5000);
    await writeFile(join(root, 'library/parche.pkg'), update);
    await writeFile(join(root, 'library/copia.pkg'), update);
    await scan();
    const { sources, duplicates } = (await call('GET', '/admin/stats')).body;
    expect(sources).toMatchObject([{ name: 'Disco', games: 1, addons: 2 }]);
    expect(sources[0].sizeBytes).toBeGreaterThan(2 * update.length);
    expect(duplicates).toMatchObject([
      [
        { kind: 'update', version: '01.10', sourceName: 'Disco' },
        { kind: 'update', version: '01.10' },
      ],
    ]);
  });

  it('reconoce el mismo juego por su ID o por su título, sin mezclar consolas', () => {
    const file = (id: string, changes: Partial<StoredFile>): StoredFile => ({
      ...{ id, sourceId: 's', path: id, kind: 'game', gameId: null, title: id },
      ...{ titleId: null, version: null, platform: 'ps4', sizeBytes: 1 },
      ...changes,
    });
    const groups = findDuplicates([
      file('a', { title: 'Órbita 9', titleId: 'CUSA00001' }),
      file('b', { title: 'Orbita 9™', titleId: 'CUSA00002' }),
      file('c', { title: 'Otro nombre', titleId: 'CUSA00002', sizeBytes: 5 }),
      file('d', { title: 'Órbita 9', platform: 'ps5' }),
      file('e', { kind: 'dlc', gameId: 'a', title: 'Mapa' }),
      file('f', { kind: 'dlc', gameId: 'b', title: 'Mapa' }),
      file('g', { kind: 'update', gameId: 'a', version: null }),
      file('h', { kind: 'update', gameId: 'a', version: null }),
    ]);
    expect(groups.map((group) => group.map(({ id }) => id))).toEqual([['c', 'a', 'b']]);
  });
});
