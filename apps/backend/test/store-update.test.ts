import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseStoreUpdate } from '@vault5/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type App } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { StoreUpdates, changesOf, notesIn, plainNotes } from '../src/store-update.ts';

const pkg = Buffer.alloc(200_000, 'paquete');
const digest = createHash('sha256').update(pkg).digest('hex');
const BODY = `# Changelog

## [9.1.0](https://github.com/x) (2026-12-31)

### Novedades

* **ps5-store:** actualización desde la consola ([abc1234](https://github.com/x/commit/abc1234))
* fichas de [PlayStation Store](https://store.playstation.com)

## [9.0.0](https://github.com/x) (2026-12-30)

* lo de antes
`;
const SITE = 'https://github.com/niko22493/Vault5/releases';

const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });
const published = (version = '9.1.0') => redirect(`${SITE}/tag/v${version}`);

let root: string;
let app: App;
let token: string;
let latest: () => Response;
let hash: () => Response;
let file: () => Response;
const requests: string[] = [];
/** Lo mismo que responde GitHub, sin su API. */
const github: typeof fetch = async (input, init) => {
  const url = String(input);
  const head = init?.method === 'HEAD';
  requests.push(`${init?.method ?? 'GET'} ${url}`);
  if (url === `${SITE}/latest`) return latest();
  if (url.endsWith('/CHANGELOG.md')) return new Response(BODY);
  if (url.endsWith('.sha256')) return hash();
  if (!/^https:\/\/github\.com\/.*\/v([\d.]+)\/Vault5-PS5-v\1\.pkg$/.test(url))
    throw new Error(url);
  return head ? new Response(null, { headers: { 'content-length': String(pkg.length) } }) : file();
};
const count = (text: string) => requests.filter((request) => request.startsWith(text)).length;
const LATEST = `HEAD ${SITE}/latest`;
const PACKAGE = `GET ${SITE}/download/v9.1.0/Vault5-PS5-v9.1.0.pkg`;

const start = (env: Record<string, string> = {}) =>
  createApp({
    config: loadConfig({
      VAULT5_ADMIN_PASSWORD: 'contraseña de prueba',
      VAULT5_SECRET_KEY: 'clave-de-prueba-0123456789abcdefghij',
      VAULT5_DATA_DIR: root,
      LOG_LEVEL: 'silent',
      ...env,
    }),
    databaseFile: join(root, 'vault5.sqlite'),
    passwordCost: 16,
    updatesFetch: github,
  });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'vault5-update-'));
  requests.length = 0;
  latest = () => published();
  hash = () => new Response(`${digest}  Vault5-PS5-v9.1.0.pkg\n`);
  file = () => new Response(pkg);
  app = start();
  token = app.store.devices.create('PS5', app.store.users.list()[0]?.id ?? '');
});
afterEach(async () => {
  vi.useRealTimers();
  await app.server.close();
  await rm(root, { recursive: true, force: true });
});

const get = (url: string, headers: Record<string, string> = {}) =>
  app.server.inject({
    url: `/api/v1${url}`,
    headers: { authorization: `Bearer ${token}`, ...headers },
  });
const saved = () => readdir(join(root, 'store-update')).catch(() => []);

describe('versión publicada', () => {
  it('resume las novedades sin marcas de Markdown', () => {
    expect(notesIn(plainNotes(changesOf(BODY, '9.1.0')), 'es')).toEqual([
      'Actualización desde la consola',
      'Fichas de PlayStation Store',
    ]);
  });

  it('elige el idioma de cada novedad, y deja como están las que solo tienen uno', () => {
    const notes = ['live search / búsqueda en directo', 'solo en español'];
    expect(notesIn(notes, 'es')).toEqual(['Búsqueda en directo', 'Solo en español']);
    expect(notesIn(notes, 'en')).toEqual(['Live search', 'Solo en español']);
  });
});

