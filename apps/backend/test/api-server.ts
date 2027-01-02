/** Lo común a las pruebas de la API: un servidor de verdad con orígenes y PlayStation Store simulados. */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConsoleAccess, parseGameDetail, parseGamePage } from '@vault5/contracts';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { type App, createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import type { GameInfo } from '../src/game-info.ts';
import { fakePackage, PNG } from './fixtures.ts';

/** Con el equipo cargado, el segundo que espera vitest no basta. */
export const waitFor = <T>(check: () => T | Promise<T>) => vi.waitFor(check, { timeout: 10_000 });

export const PASSWORD = 'contraseña de prueba';

export const env = {
  VAULT5_ADMIN_USER: 'nadie',
  VAULT5_ADMIN_PASSWORD: PASSWORD,
  VAULT5_SECRET_KEY: 'clave-de-prueba-0123456789abcdefghij',
  VAULT5_CORS_ORIGINS: 'http://localhost:5173',
  LOG_LEVEL: 'silent',
};

export const pkg = fakePackage({ TITLE: 'Juego de prueba', APP_VER: '01.00' }, 50_000);

export const pkgHash = createHash('sha256').update(pkg).digest('hex');

export let root: string;

export let app: App;

/** Sesión del administrador. Sobrevive a un reinicio porque se guarda en la base de datos. */
export let admin: string;

export const image = { mime: 'image/png', data: PNG };

export const info: GameInfo = {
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

export const TRAILER = 'https://vulcan.dl.playstation.net/ap/trailer.mp4';

const remote = (name: string) => ({ ...image, url: `${SONY}/${name}.png?w=720` });

export const storeInfo: GameInfo = {
  ...info,
  cover: remote('cover'),
  backdrop: remote('fondo'),
  screenshots: [remote('a'), remote('b')],
  trailer: TRAILER,
};

export const VIDEO = Buffer.from('vídeo de mentira para las pruebas');

/** PlayStation Store para las imágenes y los vídeos. Con `down`, no contesta. */
export const sony = { down: false, requests: [] as string[] };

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

/** Solo lo crea: para usarlo en las pruebas, `restart`. */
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

/** Sustituye al que haya, que tiene que estar cerrado. */
export function restart(extraEnv: Record<string, string> = {}): void {
  app = start(extraEnv);
}

export async function signIn(): Promise<void> {
  admin = await login('nadie', PASSWORD);
}

/** Un servidor nuevo para cada prueba, con una biblioteca de dos paquetes. */
export function withServer(): void {
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'vault5-api-'));
    await mkdir(join(root, 'library/sub'), { recursive: true });
    await writeFile(join(root, 'library/uno.pkg'), pkg);
    await writeFile(join(root, 'library/sub/Otro CUSA00002 v2.00.pkg'), Buffer.alloc(500, 1));
    await writeFile(join(root, 'library/leeme.txt'), 'no es un paquete');
    restart();
    await signIn();
  });
  afterEach(async () => {
    await app.server.close();
    await rm(root, { recursive: true, force: true });
  });
}

export type Method = 'GET' | 'HEAD' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' | 'OPTIONS';

export const call = (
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

export async function login(username: string, password: string): Promise<string> {
  const response = await call('POST', '/login', { token: null, body: { username, password } });
  return response.json<{ token: string }>().token;
}

export async function scanLibrary(): Promise<string> {
  const source = await call('POST', '/admin/sources', {
    body: { name: 'Disco', kind: 'local', config: {} },
  });
  const { id } = source.json<{ id: string }>();
  expect((await call('POST', `/admin/sources/${id}/scan`)).statusCode).toBe(202);
  await waitFor(() => expect(app.jobs.list()[0]?.state).toBe('completed'));
  return id;
}

export async function firstGame(search = 'prueba', token = admin) {
  const page = parseGamePage((await call('GET', `/games?q=${search}`, { token })).json());
  const summary = page.items[0];
  if (!summary) throw new Error('El catálogo está vacío');
  return parseGameDetail((await call('GET', `/games/${summary.id}`, { token })).json());
}

export async function connectConsole(username = 'nadie', password = PASSWORD): Promise<string> {
  const body = { username, password, deviceName: 'Salón' };
  return parseConsoleAccess((await call('POST', '/console/login', { token: null, body })).json())
    .token;
}
