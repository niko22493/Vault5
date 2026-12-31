import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createSocket } from 'node:dgram';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DISCOVERY_MESSAGE,
  parseConsoleAccess,
  parseDiscover,
  parseDiscoveryReply,
  parseGameDetail,
  parseGamePage,
  parseGenres,
  parseHealth,
  parseInstallRequests,
  parseLoginRequest,
  parseLoginRequestState,
} from '@vault5/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type App } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { parseRange } from '../src/download.ts';
import type { GameInfo } from '../src/game-info.ts';
import { hashPassword, hashToken, verifyPassword } from '../src/crypto.ts';
import { startDiscovery } from '../src/discovery.ts';
import { MIGRATIONS } from '../src/store.ts';
import { PNG, fakePackage } from './fixtures.ts';

const PASSWORD = 'contraseña de prueba';
const env = {
  VAULT5_ADMIN_USER: 'nadie',
  VAULT5_ADMIN_PASSWORD: PASSWORD,
  VAULT5_SECRET_KEY: 'clave-de-prueba-0123456789abcdefghij',
  VAULT5_CORS_ORIGINS: 'http://localhost:5173',
  LOG_LEVEL: 'silent',
};
const pkg = fakePackage({ TITLE: 'Juego de prueba', APP_VER: '01.00' }, 50_000);
const pkgHash = createHash('sha256').update(pkg).digest('hex');

let root: string;
let app: App;
/** Sesión del administrador. Sobrevive a un reinicio porque se guarda en la base de datos. */
let admin: string;

const image = { mime: 'image/png', data: PNG };
const info: GameInfo = {
  title: 'Juego de prueba',
  description: 'Un juego para probar.',
  genres: ['Aventura', 'Indie'],
  developer: 'Estudio',
  year: 2020,
  score: 85,
  cover: image,
  backdrop: image,
  screenshots: [image, image],
};

const start = (extraEnv: Record<string, string> = {}) =>
  createApp({
    config: loadConfig({ ...env, VAULT5_LIBRARY_DIR: join(root, 'library'), ...extraEnv }),
    databaseFile: join(root, 'vault5.sqlite'),
    passwordCost: 16,
    infoProvider: {
      find: async ({ title }) => (title === info.title ? info : null),
      lookup: async (query) => ({ ...info, title: query, description: `Ficha de ${query}` }),
    },
  });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'vault5-api-'));
  await mkdir(join(root, 'library/sub'), { recursive: true });
  await writeFile(join(root, 'library/uno.pkg'), pkg);
  await writeFile(join(root, 'library/sub/Otro CUSA00002 v2.00.pkg'), Buffer.alloc(500, 1));
  await writeFile(join(root, 'library/leeme.txt'), 'no es un paquete');
  app = start();
  admin = await login('nadie', PASSWORD);
});
afterEach(async () => {
  await app.server.close();
  await rm(root, { recursive: true, force: true });
});

type Method = 'GET' | 'HEAD' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' | 'OPTIONS';
const call = (
  method: Method,
  url: string,
  options: { token?: string | null; body?: unknown; headers?: Record<string, string> } = {},
) => {
  const { token = admin, body, headers = {} } = options;
  return app.server.inject({
    method,
    url: `/api/v1${url}`,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    ...(body === undefined ? {} : { payload: body as object }),
  });
};

async function login(username: string, password: string): Promise<string> {
  const response = await call('POST', '/login', { token: null, body: { username, password } });
  return response.json<{ token: string }>().token;
}

async function scanLibrary(): Promise<string> {
  const source = await call('POST', '/admin/sources', {
    body: { name: 'Disco', kind: 'local', config: {} },
  });
  const { id } = source.json<{ id: string }>();
  expect((await call('POST', `/admin/sources/${id}/scan`)).statusCode).toBe(202);
  await vi.waitFor(() => expect(app.jobs.list()[0]?.state).toBe('completed'));
  return id;
}

