import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseDiscover,
  parseGameDetail,
  parseGamePage,
  parseGenres,
  parseHealth,
  parsePairResult,
} from '@vault5/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type App } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { parseRange } from '../src/download.ts';
import type { GameInfo } from '../src/game-info.ts';
import { PNG, fakePackage } from './fixtures.ts';

const ADMIN = 'admin-token-de-prueba-0123456789abcdef';
const env = {
  VAULT5_ADMIN_TOKEN: ADMIN,
  VAULT5_SECRET_KEY: 'clave-de-prueba-0123456789abcdefghij',
  VAULT5_CORS_ORIGINS: 'http://localhost:5173',
  LOG_LEVEL: 'silent',
};
const pkg = fakePackage({ TITLE: 'Juego de prueba', APP_VER: '01.00' }, 50_000);
const pkgHash = createHash('sha256').update(pkg).digest('hex');

let root: string;
let app: App;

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
  const { token = ADMIN, body, headers = {} } = options;
  return app.server.inject({
    method,
    url: `/api/v1${url}`,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    ...(body === undefined ? {} : { payload: body as object }),
  });
};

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

async function pairConsole(): Promise<string> {
  const { code } = (await call('POST', '/admin/pairing-codes')).json<{ code: string }>();
  const body = { code: code.toLowerCase(), deviceName: 'Salón' };
  return parsePairResult((await call('POST', '/pair', { token: null, body })).json()).token;
}

describe('configuración', () => {
  it('no arranca con secretos ausentes, cortos o de ejemplo', () => {
    expect(() => loadConfig({})).toThrow('VAULT5_ADMIN_TOKEN');
    expect(() => loadConfig({ ...env, VAULT5_SECRET_KEY: 'corta' })).toThrow('32');
    const example = 'cambia-esto-por-un-valor-aleatorio-largo';
    expect(() => loadConfig({ ...env, VAULT5_ADMIN_TOKEN: example })).toThrow('ejemplo');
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

  it('empareja una consola con un código de un solo uso', async () => {
    const { code } = (await call('POST', '/admin/pairing-codes')).json<{ code: string }>();
    const body = { code, deviceName: 'Salón' };
    const first = await call('POST', '/pair', { token: null, body });
    const { token } = parsePairResult(first.json());
    expect((await call('POST', '/pair', { token: null, body })).statusCode).toBe(401);

    expect((await call('GET', '/games', { token })).statusCode).toBe(200);
    expect((await call('GET', '/admin/sources', { token })).statusCode).toBe(403);
  });

  it('una consola revocada pierde el acceso', async () => {
    const token = await pairConsole();
    const devices = (await call('GET', '/admin/devices')).json<{ id: string }[]>();
    await call('DELETE', `/admin/devices/${devices[0]?.id}`);
    expect((await call('GET', '/games', { token })).statusCode).toBe(401);
  });

  it('frena los intentos repetidos', async () => {
    const attempt = () =>
      call('POST', '/pair', { token: null, body: { code: 'AAAAAAAA', deviceName: 'x' } });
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
        headers: { authorization: `Bearer ${ADMIN}`, 'content-type': 'image/png' },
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
      headers: { authorization: `Bearer ${ADMIN}`, 'content-type': 'image/png' },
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
    const token = await pairConsole();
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
    const token = await pairConsole();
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
      headers: { authorization: `Bearer ${ADMIN}` },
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
      headers: { authorization: `Bearer ${ADMIN}`, range: 'bytes=7-4999990' },
    });
    expect(Buffer.from(await response.arrayBuffer()).equals(big.subarray(7, 4_999_991))).toBe(true);
  });
});
