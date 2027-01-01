/**
 * Servidor simulado: responde como el backend real y permite provocar fallos.
 * El panel cambia el escenario con PUT /__mock/scenario.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  API_VERSION,
  type ConsoleJob,
  type Discover,
  type GameDetail,
  type GameSummary,
  type GenreCount,
  type InstallRequest,
  type Page,
  type StoreUpdate,
} from '@vault5/contracts';
import { VERSION } from '../../ps5-store/src/version.ts';
import { sceneSvg } from './art.ts';
import { GAMES, SCREENSHOTS, filesOf, hasInfo, type MockGame } from './games.ts';
import {
  DEFAULT_SCENARIO,
  MOCK_LOGIN_CODE,
  MOCK_PASSWORD,
  MOCK_PORT,
  MOCK_TOKEN,
  MOCK_UPDATE_VERSION,
  MOCK_USER,
  type Scenario,
} from './scenario.ts';

const CHUNK = Buffer.alloc(64 * 1024, 'vault5');
/** Punto en el que se corta la conexión con el escenario `cut`. */
const CUT_AT = 0.4;
/** Dibujado para la vista previa: no es de ningún juego. */
const TRAILER = new URL('./trailer.mp4', import.meta.url);
const hashes = new Map<string, string>();
const UPDATE_BYTES = 42_000_000;

/** El contenido es CHUNK repetido; así cualquier rango se genera sin guardar nada. */
function* content(start: number, end: number): Generator<Buffer> {
  for (let position = start; position < end;) {
    const offset = position % CHUNK.length;
    const length = Math.min(CHUNK.length - offset, end - position);
    yield CHUNK.subarray(offset, offset + length);
    position += length;
  }
}

export function hashOf(size: number): string {
  const key = String(size);
  const known = hashes.get(key);
  if (known) return known;
  const hash = createHash('sha256');
  for (const chunk of content(0, size)) hash.update(chunk);
  const digest = hash.digest('hex');
  hashes.set(key, digest);
  return digest;
}

/** Casi todas cuadradas, como en PlayStation Store; alguna vertical, para ver también ese caso. */
const coverSize = (index: number) => ({ width: 800, height: index % 9 === 4 ? 1200 : 800 });

const toSummary = (game: MockGame): GameSummary => ({
  id: game.id,
  title: game.title,
  titleId: game.titleId,
  contentId: game.contentId,
  version: game.version,
  newestVersion: game.addons.find(({ kind }) => kind === 'update')?.version ?? game.version,
  platform: game.platform,
  format: game.format,
  sizeBytes: game.sizeBytes,
  integrity: game.integrity,
  addedAt: game.addedAt,
  // Uno de cada nueve va sin carátula, para ver también ese caso.
  coverPath: GAMES.indexOf(game) % 9 === 8 ? null : `/api/v1/games/${game.id}/cover?exp=0&sig=mock`,
  coverRatio: coverSize(GAMES.indexOf(game)).width / coverSize(GAMES.indexOf(game)).height,
  backdropPath: hasInfo(GAMES.indexOf(game)) ? mediaPath(game, 0) : null,
  description: game.description,
  genres: game.genres,
  year: game.year,
  score: game.score,
});

/** El plano 0 es el fondo y los demás, las capturas. */
const mediaPath = (game: MockGame, shot: number) =>
  `/api/v1/games/${game.id}/media/${shot}?exp=0&sig=mock`;

/** El de verdad, o uno que no coincide con el escenario `corrupt`. */
function announcedHash(size: number, scenario: Scenario): string {
  const hash = hashOf(size);
  if (scenario.download !== 'corrupt') return hash;
  return hash.replace(/^./, (first) => (first === '0' ? '1' : '0'));
}

const storeUpdate = (scenario: Scenario): StoreUpdate => ({
  version: MOCK_UPDATE_VERSION,
  notes: ['La tienda se actualiza desde la propia consola', 'Los paquetes se publican en GitHub'],
  sizeBytes: UPDATE_BYTES,
  sha256: announcedHash(UPDATE_BYTES, scenario),
  downloadPath: `/api/v1/store/package/${MOCK_UPDATE_VERSION}`,
});

