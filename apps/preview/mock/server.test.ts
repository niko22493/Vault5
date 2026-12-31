import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import {
  parseDiscover,
  parseGameDetail,
  parseGamePage,
  parseGenres,
  parseHealth,
  parsePairResult,
  parseStoreUpdate,
} from '@vault5/contracts';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { MOCK_PAIRING_CODE, type Scenario } from './scenario.ts';
import { startMockServer, type MockServer } from './server.ts';

let mock: MockServer;
let base: string;
let token = '';

beforeEach(async () => {
  mock = await startMockServer(0);
  base = `http://127.0.0.1:${(mock.server.address() as AddressInfo).port}`;
  await set({ latencyMs: 0, bytesPerSecond: 1e9 });
  const body = JSON.stringify({ code: MOCK_PAIRING_CODE, deviceName: 'Test' });
  const paired = await fetch(`${base}/api/v1/pair`, { method: 'POST', body });
  ({ token } = parsePairResult(await paired.json()));
});
afterEach(() => {
  mock.server.closeAllConnections();
  mock.server.close();
});

const set = (changes: Partial<Scenario>) =>
  fetch(`${base}/__mock/scenario`, { method: 'PUT', body: JSON.stringify(changes) });
const get = (path: string, headers = {}) =>
  fetch(base + path, { headers: { authorization: `Bearer ${token}`, ...headers } });

it('cumple el mismo contrato que el backend', async () => {
  expect(parseHealth(await (await get('/api/v1/health')).json()).status).toBe('ok');
  const page = parseGamePage(await (await get('/api/v1/games?platform=ps5&pageSize=5')).json());
  expect(page.items).toHaveLength(5);
  const detail = parseGameDetail(await (await get(`/api/v1/games/${page.items[0]?.id}`)).json());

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

it('ofrece Descubrir, géneros, favoritos e imágenes', async () => {
  const read = async (path: string): Promise<unknown> => (await get(path)).json();
  const { featured, rows } = parseDiscover(await read('/api/v1/discover'));
  expect(featured).toHaveLength(5);
  expect(rows.map(({ id }) => id)).toContain('rated');
  const [genre] = parseGenres(await read('/api/v1/genres'));
  const query = `genre=${encodeURIComponent(genre?.name ?? '')}`;
  expect(parseGamePage(await read(`/api/v1/games?${query}`)).total).toBe(genre?.count);
  expect(parseGamePage(await read('/api/v1/games?ids=mock-1,mock-2')).total).toBe(2);

  const { screenshots } = parseGameDetail(await read(`/api/v1/games/${featured[0]?.id}`));
  const image = await fetch(base + screenshots[0]);
  expect(image.headers.get('content-type')).toBe('image/svg+xml');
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
