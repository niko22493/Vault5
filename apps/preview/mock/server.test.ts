import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import {
  parseConsoleAccess,
  parseDiscover,
  parseGameDetail,
  parseGameFiles,
  parseGamePage,
  parseGenres,
  parseHealth,
  parseInstallRequests,
  parseLoginRequest,
  parseLoginRequestState,
  parseSimilarGames,
  parseStoreUpdate,
} from '@vault5/contracts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { MOCK_PASSWORD, MOCK_USER, type Scenario } from './scenario.ts';
import { startMockServer, type MockServer } from './server.ts';

let mock: MockServer;
let base: string;
let token = '';

beforeEach(async () => {
  mock = await startMockServer(0);
  base = `http://127.0.0.1:${(mock.server.address() as AddressInfo).port}`;
  await set({ latencyMs: 0, bytesPerSecond: 1e9 });
  const credentials = { username: MOCK_USER, password: MOCK_PASSWORD, deviceName: 'Test' };
  ({ token } = parseConsoleAccess(await post('/api/v1/console/login', credentials)));
});
afterEach(() => {
  mock.server.closeAllConnections();
  mock.server.close();
});

const set = (changes: Partial<Scenario>) =>
  fetch(`${base}/__mock/scenario`, { method: 'PUT', body: JSON.stringify(changes) });
const post = async (path: string, body: unknown): Promise<unknown> => {
  const headers = { authorization: `Bearer ${token}` };
  const init = { method: 'POST', body: JSON.stringify(body), headers };
  return (await fetch(base + path, init)).json();
};
const get = (path: string, headers = {}) =>
  fetch(base + path, { headers: { authorization: `Bearer ${token}`, ...headers } });

it('cumple el mismo contrato que el backend', async () => {
  expect(parseHealth(await (await get('/api/v1/health')).json()).status).toBe('ok');
  const page = parseGamePage(await (await get('/api/v1/games?platform=ps5&pageSize=5')).json());
  expect(page.items).toHaveLength(5);
  const { id } = page.items.find(({ format }) => format === 'pkg') ?? {};
  const detail = parseGameDetail(await (await get(`/api/v1/games/${id}`)).json());

  const start = (detail.sizeBytes ?? 0) - 100_000;
  const whole = Buffer.from(await (await get(detail.downloadPath)).arrayBuffer());
  const tail = await get(detail.downloadPath, { range: `bytes=${start}-` });
  expect(tail.status).toBe(206);
  expect(Buffer.from(await tail.arrayBuffer()).equals(whole.subarray(start))).toBe(true);
  expect(createHash('sha256').update(whole).digest('hex')).toBe(detail.sha256);
  const part = await get(detail.downloadPath, { range: 'bytes=100-299' });
  expect(part.headers.get('content-range')).toBe(`bytes 100-299/${detail.sizeBytes}`);
  expect(Buffer.from(await part.arrayBuffer()).equals(whole.subarray(100, 300))).toBe(true);
});

it('sirve los ficheros de un juego en carpeta', async () => {
  const detail = parseGameDetail(await (await get('/api/v1/games/mock-3')).json());
  const { files } = parseGameFiles(await (await get('/api/v1/games/mock-3/files')).json());
  expect(files.reduce((total, file) => total + file.sizeBytes, 0)).toBe(detail.sizeBytes);
  const icon = await get('/api/v1/games/mock-3/files/sce_sys/icon0.png');
  expect((await icon.arrayBuffer()).byteLength).toBe(40_000);
});

it('ofrece Descubrir, géneros, favoritos e imágenes', async () => {
  const read = async (path: string): Promise<unknown> => (await get(path)).json();
  const { featured, rows } = parseDiscover(await read('/api/v1/discover'));
  expect(featured).toHaveLength(5);
  expect(rows.map(({ id }) => id)).toContain('rated');
  const [genre] = parseGenres(await read('/api/v1/genres'));
  const query = `genre=${encodeURIComponent(genre?.name ?? '')}`;
  expect(parseGamePage(await read(`/api/v1/games?${query}`)).total).toBe(genre?.count);
  expect(parseGamePage(await read('/api/v1/games?ids=mock-1,mock-2')).total).toBe(2);

  const path = `/api/v1/games/${featured[0]?.id}`;
  const { screenshots, trailerPath } = parseGameDetail(await read(path));
  const image = await fetch(base + screenshots[0]);
  expect(image.headers.get('content-type')).toBe('image/svg+xml');
  expect(parseSimilarGames(await read(`${path}/similar`)).length).toBeGreaterThan(0);
  const trailer = await fetch(base + trailerPath, { headers: { range: 'bytes=4-7' } });
  expect(trailer.status).toBe(206);
  expect(await trailer.text()).toBe('ftyp');
  await set({ trailer: 'blocked' });
  expect((await fetch(base + trailerPath)).status).toBe(502);
  expect((await fetch(`${base}${trailerPath}&via=server`)).status).toBe(200);
});

it('ofrece una versión nueva de la tienda', async () => {
  const read = async () => parseStoreUpdate(await (await get('/api/v1/store/update')).json());
  const update = await read();
  const file = Buffer.from(await (await get(update?.downloadPath ?? '')).arrayBuffer());
  expect(file.length).toBe(update?.sizeBytes);
  expect(createHash('sha256').update(file).digest('hex')).toBe(update?.sha256);
  await set({ update: 'none' });
  expect(await read()).toBeNull();
});

it('aprueba un código y pide instalaciones como el panel', async () => {
  const { id } = parseLoginRequest(await post('/api/v1/console/login-requests', {}));
  const claim = async () =>
    parseLoginRequestState(await post('/api/v1/console/login-requests/claim', { id }));
  expect(await claim()).toEqual({ status: 'pending' });
  await post('/__mock/login', { approve: true });
  expect(await claim()).toMatchObject({ status: 'approved', username: MOCK_USER });

  await post('/__mock/install?game=mock-1', {});
  const sync = async (received: string[]) =>
    parseInstallRequests(await post('/api/v1/console/sync', { jobs: [], received }));
  const [install] = await sync([]);
  const detail = parseGameDetail(await (await get('/api/v1/games/mock-1')).json());
  expect(install).toMatchObject({ gameId: 'mock-1', addonIds: [detail.addons[0]?.id] });
  expect(await sync([install?.id ?? ''])).toEqual([]);
  const file = await (await get(detail.addons[0]?.downloadPath ?? '')).arrayBuffer();
  expect(file.byteLength).toBe(detail.addons[0]?.sizeBytes);
});

it('provoca los fallos del escenario', async () => {
  await set({ network: 'unauthorized' });
  expect((await get('/api/v1/games')).status).toBe(401);
  await set({ network: 'offline' });
  await expect(get('/api/v1/games')).rejects.toThrow();
  await set({ network: 'ok', download: 'missing' });
  expect((await get('/api/v1/games/mock-1/download')).status).toBe(404);
  await set({ download: 'cut' });
  await expect((await get('/api/v1/games/mock-1/download')).arrayBuffer()).rejects.toThrow();
});