function toDetail(game: MockGame, scenario: Scenario): GameDetail {
  return {
    ...toSummary(game),
    developer: game.developer,
    screenshots: hasInfo(GAMES.indexOf(game))
      ? Array.from({ length: SCREENSHOTS }, (_, shot) => mediaPath(game, shot + 1))
      : [],
    trailerPath: hasInfo(GAMES.indexOf(game))
      ? `/api/v1/games/${game.id}/trailer?exp=0&sig=mock`
      : null,
    minFirmware: game.minFirmware,
    notes: game.notes,
    fileName: game.fileName,
    sha256: announcedHash(game.sizeBytes ?? 0, scenario),
    downloadPath: `/api/v1/games/${game.id}/download`,
    livePath: game.format === 'pkg' ? `/api/v1/live/0/mock/${game.id}.pkg` : null,
    addons: game.addons.map((addon) => ({
      ...addon,
      sha256: announcedHash(addon.sizeBytes ?? 0, scenario),
    })),
  };
}

function list(params: URLSearchParams, scenario: Scenario): Page<GameSummary> {
  const plain = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const search = plain(params.get('q') ?? '');
  const platform = params.get('platform');
  const genre = params.get('genre');
  const ids = params.get('ids')?.split(',');
  const titleIds = params.get('titleIds')?.split(',');
  const sort = params.get('sort') ?? 'title';
  const page = Number(params.get('page') ?? 1);
  const pageSize = Number(params.get('pageSize') ?? 30);
  const matches =
    scenario.catalog === 'empty'
      ? []
      : GAMES.filter(
          (game) =>
            (platform === null || game.platform === platform) &&
            (genre === null || game.genres.includes(genre)) &&
            (ids === undefined || ids.includes(game.id)) &&
            (titleIds === undefined || titleIds.includes(game.titleId ?? '')) &&
            plain(`${game.title} ${game.titleId}`).includes(search),
        );
  matches.sort((a, b) =>
    sort === 'size'
      ? (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0)
      : sort === 'recent'
        ? b.addedAt.localeCompare(a.addedAt)
        : sort === 'score'
          ? (b.score ?? 0) - (a.score ?? 0)
          : a.title.localeCompare(b.title, 'es'),
  );
  return {
    items: matches.slice((page - 1) * pageSize, page * pageSize).map(toSummary),
    page,
    pageSize,
    total: matches.length,
    totalPages: Math.max(1, Math.ceil(matches.length / pageSize)),
  };
}

function genres(): GenreCount[] {
  const counts = new Map<string, number>();
  for (const name of GAMES.flatMap((game) => game.genres)) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es'));
}

function discover(scenario: Scenario): Discover {
  const top = (query: string) => list(new URLSearchParams(`${query}&pageSize=12`), scenario).items;
  const recent = top('sort=recent');
  const rows = [
    { id: 'new', title: 'Nuevo desde tu última visita', items: recent.slice(0, 4) },
    { id: 'recent', title: 'Añadidos recientemente', items: recent },
    {
      id: 'collection:familia',
      title: 'Para jugar en familia',
      items: GAMES.filter((_game, index) => index % 8 === 2).map(toSummary),
    },
    { id: 'picks', title: 'Quizá te guste', items: top('sort=size') },
    { id: 'rated', title: 'Mejor valorados', items: top('sort=score') },
    ...genres()
      .slice(0, 3)
      .map(({ name }) => ({
        id: `genre:${name}`,
        title: name,
        items: top(`genre=${encodeURIComponent(name)}`),
      })),
  ];
  return {
    featured: recent.filter((game) => game.backdropPath !== null).slice(0, 5),
    rows: rows.filter(({ items }) => items.length > 0),
  };
}

/** Los que comparten más géneros. El de verdad mira más cosas. */
function similar(game: MockGame): GameSummary[] {
  const shared = (other: MockGame) => other.genres.filter((name) => game.genres.includes(name));
  return GAMES.filter((other) => other !== game && shared(other).length > 0)
    .sort((a, b) => shared(b).length - shared(a).length)
    .slice(0, 12)
    .map(toSummary);
}

async function sendTrailer(
  request: IncomingMessage,
  response: ServerResponse,
  viaServer: boolean,
  scenario: Scenario,
): Promise<void> {
  const { trailer } = scenario;
  if (trailer === 'broken' || (trailer === 'blocked' && !viaServer)) {
    return fail(response, 502, 'STORE_UNREACHABLE', 'PlayStation Store no responde.');
  }
  const video = await readFile(TRAILER);
  const [, from = '0', to] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '') ?? [];
  const end = to ? Math.min(Number(to) + 1, video.length) : video.length;
  response
    .writeHead(request.headers.range ? 206 : 200, {
      'content-type': 'video/mp4',
      'content-length': end - Number(from),
      'content-range': `bytes ${from}-${end - 1}/${video.length}`,
      'accept-ranges': 'bytes',
    })
    .end(video.subarray(Number(from), end));
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  let text = '';
  for await (const chunk of request) text += chunk;
  return JSON.parse(text || '{}') as Record<string, unknown>;
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}
const fail = (response: ServerResponse, status: number, code: string, message: string) =>
  json(response, status, { error: { code, message } });