async function firstGame(search = 'prueba') {
  const page = parseGamePage((await call('GET', `/games?q=${search}`)).json());
  const summary = page.items[0];
  if (!summary) throw new Error('El catálogo está vacío');
  return parseGameDetail((await call('GET', `/games/${summary.id}`)).json());
}

async function connectConsole(username = 'nadie', password = PASSWORD): Promise<string> {
  const body = { username, password, deviceName: 'Salón' };
  return parseConsoleAccess((await call('POST', '/console/login', { token: null, body })).json())
    .token;
}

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
    app = start({ VAULT5_ADMIN_PASSWORD: '' });
    expect((await call('GET', '/admin/users')).statusCode).toBe(200);
    await app.server.close();
    await rm(join(root, 'vault5.sqlite'));
    expect(() => start({ VAULT5_ADMIN_PASSWORD: '' })).toThrow('VAULT5_ADMIN_PASSWORD');
    app = start();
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

    app = start();
    admin = await login('nadie', PASSWORD);
    expect((await call('GET', '/games', { token: 'v5_antiguo' })).statusCode).toBe(200);
    expect((await call('GET', '/admin/devices')).json()).toMatchObject([{ username: 'nadie' }]);
    await call('POST', '/admin/sources/s/scan');
    await vi.waitFor(() => expect(app.jobs.list()[0]?.state).toBe('completed'));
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
    await vi.waitFor(() => expect(answers).toHaveLength(1));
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

