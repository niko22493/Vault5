import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createSocket } from 'node:dgram';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DISCOVERY_MESSAGE,
  parseConsoleAccess,
  parseDiscover,
  parseDiscoveryReply,
  parseGameDetail,
  parseGameFiles,
  parseGamePage,
  parseGenres,
  parseHealth,
  parseInstallRequests,
  parseLoginRequest,
  parseLoginRequestState,
  parseSimilarGames,
} from '@vault5/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type App } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { parseRange } from '../src/download.ts';
import type { GameInfo } from '../src/game-info.ts';
import { hashPassword, hashToken, verifyPassword } from '../src/crypto.ts';
import { startDiscovery } from '../src/discovery.ts';
import { JobQueue } from '../src/jobs.ts';
import { LocalProvider } from '../src/providers/local.ts';
import { SourceError } from '../src/providers/types.ts';
import { MIGRATIONS } from '../src/store.ts';
import { PNG, fakePackage, fakeSfo } from './fixtures.ts';

/** Con el equipo cargado, el segundo que espera vitest no basta. */
const waitFor = <T>(check: () => T | Promise<T>) => vi.waitFor(check, { timeout: 10_000 });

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
  minAge: 12,
  cover: image,
  backdrop: image,
  screenshots: [image, image],
  trailer: null,
};

/** Como `info`, con las direcciones de las que salió todo. */
const SONY = 'https://image.api.playstation.com/vulcan/ap';
const TRAILER = 'https://vulcan.dl.playstation.net/ap/trailer.mp4';
const remote = (name: string) => ({ ...image, url: `${SONY}/${name}.png?w=720` });
const storeInfo: GameInfo = {
  ...info,
  cover: remote('cover'),
  backdrop: remote('fondo'),
  screenshots: [remote('a'), remote('b')],
  trailer: TRAILER,
};
const VIDEO = Buffer.from('vídeo de mentira para las pruebas');
/** PlayStation Store para las imágenes y los vídeos. Con `down`, no contesta. */
const sony = { down: false, requests: [] as string[] };
const fakeSony: typeof fetch = async (input, init) => {
  sony.requests.push(String(input));
  if (sony.down) throw new Error('sin conexión');
  if (!String(input).endsWith('.mp4')) return new Response(new Uint8Array(PNG));
  const range = /^bytes=(\d+)-(\d+)$/.exec(new Headers(init?.headers).get('range') ?? '');
  const [from, to] = range ? [Number(range[1]), Number(range[2])] : [0, VIDEO.length - 1];
  const part = VIDEO.subarray(from, to + 1);
  return new Response(new Uint8Array(part), {
    status: range ? 206 : 200,
    headers: {
      'content-type': 'video/mp4',
      'content-length': String(part.length),
      ...(range ? { 'content-range': `bytes ${from}-${to}/${VIDEO.length}` } : {}),
    },
  });
};