/** Espera a que el cliente lea, o a que se desconecte. */
function drained(response: ServerResponse): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      response.off('drain', finish);
      response.off('close', finish);
      resolve();
    };
    response.on('drain', finish);
    response.on('close', finish);
  });
}

async function sendContent(
  request: IncomingMessage,
  response: ServerResponse,
  size: number,
  scenario: () => Scenario,
): Promise<void> {
  // La consola pide trozos con principio y fin; la preview web, solo el principio.
  const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '') ?? [];
  const start = Number(from ?? 0);
  const end = to ? Math.min(Number(to) + 1, size) : size;
  response.writeHead(request.headers.range ? 206 : 200, {
    'content-type': 'application/octet-stream',
    'content-length': end - start,
    'content-range': `bytes ${start}-${end - 1}/${size}`,
    'accept-ranges': 'bytes',
  });
  const startedAt = performance.now();
  let position = start;
  for (const chunk of content(start, end)) {
    if (response.destroyed) return;
    // El corte se repite en cada intento, un poco más adelante, como una red inestable.
    if (scenario().download === 'cut' && position - start > (end - start) * CUT_AT) {
      response.destroy();
      return;
    }
    if (!response.write(chunk)) await drained(response);
    position += chunk.length;
    // Se espera solo si va adelantado: en Windows un temporizador dura al menos unos 15 ms.
    const due = ((position - start) / scenario().bytesPerSecond) * 1000;
    const ahead = due - (performance.now() - startedAt);
    if (ahead > 1) await sleep(ahead);
  }
  response.end();
}

export interface MockServer {
  server: Server;
  scenario: Scenario;
  /** Estado de la última petición de acceso con código. */
  login: 'pending' | 'approved' | 'denied';
  /** Pedidas desde el panel y sin recoger por la consola. */
  installs: InstallRequest[];
  /** Lo último que contó la consola. */
  jobs: ConsoleJob[];
  /** Los de la cuenta, con el último marcado primero. */
  favorites: string[];
}