describe('acceso', () => {
  it('solo la salud es pública', async () => {
    expect(parseHealth((await call('GET', '/health', { token: null })).json()).apiVersion).toBe(1);
    for (const url of ['/games', '/games/x/download', '/admin/sources', '/admin/events']) {
      expect((await call('GET', url, { token: null })).statusCode, url).toBe(401);
      expect((await call('GET', url, { token: 'falso' })).statusCode, url).toBe(401);
    }
  });

  it('entra con usuario y contraseña, sin decir cuál de los dos falla', async () => {
    const attempt = async (username: string, password: string) =>
      (await call('POST', '/login', { token: null, body: { username, password } })).json<unknown>();
    expect(await attempt('NADIE', PASSWORD)).toMatchObject({ username: 'nadie', role: 'admin' });
    const wrong = await attempt('nadie', 'otra');
    expect(wrong).toMatchObject({ error: { code: 'INVALID_LOGIN' } });
    expect(await attempt('no-existe', PASSWORD)).toEqual(wrong);
    await call('DELETE', '/session');
    expect((await call('GET', '/session')).statusCode).toBe(401);
  });

  it('una consola conectada ve el catálogo, pero no administra', async () => {
    const token = await connectConsole();
    expect((await call('GET', '/games', { token })).statusCode).toBe(200);
    expect((await call('GET', '/admin/sources', { token })).statusCode).toBe(403);
    expect((await call('GET', '/session', { token })).statusCode).toBe(403);
    const [device] = (await call('GET', '/admin/devices')).json<{ id: string }[]>();
    expect(device).toMatchObject({ name: 'Salón', username: 'nadie', connected: false });
    await call('DELETE', `/admin/devices/${device?.id}`);
    expect((await call('GET', '/games', { token })).statusCode).toBe(401);
  });

  it('conecta una consola aprobando su código desde el navegador', async () => {
    const ask = async () =>
      parseLoginRequest(
        (
          await call('POST', '/console/login-requests', {
            token: null,
            body: { deviceName: 'Salón' },
          })
        ).json(),
      );
    const claim = async (id: string) =>
      parseLoginRequestState(
        (await call('POST', '/console/login-requests/claim', { token: null, body: { id } })).json(),
      );
    const answer = (code: string, approve: boolean, token = admin) =>
      call('POST', `/login-requests/${code}`, { token, body: { approve } });

    const first = await ask();
    expect(first.path).toBe(`/admin/#entrar/${first.code}`);
    expect(await claim(first.id)).toEqual({ status: 'pending' });
    expect((await call('GET', `/login-requests/${first.code}`, { token: null })).statusCode).toBe(
      401,
    );
    expect((await call('GET', `/login-requests/${first.code}`)).json()).toEqual({
      deviceName: 'Salón',
    });
    expect((await answer(first.code, true)).statusCode).toBe(204);
    // Ya respondida: no se puede aprobar dos veces.
    expect((await answer(first.code, true)).statusCode).toBe(404);
    const state = await claim(first.id);
    if (state.status !== 'approved') throw new Error(state.status);
    expect((await call('GET', '/games', { token: state.token })).statusCode).toBe(200);
    expect(await claim(first.id)).toEqual({ status: 'denied' });

    const second = await ask();
    // Una consola no puede dejar entrar a otra.
    expect((await answer(second.code, true, state.token)).statusCode).toBe(403);
    await answer(second.code, false);
    expect(await claim(second.id)).toEqual({ status: 'denied' });
  });

  it('gestiona las cuentas y conserva siempre un administrador', async () => {
    const create = (body: object) => call('POST', '/admin/users', { body });
    const ana = { username: 'Ana', password: 'clave-de-ana', role: 'user' };
    const { id } = (await create(ana)).json<{ id: string }>();
    expect((await create({ ...ana, username: 'ANA' })).statusCode).toBe(409);
    expect((await create({ ...ana, username: 'Eva', password: 'corta' })).statusCode).toBe(400);
    expect((await call('GET', '/admin/users')).body).not.toContain('scrypt');

    const session = await login('ana', ana.password);
    expect((await call('GET', '/admin/users', { token: session })).statusCode).toBe(403);
    const console = await connectConsole('ana', ana.password);

    await call('PATCH', `/admin/users/${id}`, { body: { password: 'otra-clave-de-ana' } });
    expect((await call('GET', '/session', { token: session })).statusCode).toBe(401);
    expect((await call('GET', '/games', { token: console })).statusCode).toBe(200);
    expect((await call('DELETE', `/admin/users/${id}`)).statusCode).toBe(204);
    expect((await call('GET', '/games', { token: console })).statusCode).toBe(401);

    const [last] = (await call('GET', '/admin/users')).json<{ id: string }[]>();
    expect((await call('DELETE', `/admin/users/${last?.id}`)).statusCode).toBe(409);
    const demote = await call('PATCH', `/admin/users/${last?.id}`, { body: { role: 'user' } });
    expect(demote.statusCode).toBe(409);
  });

  it('las variables de entorno solo se aplican cuando cambian', async () => {
    const [user] = (await call('GET', '/admin/users')).json<{ id: string }[]>();
    await call('PATCH', `/admin/users/${user?.id}`, { body: { password: 'puesta en el panel' } });
    await app.server.close();
    app = start();
    expect(await login('nadie', 'puesta en el panel')).toBeTypeOf('string');
    await app.server.close();
    app = start({ VAULT5_ADMIN_PASSWORD: 'recuperada desde fuera' });
    expect(await login('nadie', 'recuperada desde fuera')).toBeTypeOf('string');
    expect(await login('nadie', 'puesta en el panel')).toBeUndefined();
  });

  it('frena los intentos repetidos', async () => {
    const body = { username: 'nadie', password: 'incorrecta' };
    const attempt = () => call('POST', '/login', { token: null, body });
    for (let index = 0; index < 10; index += 1) expect((await attempt()).statusCode).toBe(401);
    expect((await attempt()).statusCode).toBe(429);
  });

  it('CORS solo para los orígenes configurados', async () => {
    const preflight = (origin: string) =>
      call('OPTIONS', '/games', { token: null, headers: { origin } });
    const allowed = await preflight('http://localhost:5173');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(allowed.headers['access-control-allow-headers']).toContain('Authorization');
    const denied = await preflight('https://malo.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('actualizaciones y DLC', () => {
  const update = fakePackage({ TITLE: 'Juego de prueba', APP_VER: '01.10', CATEGORY: 'gp' });
  const older = fakePackage({ TITLE: 'Juego de prueba', APP_VER: '01.09', CATEGORY: 'gp' });
  const dlc = fakePackage({ TITLE: 'Traje dorado', CATEGORY: 'ac' });
  const scanned = (count: number) =>
    vi.waitFor(() =>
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
});

describe('orígenes', () => {
  const ftp = {
    name: 'NAS',
    kind: 'ftp',
    config: { host: 'nas.local', username: 'yo', password: 'muy-secreta' },
  };

  it('nunca devuelve secretos y los guarda cifrados', async () => {
    const created = await call('POST', '/admin/sources', { body: ftp });
    expect(created.json()).toMatchObject({ storedSecrets: ['password'], config: { port: 21 } });
    expect((await call('GET', '/admin/sources')).body).not.toContain('muy-secreta');
    await app.server.close();
    expect(await readFile(join(root, 'vault5.sqlite'), 'latin1')).not.toContain('muy-secreta');
    app = start();
    expect(app.store.listSources()[0]?.config.password).toBe('muy-secreta');
  });

  it('conserva la contraseña al editar otros campos', async () => {
    const { id } = (await call('POST', '/admin/sources', { body: ftp })).json<{ id: string }>();
    await call('PATCH', `/admin/sources/${id}`, { body: { config: { port: 2121 } } });
    expect(app.store.getSource(id)?.config).toMatchObject({ port: 2121, password: 'muy-secreta' });
  });

  it('valida la configuración de cada tipo', async () => {
    for (const body of [
      { name: 'x', kind: 'gopher', config: {} },
      { name: 'x', kind: 'http', config: { baseUrl: 'file:///etc/passwd' } },
      { name: 'x', kind: 'sftp', config: { host: 'nas', username: 'yo' } },
      { name: '', kind: 'local', config: {} },
    ]) {
      const response = await call('POST', '/admin/sources', { body });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: 'INVALID_INPUT' } });
    }
  });
});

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
    await vi.waitFor(() =>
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
    await vi.waitFor(() => expect(job()?.state).toBe(state));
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
    expect((await call('GET', '/admin/settings')).json()).toEqual({ scanMinutes: 360 });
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
    expect((await query('platform=ps5')).total).toBe(0);
    expect((await call('GET', '/games?pageSize=5000')).statusCode).toBe(400);
  });

  it('verifica la integridad con y sin hash de referencia', async () => {
    await scanLibrary();
    const { id } = await firstGame();
    const verify = async () => {
      await call('POST', `/admin/games/${id}/verify`);
      await vi.waitFor(() => expect(app.jobs.list()[0]?.finishedAt).not.toBeNull());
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

describe('fichas', () => {
  const finished = () =>
    vi.waitFor(() => expect(app.jobs.list().every((job) => job.finishedAt)).toBe(true));
  const send = (method: 'PUT' | 'POST', url: string, payload = PNG) =>
    app.server.inject({
      method,
      url: `/api/v1/admin${url}`,
      headers: { authorization: `Bearer ${admin}`, 'content-type': 'image/png' },
      payload,
    });

  it('no consulta fuera hasta que se pide', async () => {
    await scanLibrary();
    expect(app.jobs.list()).toHaveLength(1);
    expect((await call('GET', '/admin/info')).json()).toEqual({
      mode: 'manual',
      pending: 2,
      missing: 2,
    });
    expect((await call('POST', '/admin/info')).statusCode).toBe(202);
    await finished();
    expect(app.jobs.list()[0]?.message).toBe('1 de 2 fichas encontradas');
    expect((await call('GET', '/admin/info')).json()).toMatchObject({ pending: 0, missing: 1 });

    const game = await firstGame();
    expect(game).toMatchObject({ description: info.description, year: 2020, score: 85 });
    expect(game.screenshots).toHaveLength(2);
    for (const path of [game.backdropPath, ...game.screenshots]) {
      const response = await app.server.inject({ url: path ?? '' });
      expect(response.rawPayload.equals(PNG)).toBe(true);
    }
    const [first, second] = game.screenshots;
    const swapped = (first ?? '').replace(
      /media\/[^?]+/,
      /media\/[^?]+/.exec(second ?? '')?.[0] ?? '',
    );
    expect((await app.server.inject({ url: swapped })).statusCode).toBe(403);
  });

  it('respeta lo escrito a mano salvo que se elija otra ficha', async () => {
    await scanLibrary();
    const { id } = await firstGame();
    await call('PATCH', `/admin/games/${id}`, { body: { description: 'La mía', genres: ['Mío'] } });
    await call('POST', `/admin/games/${id}/info`);
    await finished();
    expect(await firstGame()).toMatchObject({ description: 'La mía', genres: ['Mío'], score: 85 });
    await call('POST', `/admin/games/${id}/info`, { body: { query: 'Otro título' } });
    await finished();
    const game = await firstGame();
    expect(game).toMatchObject({ title: 'Juego de prueba', description: 'Ficha de Otro título' });
    expect(game.screenshots).toHaveLength(2);
  });

  it('con «auto» busca tras escanear y con «off» no permite buscar', async () => {
    await app.server.close();
    app = start({ VAULT5_GAME_INFO: 'auto' });
    await scanLibrary();
    await finished();
    expect((await firstGame()).description).toBe(info.description);

    await app.server.close();
    app = start({ VAULT5_GAME_INFO: 'off' });
    expect((await call('POST', '/admin/info')).json()).toMatchObject({
      error: { code: 'INFO_DISABLED' },
    });
  });

  it('permite subir y quitar imágenes', async () => {
    await scanLibrary();
    const { id } = await firstGame();
    expect((await send('PUT', `/games/${id}/backdrop`)).statusCode).toBe(200);
    expect((await send('PUT', `/games/${id}/backdrop`)).statusCode).toBe(200);
    const added = await send('POST', `/games/${id}/screenshots`);
    const { media } = added.json<{ media: { id: string; kind: string }[] }>();
    expect(media.map(({ kind }) => kind)).toEqual(['backdrop', 'screenshot']);
    expect((await send('POST', `/games/${id}/screenshots`, Buffer.from('x'))).statusCode).toBe(415);
    await call('DELETE', `/admin/games/${id}/media/${media[1]?.id}`);
    expect((await firstGame()).screenshots).toHaveLength(0);
  });

  it('sirve Descubrir, los géneros y los filtros a la consola', async () => {
    await scanLibrary();
    const token = await connectConsole();
    await call('POST', '/admin/info');
    await finished();
    const get = async (url: string) => (await call('GET', url, { token })).json<unknown>();
    const discover = parseDiscover(await get('/discover'));
    expect(discover.featured[0]?.title).toBe('Juego de prueba');
    expect(discover.rows[0]).toMatchObject({ id: 'recent' });
    expect(parseGenres(await get('/genres'))).toEqual([
      { name: 'Aventura', count: 1 },
      { name: 'Indie', count: 1 },
    ]);
    expect(parseGamePage(await get('/games?genre=Indie')).total).toBe(1);
    const { id } = await firstGame();
    expect(parseGamePage(await get(`/games?ids=${id},no-existe`)).total).toBe(1);
    expect(parseGamePage(await get('/games?ids=')).total).toBe(0);
  });
});

describe('descarga', () => {
  it.each([
    ['bytes=0-9', { start: 0, end: 9 }],
    ['bytes=90-', { start: 90, end: 99 }],
    ['bytes=90-500', { start: 90, end: 99 }],
    ['bytes=-10', { start: 90, end: 99 }],
    ['bytes=100-', 'invalid'],
    ['bytes=-0', 'invalid'],
    ['bytes=9-5', null],
    ['bytes=0-1,5-6', null],
    ['otra=0-1', null],
    [undefined, null],
  ])('parseRange(%s)', (header, expected) => {
    expect(parseRange(header, 100)).toEqual(expected);
  });

  it('entrega completo, por partes y reanuda', async () => {
    await scanLibrary();
    const token = await connectConsole();
    const { id } = await firstGame();
    const get = (headers = {}, method: Method = 'GET') =>
      call(method, `/games/${id}/download`, { token, headers });

    const full = await get();
    expect(full.statusCode).toBe(200);
    expect(full.rawPayload.equals(pkg)).toBe(true);
    const { etag } = full.headers;

    const head = await get({}, 'HEAD');
    expect(head.headers).toMatchObject({ 'content-length': String(pkg.length), etag });
    expect(head.rawPayload).toHaveLength(0);

    const part = await get({ range: 'bytes=1000-', 'if-range': String(etag) });
    expect(part.statusCode).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 1000-${pkg.length - 1}/${pkg.length}`);
    expect(part.rawPayload.equals(pkg.subarray(1000))).toBe(true);

    expect((await get({ range: 'bytes=1000-', 'if-range': '"viejo"' })).statusCode).toBe(200);
    expect((await get({ range: 'bytes=99999999-' })).statusCode).toBe(416);
  });

  it('sirve el paquete al instalador de la consola con una dirección firmada', async () => {
    await scanLibrary();
    const { livePath } = await firstGame();
    if (livePath === null) throw new Error('Falta la dirección');
    expect(livePath).toMatch(/\.pkg$/);
    const get = (path: string, headers = {}, method: Method = 'GET') =>
      call(method, path.slice(7), { token: null, headers });

    // El instalador añade parámetros propios y pregunta antes con HEAD.
    const head = await get(`${livePath}?product=0&serverIpAddr=10.0.0.2`, {}, 'HEAD');
    expect(head.headers).toMatchObject({
      'content-length': String(pkg.length),
      'accept-ranges': 'bytes',
      'cache-control': 'private',
    });
    const modified = String(head.headers['last-modified']);
    expect(modified).toMatch(/GMT$/);
    const part = await get(livePath, { range: 'bytes=10-19', 'if-range': modified });
    expect(part.statusCode).toBe(206);
    expect(part.rawPayload.equals(pkg.subarray(10, 20))).toBe(true);

    expect((await get(livePath.replace(/pkg$/, 'crc'))).statusCode).toBe(404);
    expect((await get(livePath.replace(/live\/\d/, 'live/9'))).statusCode).toBe(403);
    const { livePath: other } = await firstGame('Otro');
    const swapped = livePath.replace(/[^/]+$/, String(other?.split('/').at(-1)));
    expect((await get(swapped)).statusCode).toBe(403);
  });

  it('explica que el fichero ya no está en el origen', async () => {
    await scanLibrary();
    const { id } = await firstGame();
    await rm(join(root, 'library/uno.pkg'));
    const response = await call('GET', `/games/${id}/download`);
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: { code: 'SOURCE_NOT_FOUND' } });
  });
});

describe('por red', () => {
  it('emite el progreso por SSE y sirve el panel', async () => {
    const base = await app.server.listen({ host: '127.0.0.1', port: 0 });
    const panel = await fetch(`${base}/`);
    expect(panel.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(await panel.text()).toContain('Vault5');
    expect((await fetch(`${base}/admin/constructor`)).status).toBe(404);

    const events = await fetch(`${base}/api/v1/admin/events`, {
      headers: { authorization: `Bearer ${admin}` },
    });
    await scanLibrary();
    let received = '';
    const decoder = new TextDecoder();
    for await (const chunk of events.body ?? []) {
      received += decoder.decode(chunk, { stream: true });
      if (received.includes('"state":"completed"')) break;
    }
    expect(received).toContain('event: job');
  });

  it('descarga por HTTP un fichero de varios bloques', async () => {
    const big = Buffer.alloc(5_000_000, 'vault5');
    await writeFile(join(root, 'library/grande prueba.pkg'), big);
    await scanLibrary();
    const base = await app.server.listen({ host: '127.0.0.1', port: 0 });
    const { downloadPath } = await firstGame('grande');
    const response = await fetch(base + downloadPath, {
      headers: { authorization: `Bearer ${admin}`, range: 'bytes=7-4999990' },
    });
    expect(Buffer.from(await response.arrayBuffer()).equals(big.subarray(7, 4_999_991))).toBe(true);
  });
});
