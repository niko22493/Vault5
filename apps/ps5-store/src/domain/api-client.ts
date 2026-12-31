import {
  API_VERSION,
  parseDiscover,
  parseGameDetail,
  parseGamePage,
  parseGenres,
  parseHealth,
  parsePairResult,
  parseStoreUpdate,
  type Discover,
  type GameDetail,
  type GameSort,
  type GameSummary,
  type GenreCount,
  type HealthInfo,
  type Page,
  type Platform,
  type StoreUpdate,
} from '@vault5/contracts';
import type { HttpOptions, HttpResponse } from '@ps5-react/core';
import { AppError, errorForStatus } from './errors.ts';

export type HttpRequest = (url: string, options?: HttpOptions) => Promise<HttpResponse>;

export interface CatalogQuery {
  search: string;
  platform: Platform | null;
  genre: string | null;
  /** Solo estos juegos; null para todos. */
  ids: string[] | null;
  sort: GameSort;
  page: number;
}

export const PAGE_SIZE = 30;

async function send(request: HttpRequest, url: string, options: HttpOptions = {}) {
  try {
    return await request(url, options);
  } catch {
    throw new AppError(
      'NETWORK',
      'No se puede conectar con el servidor. Comprueba que está encendido y en la misma red.',
    );
  }
}

async function parse<T>(response: HttpResponse, parser: (value: unknown) => T): Promise<T> {
  try {
    return parser(await response.json());
  } catch {
    throw new AppError('BAD_RESPONSE', 'Hay algo en esa dirección, pero no es un servidor Vault5.');
  }
}

/** Comprueba que en la dirección hay un servidor Vault5 compatible. No necesita token. */
export async function checkServer(request: HttpRequest, baseUrl: string): Promise<HealthInfo> {
  const response = await send(request, `${baseUrl}/api/v1/health`);
  if (response.status >= 500) throw errorForStatus(response.status);
  const health = await parse(response, parseHealth);
  if (health.apiVersion !== API_VERSION) {
    const older = health.apiVersion < API_VERSION ? 'el servidor' : 'la aplicación de la consola';
    throw new AppError('INCOMPATIBLE', `Las versiones no son compatibles. Actualiza ${older}.`);
  }
  return health;
}

/** Cambia un código de un solo uso por el token de esta consola. */
export async function pairConsole(
  request: HttpRequest,
  baseUrl: string,
  code: string,
  deviceName: string,
): Promise<string> {
  const response = await send(request, `${baseUrl}/api/v1/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, deviceName }),
  });
  if (response.status === 401 || response.status === 400) {
    throw new AppError('INVALID_CODE', 'El código no es válido o ha caducado. Genera otro.');
  }
  if (response.status === 429) {
    throw new AppError('INVALID_CODE', 'Demasiados intentos. Espera un minuto y vuelve a probar.');
  }
  if (!response.ok) throw errorForStatus(response.status);
  return (await parse(response, parsePairResult)).token;
}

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
      ...(query.search === '' ? [] : [`q=${encodeURIComponent(query.search)}`]),
      ...(query.platform === null ? [] : [`platform=${query.platform}`]),
      ...(query.genre === null ? [] : [`genre=${encodeURIComponent(query.genre)}`]),
      ...(query.ids === null ? [] : [`ids=${query.ids.map(encodeURIComponent).join(',')}`]),
    ];
    return this.get(`/api/v1/games?${params.join('&')}`, parseGamePage);
  }

  game(id: string): Promise<GameDetail> {
    return this.get(`/api/v1/games/${encodeURIComponent(id)}`, parseGameDetail);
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
    const response = await send(this.request, url, { headers: this.authHeaders });
    if (response.status === 404) {
      throw new AppError(
        'INCOMPATIBLE',
        'Este servidor es anterior a la 0.4.0 y no ofrece actualizaciones. Actualízalo primero.',
      );
    }
    if (response.status === 502) {
      throw new AppError('SERVER', 'El servidor no ha podido consultar las versiones en GitHub.');
    }
    if (!response.ok) throw errorForStatus(response.status);
    return parse(response, parseStoreUpdate);
  }

  private async get<T>(path: string, parser: (value: unknown) => T): Promise<T> {
    const response = await send(this.request, this.url(path), { headers: this.authHeaders });
    if (!response.ok) throw errorForStatus(response.status);
    return parse(response, parser);
  }
}