export function createMockServer(): MockServer {
  const mock = {
    scenario: { ...DEFAULT_SCENARIO },
    login: 'pending',
    installs: [],
    jobs: [],
    favorites: [],
  } as unknown as MockServer;
  const access = { token: MOCK_TOKEN, username: MOCK_USER };

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const { origin } = request.headers;
    // Solo páginas locales: es una herramienta de desarrollo.
    if (origin && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
      response.setHeader('access-control-allow-origin', origin);
      response.setHeader('access-control-allow-headers', 'authorization, content-type, range');
      response.setHeader('access-control-allow-methods', 'GET, POST, PUT');
    }
    if (request.method === 'OPTIONS') return void response.writeHead(204).end();

    const url = new URL(request.url ?? '/', 'http://mock');
    const { pathname } = url;
    if (pathname === '/__mock/scenario') {
      if (request.method === 'PUT') Object.assign(mock.scenario, await readJson(request));
      return json(response, 200, mock.scenario);
    }
    if (pathname === '/__mock/login') {
      mock.login = (await readJson(request)).approve === true ? 'approved' : 'denied';
      return json(response, 200, { login: mock.login });
    }
    if (pathname === '/__mock/install') {
      const game = GAMES.find(({ id }) => id === url.searchParams.get('game'));
      if (!game) return fail(response, 404, 'NOT_FOUND', 'El juego no existe.');
      mock.installs.push({
        id: `pedido-${Date.now()}`,
        gameId: game.id,
        game: true,
        addonIds: game.addons.slice(0, 1).map(({ id }) => id),
      });
      return json(response, 202, {});
    }

    const { latencyMs, network } = mock.scenario;
    await sleep(latencyMs);
    if (network === 'offline') return void response.destroy();
    if (network === 'error500') {
      return fail(response, 500, 'INTERNAL', 'Error interno del servidor.');
    }
    if (pathname === '/api/v1/health') {
      return json(response, 200, {
        status: 'ok',
        name: 'Servidor simulado',
        version: VERSION,
        apiVersion: API_VERSION,
      });
    }
    if (pathname === '/api/v1/console/login') {
      const { username, password } = await readJson(request);
      if (username !== MOCK_USER || password !== MOCK_PASSWORD) {
        return fail(response, 401, 'INVALID_LOGIN', 'El usuario o la contraseña no son correctos.');
      }
      return json(response, 200, access);
    }
    if (pathname === '/api/v1/console/login-requests') {
      mock.login = 'pending';
      return json(response, 201, {
        id: 'peticion-simulada',
        code: MOCK_LOGIN_CODE,
        path: `/admin/#entrar/${MOCK_LOGIN_CODE}`,
        expiresIn: 600,
      });
    }
    if (pathname === '/api/v1/console/login-requests/claim') {
      const approved = mock.login === 'approved' ? access : {};
      return json(response, 200, { status: mock.login, ...approved });
    }

    const [, id, resource, shot] =
      /^\/api\/v1\/games\/([^/]+)(?:\/(\w+)(?:\/(.+))?)?$/.exec(pathname) ?? [];
    const index = GAMES.findIndex((game) => game.id === id);
    const game = GAMES[index];
    if (game && (resource === 'cover' || resource === 'media')) {
      return void response
        .writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'max-age=3600' })
        .end(
          resource === 'cover'
            ? sceneSvg(index, 0, coverSize(index).width, coverSize(index).height, game.title)
            : sceneSvg(index, Number(shot), 1920, 1080),
        );
    }
    if (game && resource === 'trailer') {
      const viaServer = url.searchParams.get('via') === 'server';
      return sendTrailer(request, response, viaServer, mock.scenario);
    }
    if (network === 'unauthorized' || request.headers.authorization !== `Bearer ${MOCK_TOKEN}`) {
      return fail(response, 401, 'UNAUTHORIZED', 'Falta un token válido.');
    }
    if (pathname === '/api/v1/games') {
      return json(response, 200, list(url.searchParams, mock.scenario));
    }
    if (pathname === '/api/v1/console/sync') {
      const { jobs, received } = await readJson(request);
      mock.jobs = jobs as ConsoleJob[];
      mock.installs = mock.installs.filter(({ id }) => !(received as string[]).includes(id));
      return json(response, 200, { installs: mock.installs });
    }
    if (pathname === '/api/v1/favorites') {
      const { add, remove } = (await readJson(request)) as Record<'add' | 'remove', string[]>;
      const added = add.filter((id) => !mock.favorites.includes(id)).reverse();
      mock.favorites = [...added, ...mock.favorites].filter((id) => !remove.includes(id));
      return json(response, 200, { ids: mock.favorites });
    }
    if (pathname === '/api/v1/console/report') return void response.writeHead(204).end();
    const addon = GAMES.flatMap(({ addons }) => addons).find(
      ({ downloadPath }) => downloadPath === pathname,
    );
    if (addon) return sendContent(request, response, addon.sizeBytes ?? 0, () => mock.scenario);
    if (pathname === '/api/v1/genres') return json(response, 200, genres());
    if (pathname === '/api/v1/discover') return json(response, 200, discover(mock.scenario));
    if (pathname === '/api/v1/store/update') {
      const { update } = mock.scenario;
      if (update === 'error') {
        return fail(response, 502, 'UPDATE_UNAVAILABLE', 'No se pudo consultar GitHub.');
      }
      return json(response, 200, {
        update: update === 'available' ? storeUpdate(mock.scenario) : null,
      });
    }
    if (pathname === storeUpdate(mock.scenario).downloadPath) {
      return sendContent(request, response, UPDATE_BYTES, () => mock.scenario);
    }
    if (!game) return fail(response, 404, 'NOT_FOUND', 'El juego no existe.');
    if (resource === undefined) return json(response, 200, toDetail(game, mock.scenario));
    if (resource === 'similar') return json(response, 200, { items: similar(game) });
    if (mock.scenario.download === 'missing') {
      return fail(response, 404, 'SOURCE_NOT_FOUND', 'El fichero ya no está en el origen.');
    }
    if (resource === 'files') {
      const all = filesOf(game);
      if (shot === undefined) return json(response, 200, all);
      const file = all.files.find(({ path }) => path === decodeURIComponent(shot));
      if (!file) return fail(response, 404, 'NOT_FOUND', 'El fichero no existe.');
      return sendContent(request, response, file.sizeBytes, () => mock.scenario);
    }
    if (game.format !== 'pkg') return fail(response, 409, 'NOT_A_PACKAGE', 'No es un paquete.');
    return sendContent(request, response, game.sizeBytes ?? 0, () => mock.scenario);
  };

  mock.server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      console.error('[mock]', error);
      response.destroy();
    });
  });
  return mock;
}

export function startMockServer(port = MOCK_PORT): Promise<MockServer> {
  const mock = createMockServer();
  return new Promise((resolve, reject) => {
    mock.server.once('error', reject);
    mock.server.listen(port, '127.0.0.1', () => resolve(mock));
  });
}
