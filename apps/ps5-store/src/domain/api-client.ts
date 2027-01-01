import {
  API_VERSION,
  parseDiscover,
  parseFavoriteIds,
  parseGameDetail,
  parseGameFiles,
  parseGamePage,
  parseGenres,
  parseHealth,
  parseConsoleAccess,
  parseInstallRequests,
  parseLoginRequest,
  parseLoginRequestState,
  parseSimilarGames,
  parseStoreUpdate,
  type ConsoleAccess,
  type ConsoleCheck,
  type ConsoleInfo,
  type ConsoleJob,
  type Discover,
  type GameDetail,
  type GameFiles,
  type GameSort,
  type GameSummary,
  type GenreCount,
  type HealthInfo,
  type InstallRequest,
  type LoginRequest,
  type LoginRequestState,
  type Page,
  type Platform,
  type StoreUpdate,
} from '@vault5/contracts';
import type { HttpOptions, HttpResponse } from '@ps5-react/core';
import { AppError, errorForStatus } from './errors.ts';
import type { FavoriteChanges } from './favorites.ts';
import { language, t } from '../i18n/index.ts';

export type HttpRequest = (url: string, options?: HttpOptions) => Promise<HttpResponse>;

export interface CatalogQuery {
  search: string;
  platform: Platform | null;
  genre: string | null;
  /** Solo estos juegos; null para todos. */
  ids: string[] | null;
  /** Solo los de estos ID de consola; null para todos. */
  titleIds: string[] | null;
  sort: GameSort;
  page: number;
}

export const PAGE_SIZE = 30;
/** Lo más que admite `Http.request`. Las listas de ficheros son largas. */
const MAX_LIST_BYTES = 4 * 1024 * 1024;

async function send(request: HttpRequest, url: string, options: HttpOptions = {}) {
  try {
    return await request(url, options);
  } catch {
    throw new AppError(
      'NETWORK',
      t`No se puede conectar con el servidor. Comprueba que está encendido y en la misma red.`,
    );
  }
}

async function parse<T>(response: HttpResponse, parser: (value: unknown) => T): Promise<T> {
  try {
    return parser(await response.json());
  } catch {
    throw new AppError(
      'BAD_RESPONSE',
      t`Hay algo en esa dirección, pero no es un servidor Vault5.`,
    );
  }
}

/** Comprueba que en la dirección hay un servidor Vault5 compatible. No necesita token. */
export async function checkServer(request: HttpRequest, baseUrl: string): Promise<HealthInfo> {
  const response = await send(request, `${baseUrl}/api/v1/health`);
  if (response.status >= 500) throw errorForStatus(response.status);
  const health = await parse(response, parseHealth);
  if (health.apiVersion !== API_VERSION) {
    throw new AppError(
      'INCOMPATIBLE',
      health.apiVersion < API_VERSION
        ? t`Las versiones no son compatibles. Actualiza el servidor.`
        : t`Las versiones no son compatibles. Actualiza la aplicación de la consola.`,
    );
  }
  return health;
}

