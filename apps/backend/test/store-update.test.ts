import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseStoreUpdate } from '@vault5/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, type App } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { notesIn, parseRelease, plainNotes } from '../src/store-update.ts';

const pkg = Buffer.alloc(200_000, 'paquete');
const digest = createHash('sha256').update(pkg).digest('hex');
const BODY = `## [9.1.0](https://github.com/x) (2026-12-31)

### Novedades

* **ps5-store:** actualización desde la consola ([abc1234](https://github.com/x/commit/abc1234))
* fichas de [PlayStation Store](https://store.playstation.com)
`;

const published = (version = '9.1.0', asset: Record<string, unknown> = {}) => ({
  tag_name: `v${version}`,
  body: BODY,
  assets: [
    { name: `Vault5-PS5-v${version}.pkg.sha256`, size: 90, browser_download_url: 'https://x' },
    {
      name: `Vault5-PS5-v${version}.pkg`,
      size: pkg.length,
      digest: `sha256:${digest}`,
      browser_download_url: `https://github.com/niko22493/Vault5/releases/download/v${version}/Vault5-PS5-v${version}.pkg`,
      ...asset,
    },
  ],
});

let root: string;
let app: App;
let token: string;
let latest: () => Response;
let file: () => Response;
const requests: string[] = [];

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
    updatesFetch: async (input) => {
      const url = String(input);
      requests.push(url);
      return url.startsWith('https://api.github.com/') ? latest() : file();
    },
  });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'vault5-update-'));
  requests.length = 0;
  latest = () => Response.json(published());
  file = () => new Response(pkg);
  app = start();
  token = app.store.createDevice('PS5', app.store.listUsers()[0]?.id ?? '');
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
    expect(notesIn(plainNotes(BODY), 'es')).toEqual([
      'Actualización desde la consola',
      'Fichas de PlayStation Store',
    ]);
  });

  it('elige el idioma de cada novedad, y deja como están las que solo tienen uno', () => {
    const notes = ['live search / búsqueda en directo', 'solo en español'];
    expect(notesIn(notes, 'es')).toEqual(['Búsqueda en directo', 'Solo en español']);
    expect(notesIn(notes, 'en')).toEqual(['Live search', 'Solo en español']);
  });

  it('ignora una versión sin paquete, sin hash o alojada en otro sitio', () => {
    expect(parseRelease(published())?.sha256).toBe(digest);
    expect(parseRelease({ ...published(), assets: [] })).toBeNull();
    expect(parseRelease(published('9.1.0', { digest: null }))).toBeNull();
    const elsewhere = { browser_download_url: 'https://example.com/Vault5-PS5-v9.1.0.pkg' };
    expect(parseRelease(published('9.1.0', elsewhere))).toBeNull();
  });
});

describe('actualización de la tienda', () => {
  it('la ofrece, la descarga una vez y la sirve por partes', async () => {
    const update = parseStoreUpdate((await get('/store/update?current=0.4.0')).json());
    expect(update).toMatchObject({ version: '9.1.0', sizeBytes: pkg.length, sha256: digest });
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
    expect(requests).toHaveLength(2);
    expect(await saved()).toEqual(['9.1.0.pkg']);
  });

  it('no descarga nada si la consola ya tiene esa versión', async () => {
    const update = parseStoreUpdate((await get('/store/update?current=9.1.0')).json());
    expect(update?.version).toBe('9.1.0');
    expect(requests).toHaveLength(1);
  });

  it('no repite la consulta hasta pasada una hora, salvo que se pida', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const check = (query = '') => get(`/store/update?current=9.1.0${query}`);
    await check();
    vi.setSystemTime(Date.now() + 59 * 60_000);
    await check();
    expect(requests).toHaveLength(1);
    await check('&refresh=true');
    expect(requests).toHaveLength(2);
    vi.setSystemTime(Date.now() + 61 * 60_000);
    await check();
    expect(requests).toHaveLength(3);
  });

  it('borra la versión anterior al guardar otra', async () => {
    await get('/store/package/9.1.0');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 2 * 60_000);
    latest = () => Response.json(published('9.2.0'));
    await get('/store/update?current=9.2.0&refresh=true');
    expect((await get('/store/package/9.2.0')).statusCode).toBe(200);
    expect(await saved()).toEqual(['9.2.0.pkg']);
    expect((await get('/store/package/9.1.0')).statusCode).toBe(404);
  });

  it('descarta un paquete que no coincide con el publicado', async () => {
    file = () => new Response(Buffer.alloc(pkg.length));
    const response = await get('/store/package/9.1.0');
    expect(response.statusCode).toBe(502);
    expect(response.json()).toMatchObject({ error: { code: 'UPDATE_UNAVAILABLE' } });
    expect(await saved()).toEqual([]);
    // Al reintentar, se vuelve a descargar.
    file = () => new Response(pkg);
    expect((await get('/store/package/9.1.0')).statusCode).toBe(200);
  });

  it('explica que GitHub no responde y admite que no haya versiones', async () => {
    latest = () => new Response('', { status: 403 });
    expect((await get('/store/update')).statusCode).toBe(502);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 2 * 60_000);
    latest = () => new Response('', { status: 404 });
    expect((await get('/store/update')).json()).toEqual({ update: null });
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