const start = (extraEnv: Record<string, string> = {}) =>
  createApp({
    config: loadConfig({ ...env, VAULT5_LIBRARY_DIR: join(root, 'library'), ...extraEnv }),
    databaseFile: join(root, 'vault5.sqlite'),
    passwordCost: 16,
    mediaFetch: fakeSony,
    infoProvider: {
      find: async ({ title }) => (title === info.title ? info : null),
      lookup: async (query) =>
        query === 'de Sony'
          ? storeInfo
          : { ...info, title: query, description: `Ficha de ${query}` },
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
  await waitFor(() => expect(app.jobs.list()[0]?.state).toBe('completed'));
  return id;
}

async function firstGame(search = 'prueba', token = admin) {
  const page = parseGamePage((await call('GET', `/games?q=${search}`, { token })).json());
  const summary = page.items[0];
  if (!summary) throw new Error('El catálogo está vacío');
  return parseGameDetail((await call('GET', `/games/${summary.id}`, { token })).json());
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

  it('frena también los intentos simultáneos, y acertar no cuenta', async () => {
    for (let index = 0; index < 12; index += 1) {
      expect(await login('nadie', PASSWORD)).toBeTypeOf('string');
    }
    const body = { username: 'nadie', password: 'incorrecta' };
    const attempts = await Promise.all(
      Array.from({ length: 30 }, () => call('POST', '/login', { token: null, body })),
    );
    const evaluated = attempts.filter(({ statusCode }) => statusCode === 401);
    expect(evaluated).toHaveLength(10);
  });

  it('una sesión caducada no deja fuera a los demás', async () => {
    for (let index = 0; index < 15; index += 1) {
      expect((await call('GET', '/session', { token: 'caducada' })).statusCode).toBe(401);
    }
    expect((await call('GET', '/session')).statusCode).toBe(200);
    expect(await login('nadie', PASSWORD)).toBeTypeOf('string');
  });

  it('los códigos no se pueden adivinar, cambiar de respuesta ni agotar', async () => {
    const ask = async () => {
      const body = { deviceName: 'Salón' };
      const response = await call('POST', '/console/login-requests', { token: null, body });
      return parseLoginRequest(response.json());
    };
    const status = async (id: string) => {
      const response = await call('POST', '/console/login-requests/claim', {
        token: null,
        body: { id },
      });
      return parseLoginRequestState(response.json()).status;
    };
    const answer = async (code: string, approve: boolean) =>
      (await call('POST', `/login-requests/${code}`, { body: { approve } })).statusCode;

    const rejected = await ask();
    expect(await answer(rejected.code, false)).toBe(204);
    expect(await answer(rejected.code, true)).toBe(404);
    expect(await status(rejected.id)).toBe('denied');

    // Quien pide muchos pierde los suyos más antiguos, pero nadie se queda sin poder entrar.
    const first = await ask();
    let last = first;
    for (let index = 0; index < 20; index += 1) last = await ask();
    expect(await status(first.id)).toBe('denied');
    expect(await status(last.id)).toBe('pending');

    const codes = Array.from({ length: 10 }, (_, index) => `AAAA-AA${index}A`);
    for (const code of codes) await answer(code, true);
    expect(await answer(last.code, true)).toBe(429);
    expect(await status(last.id)).toBe('pending');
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
    expect(app.store.sources.list()[0]?.config.password).toBe('muy-secreta');
  });

  it('conserva la contraseña al editar otros campos', async () => {
    const { id } = (await call('POST', '/admin/sources', { body: ftp })).json<{ id: string }>();
    await call('PATCH', `/admin/sources/${id}`, { body: { config: { port: 2121 } } });
    expect(app.store.sources.get(id)?.config).toMatchObject({
      port: 2121,
      password: 'muy-secreta',
    });
  });

  it('con otra clave, pide las credenciales de nuevo sin perder nada más', async () => {
    const local = { name: 'Disco', kind: 'local', config: {} };
    await call('POST', '/admin/sources', { body: local });
    const { id } = (await call('POST', '/admin/sources', { body: ftp })).json<{ id: string }>();
    const restart = async (key: string) => {
      await app.server.close();
      app = start({ VAULT5_SECRET_KEY: key });
      admin = await login('nadie', PASSWORD);
    };
    const list = async () =>
      (await call('GET', '/admin/sources')).json<{ name: string; locked: boolean }[]>();
    await restart('otra-clave-de-prueba-9876543210zyxwvu');
    expect(await list()).toMatchObject([
      { name: 'Disco', locked: false },
      { name: 'NAS', locked: true, storedSecrets: [] },
    ]);
    const test = await call('POST', `/admin/sources/${id}/test`);
    expect(test.json<{ error: { message: string } }>().error.message).toContain(
      'VAULT5_SECRET_KEY',
    );

    // El escaneo programado avisa en ese origen y sigue con los demás.
    app.schedule.check(new Date(Date.now() + 7 * 60 * 60_000));
    await waitFor(() =>
      expect(Object.fromEntries(app.jobs.list().map((job) => [job.label, job.state]))).toEqual({
        'Escanear Disco': 'completed',
        'Escanear NAS': 'failed',
      }),
    );

    // Cambiar el nombre no borra lo cifrado: con la clave anterior vuelve a servir.
    await call('PATCH', `/admin/sources/${id}`, { body: { name: 'NAS viejo' } });
    await restart(env.VAULT5_SECRET_KEY);
    expect(app.store.sources.get(id)).toMatchObject({
      name: 'NAS viejo',
      locked: false,
      config: { password: 'muy-secreta' },
    });

    await restart('otra-clave-de-prueba-9876543210zyxwvu');
    const config = { password: 'nueva' };
    const saved = await call('PATCH', `/admin/sources/${id}`, { body: { config } });
    expect(saved.json()).toMatchObject({ locked: false, storedSecrets: ['password'] });
    expect(app.store.sources.get(id)).toMatchObject({ locked: false, config });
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

describe('fichas', () => {
  const finished = () =>
    waitFor(() => expect(app.jobs.list().every((job) => job.finishedAt)).toBe(true));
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

  describe('de PlayStation Store', () => {
    const get = (path: string | null, headers = {}) =>
      app.server.inject({ url: path ?? '', headers });
    const find = async () => {
      sony.down = false;
      sony.requests.length = 0;
      await scanLibrary();
      const { id } = await firstGame();
      await call('POST', `/admin/games/${id}/info`, { body: { query: 'de Sony' } });
      await finished();
      return firstGame();
    };

    it('manda a la consola a la dirección original y no guarda nada', async () => {
      const game = await find();
      expect(game.coverRatio).toBe(1);
      for (const [path, url] of [
        [game.coverPath, storeInfo.cover?.url],
        [game.backdropPath, storeInfo.backdrop?.url],
        [game.screenshots[1] ?? null, storeInfo.screenshots[1]?.url],
        [game.trailerPath, TRAILER],
      ] as const) {
        const response = await get(path);
        expect(response.statusCode).toBe(302);
        expect(response.headers.location).toBe(url);
      }
      expect(sony.requests).toEqual([]);
      const forged = game.trailerPath?.replace(/sig=(.)/, (_, c) => `sig=${c === 'A' ? 'B' : 'A'}`);
      expect((await get(forged ?? '')).statusCode).toBe(403);
      await expect(readdir(join(root, 'trailers'))).rejects.toThrow();
    });

    it('si la consola no llega a ella, lo pasa el servidor', async () => {
      const game = await find();
      const cover = await get(`${game.coverPath}&via=server`);
      expect(cover.rawPayload.equals(PNG)).toBe(true);
      const part = await get(`${game.trailerPath}&via=server`, { range: 'bytes=2-5' });
      expect(part.statusCode).toBe(206);
      expect(part.headers['content-range']).toBe(`bytes 2-5/${VIDEO.length}`);
      expect(part.rawPayload.equals(VIDEO.subarray(2, 6))).toBe(true);
      sony.down = true;
      const failed = await get(`${game.trailerPath}&via=server`);
      expect(failed.json()).toMatchObject({ error: { code: 'STORE_UNREACHABLE' } });
    });

    it('al elegir guardarlo, lo descarga y lo sirve sin volver a conectar', async () => {
      const game = await find();
      expect(
        (await call('PATCH', '/admin/settings', { body: { saveMedia: true } })).json(),
      ).toMatchObject({ saveMedia: true });
      await finished();
      expect(app.jobs.list()[0]?.message).toBe('5 de 5 ficheros guardados');
      sony.down = true;
      for (const path of [game.coverPath, game.backdropPath, ...game.screenshots]) {
        expect((await get(path)).rawPayload.equals(PNG)).toBe(true);
      }
      const trailer = await get(game.trailerPath, { range: 'bytes=0-3' });
      expect(trailer.statusCode).toBe(206);
      expect(trailer.headers['content-type']).toBe('video/mp4');
      expect(trailer.rawPayload.equals(VIDEO.subarray(0, 4))).toBe(true);

      // Al quitarlo no queda el fichero.
      expect(await readdir(join(root, 'trailers'))).toHaveLength(1);
      await call('DELETE', `/admin/games/${game.id}/trailer`);
      expect(await readdir(join(root, 'trailers'))).toEqual([]);
      expect((await firstGame()).trailerPath).toBeNull();
    });

    it('con el ajuste activado se guarda al buscar la ficha', async () => {
      await call('PATCH', '/admin/settings', { body: { saveMedia: true } });
      await finished();
      const game = await find();
      expect(await readdir(join(root, 'trailers'))).toHaveLength(1);
      expect((await get(game.coverPath)).statusCode).toBe(200);
    });

    it('dice cuántos no se han podido guardar', async () => {
      const game = await find();
      sony.down = true;
      await call('PATCH', '/admin/settings', { body: { saveMedia: true } });
      await finished();
      expect(app.jobs.list()[0]).toMatchObject({ state: 'failed' });
      expect(app.jobs.list()[0]?.message).toContain('0 de 5');
      expect((await get(game.trailerPath)).statusCode).toBe(302);
      expect(await readdir(join(root, 'trailers'))).toEqual([]);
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
    // Solo tiene sentido para una consola: el panel no recibe ninguna.
    expect((await firstGame()).livePath).toBeNull();
    const { livePath } = await firstGame('prueba', await connectConsole());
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
    const { livePath: other } = await firstGame('Otro', await connectConsole());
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

describe('juegos en imagen o carpeta', () => {
  const folder = 'library/PPSA00077-app';
  const param = (version: string) =>
    JSON.stringify({
      titleId: 'PPSA00077',
      contentVersion: version,
      ageLevel: { default: 18, ES: 16 },
      localizedParameters: { defaultLanguage: 'es-ES', 'es-ES': { titleName: 'En carpeta' } },
    });
  beforeEach(async () => {
    await mkdir(join(root, folder, 'sce_sys'), { recursive: true });
    await mkdir(join(root, folder, 'datos/niveles'), { recursive: true });
    await writeFile(join(root, folder, 'eboot.bin'), Buffer.alloc(1000, 3));
    await writeFile(join(root, folder, 'datos/niveles/uno dos.dat'), 'contenido');
    await writeFile(join(root, folder, 'datos/vacio'), '');
    // Dentro de un juego no se buscan otros.
    await writeFile(join(root, folder, 'datos/extra.pkg'), pkg);
    await writeFile(join(root, folder, 'sce_sys/param.json'), param('01.000.000'));
    await writeFile(join(root, folder, 'sce_sys/icon0.png'), PNG);
    await writeFile(join(root, 'library/Montado [CUSA00088] v1.20.ffpkg'), Buffer.alloc(3000, 5));
  });

  it('los cataloga con sus datos', async () => {
    await scanLibrary();
    expect(await firstGame('carpeta')).toMatchObject({
      title: 'En carpeta',
      titleId: 'PPSA00077',
      platform: 'ps5',
      format: 'folder',
      version: '01.000.000',
      livePath: null,
    });
    expect((await firstGame('carpeta')).coverPath).not.toBeNull();
    expect(await firstGame('Montado')).toMatchObject({
      title: 'Montado',
      titleId: 'CUSA00088',
      format: 'image',
      version: '1.20',
      sizeBytes: 3000,
      livePath: null,
    });
    expect(parseGamePage((await call('GET', '/games')).json()).total).toBe(4);
  });

  it('sirve sus ficheros uno a uno, y nada de fuera', async () => {
    await scanLibrary();
    const token = await connectConsole();
    const { id } = await firstGame('carpeta');
    const get = (path: string) => call('GET', `/games/${id}/${path}`, { token });
    const list = parseGameFiles((await get('files')).json());
    expect(list).toMatchObject({ name: 'PPSA00077-app', total: 6 });
    expect(list.files.map(({ path }) => path)).toContain('datos/niveles/uno dos.dat');
    expect(parseGameFiles((await get('files?from=5')).json()).files).toHaveLength(1);
    expect((await get('files/datos/niveles/uno%20dos.dat')).body).toBe('contenido');
    for (const path of ['..%2F..%2Funo.pkg', '../../uno.pkg', 'datos', 'no-existe']) {
      expect((await get(`files/${path}`)).statusCode, path).toBe(404);
    }
    // Una tienda anterior intentaría instalarlo como un paquete.
    expect((await get('download')).statusCode).toBe(409);
    expect((await call('POST', `/admin/games/${id}/verify`)).statusCode).toBe(409);

    const image = await firstGame('Montado');
    const files = parseGameFiles((await call('GET', `/games/${image.id}/files`, { token })).json());
    expect(files.name).toBe('Montado [CUSA00088] v1.20.ffpkg');
    const path = encodeURIComponent(files.files[0]?.path ?? '');
    const part = await call('GET', `/games/${image.id}/files/${path}`, {
      token,
      headers: { range: 'bytes=10-19' },
    });
    expect(part.statusCode).toBe(206);
  });

  it('nota cuándo cambian y cuándo faltan', async () => {
    const sourceId = await scanLibrary();
    const scan = async () => {
      const { id } = (await call('POST', `/admin/sources/${sourceId}/scan`)).json<{ id: string }>();
      await waitFor(() =>
        expect(app.jobs.list().find((job) => job.id === id)?.state).toBe('completed'),
      );
    };
    const before = await firstGame('carpeta');
    await scan();
    expect((await firstGame('carpeta')).sizeBytes).toBe(before.sizeBytes);
    await writeFile(join(root, folder, 'sce_sys/param.json'), param('01.500.000'));
    await writeFile(join(root, folder, 'eboot.bin'), Buffer.alloc(5000, 3));
    await scan();
    expect(await firstGame('carpeta')).toMatchObject({
      id: before.id,
      version: '01.500.000',
      sizeBytes: Number(before.sizeBytes) + 4000,
    });
    await rm(join(root, folder), { recursive: true });
    await scan();
    expect((await call('GET', '/admin/missing')).json()).toEqual(['En carpeta']);
  });

  it('una carpeta de PS4 se añade por su ruta', async () => {
    const path = 'library/CUSA00099';
    await mkdir(join(root, path, 'sce_sys'), { recursive: true });
    await writeFile(join(root, path, 'eboot.bin'), 'x');
    const sfo = fakeSfo({ TITLE: 'De PS4', TITLE_ID: 'CUSA00099', PARENTAL_LEVEL: 5 });
    await writeFile(join(root, path, 'sce_sys/param.sfo'), sfo);
    const source = await call('POST', '/admin/sources', {
      body: { name: 'Disco', kind: 'local', config: {} },
    });
    const { id: sourceId } = source.json<{ id: string }>();
    const add = (body: object) => call('POST', '/admin/games', { body: { sourceId, ...body } });
    expect((await add({ path: 'CUSA00099' })).json()).toMatchObject({
      title: 'De PS4',
      format: 'folder',
      minAge: 12,
    });
    expect((await add({ path: 'sub' })).statusCode).toBe(404);
  });
});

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
    app = start();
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

  it('deja de emitir al cerrar la sesión', async () => {
    const base = await app.server.listen({ host: '127.0.0.1', port: 0 });
    const token = await login('nadie', PASSWORD);
    const events = await fetch(`${base}/api/v1/admin/events`, {
      headers: { authorization: `Bearer ${token}` },
    });
    await call('DELETE', '/session', { token });
    await scanLibrary();
    expect(await events.text()).not.toContain('event: job');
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