/** Las rutas de acceso, que se usan antes de tener un token. */
async function access<T>(
  request: HttpRequest,
  baseUrl: string,
  path: string,
  body: Record<string, string>,
  parser: (value: unknown) => T,
): Promise<T> {
  const response = await send(request, `${baseUrl}/api/v1/console/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (response.status === 401 || response.status === 400) {
    throw new AppError('INVALID_LOGIN', t`El usuario o la contraseña no son correctos.`);
  }
  if (response.status === 429) {
    throw new AppError(
      'INVALID_LOGIN',
      t`Demasiados intentos. Espera un minuto y prueba otra vez.`,
    );
  }
  if (response.status === 404) {
    throw new AppError(
      'INCOMPATIBLE',
      t`Este servidor es anterior a la 0.5.0 y no tiene cuentas. Actualízalo primero.`,
    );
  }
  if (!response.ok) throw errorForStatus(response.status);
  return parse(response, parser);
}

export const loginConsole = (
  request: HttpRequest,
  baseUrl: string,
  credentials: { username: string; password: string; deviceName: string },
): Promise<ConsoleAccess> => access(request, baseUrl, 'login', credentials, parseConsoleAccess);

/** Pide un código que se aprueba desde el navegador de otro aparato. */
export const requestLogin = (
  request: HttpRequest,
  baseUrl: string,
  deviceName: string,
): Promise<LoginRequest> =>
  access(request, baseUrl, 'login-requests', { deviceName }, parseLoginRequest);

export const claimLogin = (
  request: HttpRequest,
  baseUrl: string,
  id: string,
): Promise<LoginRequestState> =>
  access(request, baseUrl, 'login-requests/claim', { id }, parseLoginRequestState);

export class ApiClient {
  readonly baseUrl: string;
  private readonly token: string;
  private readonly request: HttpRequest;

  constructor(request: HttpRequest, baseUrl: string, token: string) {
    this.request = request;
    this.baseUrl = baseUrl;
    this.token = token;
  }

  get authHeaders(): Record<string, string> {
    return { Authorization: `Bearer ${this.token}` };
  }

  url(path: string): string {
    return this.baseUrl + path;
  }

  games(query: CatalogQuery): Promise<Page<GameSummary>> {
    const params = [
      `page=${query.page}`,
      `pageSize=${PAGE_SIZE}`,
      `sort=${query.sort}`,
      ...(query.search.trim() === '' ? [] : [`q=${encodeURIComponent(query.search.trim())}`]),
      ...(query.platform === null ? [] : [`platform=${query.platform}`]),
      ...(query.genre === null ? [] : [`genre=${encodeURIComponent(query.genre)}`]),
      ...(query.ids === null ? [] : [`ids=${query.ids.map(encodeURIComponent).join(',')}`]),
      ...(query.titleIds === null ? [] : [`titleIds=${query.titleIds.join(',')}`]),
    ];
    return this.get(`/api/v1/games?${params.join('&')}`, parseGamePage);
  }

  game(id: string): Promise<GameDetail> {
    return this.get(`/api/v1/games/${encodeURIComponent(id)}`, parseGameDetail);
  }

  /** Juegos parecidos. Un servidor anterior a la 0.14 no los ofrece. */
  async similar(id: string): Promise<GameSummary[]> {
    try {
      return await this.get(`/api/v1/games/${encodeURIComponent(id)}/similar`, parseSimilarGames);
    } catch {
      // Es un extra de la ficha: si no llega, se ve igual sin ellos.
      return [];
    }
  }

  /** Los ficheros de un juego en imagen o carpeta. El servidor los envía por partes. */
  async gameFiles(id: string): Promise<GameFiles> {
    const files: GameFiles['files'] = [];
    for (;;) {
      const path = `/api/v1/games/${encodeURIComponent(id)}/files?from=${files.length}`;
      const part = await this.get(path, parseGameFiles, MAX_LIST_BYTES);
      files.push(...part.files);
      if (files.length >= part.total) return { ...part, files };
      if (part.files.length === 0) {
        throw new AppError('SERVER', t`El servidor no ha enviado todos los ficheros del juego.`);
      }
    }
  }

  discover(): Promise<Discover> {
    return this.get('/api/v1/discover', parseDiscover);
  }

  genres(): Promise<GenreCount[]> {
    return this.get('/api/v1/genres', parseGenres);
  }

  /** Última versión de la tienda. Con `refresh`, el servidor la vuelve a buscar. */
  async storeUpdate(current: string, refresh: boolean): Promise<StoreUpdate | null> {
    const url = this.url(`/api/v1/store/update?current=${current}&refresh=${refresh}`);
    // Las notas de la versión están en varios idiomas.
    const headers = { ...this.authHeaders, 'Accept-Language': language() };
    const response = await send(this.request, url, { headers });
    if (response.status === 404) {
      throw new AppError(
        'INCOMPATIBLE',
        t`Este servidor es anterior a la 0.4.0 y no ofrece actualizaciones. Actualízalo primero.`,
      );
    }
    if (response.status === 502) {
      const { error } = (await response.json().catch(() => ({}))) as { error?: { code?: unknown } };
      throw new AppError(
        'SERVER',
        error?.code === 'UPDATE_PENDING'
          ? t`Hay una versión nueva, pero todavía se está publicando. Prueba dentro de unos minutos.`
          : t`El servidor no ha podido consultar las versiones en GitHub.`,
      );
    }
    if (!response.ok) throw errorForStatus(response.status);
    return parse(response, parseStoreUpdate);
  }

  /**
   * Cuenta cómo van las descargas y recoge lo que se haya pedido instalar desde el panel. `info` solo va
   * cuando ha cambiado; un servidor anterior a la 0.13 la ignora.
   */
  async sync(
    jobs: ConsoleJob[],
    received: string[],
    info: ConsoleInfo | null = null,
  ): Promise<InstallRequest[]> {
    const body = { jobs, received, ...(info ? { info } : {}) };
    return parse(await this.post('/api/v1/console/sync', body), parseInstallRequests);
  }

  /** Cambia los favoritos de la cuenta y los devuelve todos. */
  async favorites(changes: FavoriteChanges): Promise<string[]> {
    return parse(await this.post('/api/v1/favorites', changes), parseFavoriteIds);
  }

  /** Deja el diagnóstico en el panel. */
  async report(checks: ConsoleCheck[]): Promise<void> {
    await this.post('/api/v1/console/report', { checks });
  }

  private async post(path: string, body: object): Promise<HttpResponse> {
    const response = await send(this.request, this.url(path), {
      method: 'POST',
      headers: { ...this.authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw errorForStatus(response.status);
    return response;
  }

  private async get<T>(path: string, parser: (value: unknown) => T, maxBytes?: number): Promise<T> {
    const response = await send(this.request, this.url(path), {
      headers: this.authHeaders,
      ...(maxBytes === undefined ? {} : { maxBytes }),
    });
    if (!response.ok) throw errorForStatus(response.status);
    return parse(response, parser);
  }
}