describe('actualización de la tienda', () => {
  it('la ofrece, la descarga una vez y la sirve por partes', async () => {
    const update = parseStoreUpdate((await get('/store/update?current=0.4.0')).json());
    expect(update).toMatchObject({ version: '9.1.0', sizeBytes: pkg.length, sha256: digest });
    expect(update?.notes).toEqual([
      'Actualización desde la consola',
      'Fichas de PlayStation Store',
    ]);
    const path = update!.downloadPath.replace('/api/v1', '');

    const [whole, part] = await Promise.all([
      get(path),
      get(path, { range: 'bytes=100-199', 'if-range': `"${digest}"` }),
    ]);
    expect(whole.statusCode).toBe(200);
    expect(whole.rawPayload.equals(pkg)).toBe(true);
    expect(part.statusCode).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 100-199/${pkg.length}`);
    expect(part.rawPayload.equals(pkg.subarray(100, 200))).toBe(true);
    expect([count(LATEST), count(PACKAGE)]).toEqual([1, 2]); // Su hash y el paquete.
    expect(await saved()).toEqual(['9.1.0.pkg', 'latest.json']);
  });

  it('no descarga nada si la consola ya tiene esa versión', async () => {
    const update = parseStoreUpdate((await get('/store/update?current=9.1.0')).json());
    expect(update?.version).toBe('9.1.0');
    expect(await saved()).toEqual(['latest.json']);
  });

  it('no repite la consulta hasta pasados 10 minutos, salvo que se pida', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const check = (query = '') => get(`/store/update?current=9.1.0${query}`);
    await check();
    vi.setSystemTime(Date.now() + 9 * 60_000);
    await check();
    expect(count(LATEST)).toBe(1);
    await check('&refresh=true');
    expect(count(LATEST)).toBe(2);
    vi.setSystemTime(Date.now() + 11 * 60_000);
    await check();
    expect(count(LATEST)).toBe(3);
    // Si la versión es la misma, no se vuelve a pedir nada más.
    expect(count('HEAD')).toBe(4);
  });

  it('borra la versión anterior al guardar otra', async () => {
    await get('/store/package/9.1.0');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 2 * 60_000);
    latest = () => published('9.2.0');
    await get('/store/update?current=9.2.0&refresh=true');
    expect((await get('/store/package/9.2.0')).statusCode).toBe(200);
    expect(await saved()).toEqual(['9.2.0.pkg', 'latest.json']);
    expect((await get('/store/package/9.1.0')).statusCode).toBe(404);
  });

  it('descarta un paquete que no coincide con el publicado', async () => {
    file = () => new Response(Buffer.alloc(pkg.length));
    const response = await get('/store/package/9.1.0');
    expect(response.statusCode).toBe(502);
    expect(response.json()).toMatchObject({ error: { code: 'UPDATE_UNAVAILABLE' } });
    expect(await saved()).toEqual(['latest.json']);
    // Al reintentar, se vuelve a descargar.
    file = () => new Response(pkg);
    expect((await get('/store/package/9.1.0')).statusCode).toBe(200);
  });

  it('explica que GitHub no responde y admite que no haya versiones', async () => {
    latest = () => new Response('', { status: 403 });
    expect((await get('/store/update')).statusCode).toBe(502);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 2 * 60_000);
    latest = () => redirect(SITE);
    expect((await get('/store/update')).json()).toEqual({ update: null });
  });

  it('espera a que la versión tenga su paquete', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const check = () => get('/store/update?current=0.12.0');
    hash = () => new Response('', { status: 404 });
    const early = await check();
    expect(early.statusCode).toBe(502);
    expect(early.json()).toMatchObject({ error: { code: 'UPDATE_PENDING' } });
    hash = () => new Response(digest);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    expect((await check()).json()).toMatchObject({ update: { version: '9.1.0' } });
  });

  it('recuerda la última versión aunque GitHub falle o se reinicie', async () => {
    await get('/store/package/9.1.0');
    await app.server.close();
    latest = () => new Response('', { status: 429 });
    app = start();
    const offered = await get('/store/update?current=0.12.0');
    expect(offered.json()).toMatchObject({ update: { version: '9.1.0', sha256: digest } });
    expect((await get('/store/package/9.1.0')).statusCode).toBe(200);
    expect(count(PACKAGE)).toBe(2);
    // Quien ya la tiene sí debe saber que no se ha podido mirar si hay otra.
    expect((await get('/store/update?current=9.1.0')).statusCode).toBe(502);
  });

  it('la busca y la descarga sola', async () => {
    const updates = new StoreUpdates(root, github);
    updates.watch((error) => expect.unreachable(String(error)));
    await vi.waitFor(async () => expect(await saved()).toContain('9.1.0.pkg'));
    await updates.close();
  });

  it('exige una consola emparejada y se puede desactivar', async () => {
    const anonymous = await app.server.inject({ url: '/api/v1/store/update' });
    expect(anonymous.statusCode).toBe(401);
    await app.server.close();
    app = start({ VAULT5_STORE_UPDATES: 'off' });
    expect((await get('/store/update')).json()).toEqual({ update: null });
    expect((await get('/store/package/9.1.0')).statusCode).toBe(404);
    expect(requests).toHaveLength(0);
  });
});
