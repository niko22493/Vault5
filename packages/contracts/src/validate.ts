/**
 * Validadores sin dependencias: se ejecutan también en el runtime de la consola,
 * que no tiene `Proxy` ni arrays tipados, así que no se puede dar por hecho que
 * una librería de esquemas funcione allí.
 */
import {
  ADDON_KINDS,
  GAME_FORMATS,
  INTEGRITY_STATES,
  PLATFORMS,
  type Addon,
  type ConsoleAccess,
  type Discover,
  type DiscoveryReply,
  type GameDetail,
  type GameFiles,
  type GameSummary,
  type GenreCount,
  type HealthInfo,
  type InstallRequest,
  type LoginRequest,
  type LoginRequestState,
  type Page,
  type StoreUpdate,
} from './types.ts';

export class ContractError extends Error {
  readonly path: string;

  constructor(path: string, expected: string) {
    super(`Respuesta no válida del servidor: se esperaba ${expected} en «${path}»`);
    this.name = 'ContractError';
    this.path = path;
  }
}

type Fields = Record<string, unknown>;

function object(value: unknown, path: string): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ContractError(path, 'un objeto');
  }
  return value as Fields;
}

function string(fields: Fields, key: string, path: string): string {
  const value = fields[key];
  if (typeof value !== 'string') throw new ContractError(`${path}.${key}`, 'texto');
  return value;
}

function nullableString(fields: Fields, key: string, path: string): string | null {
  return fields[key] === null ? null : string(fields, key, path);
}

function count(fields: Fields, key: string, path: string): number {
  const value = fields[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new ContractError(`${path}.${key}`, 'un entero positivo');
  }
  return value;
}

function ratio(fields: Fields, key: string, path: string): number {
  const value = fields[key];
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new ContractError(`${path}.${key}`, 'una proporción');
  }
  return value;
}

function oneOf<T extends string>(
  fields: Fields,
  key: string,
  options: readonly T[],
  path: string,
): T {
  const value = fields[key];
  const match = options.find((option) => option === value);
  if (match === undefined) throw new ContractError(`${path}.${key}`, options.join(' | '));
  return match;
}

/** Solo rutas del propio servidor: evita que una respuesta desvíe el token a otro host. */
function serverPath(fields: Fields, key: string, path: string): string {
  const value = string(fields, key, path);
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) {
    throw new ContractError(`${path}.${key}`, 'una ruta relativa al servidor');
  }
  return value;
}

/** Lee un campo añadido después de la 0.1: un servidor anterior no lo envía. */
function optional<T>(
  read: (fields: Fields, key: string, path: string) => T,
  fields: Fields,
  key: string,
  path: string,
): T | null {
  return fields[key] === undefined || fields[key] === null ? null : read(fields, key, path);
}

function list<T>(value: unknown, path: string, parse: (item: unknown, path: string) => T): T[] {
  if (!Array.isArray(value)) throw new ContractError(path, 'una lista');
  return value.map((item, index) => parse(item, `${path}[${index}]`));
}

const strings = (fields: Fields, key: string, path: string): string[] =>
  list(fields[key], `${path}.${key}`, (value, at) => string({ value }, 'value', at));

const serverPaths = (fields: Fields, key: string, path: string): string[] =>
  list(fields[key], `${path}.${key}`, (value, at) => serverPath({ value }, 'value', at));

export function parseHealth(value: unknown): HealthInfo {
  const fields = object(value, 'health');
  return {
    status: oneOf(fields, 'status', ['ok'], 'health'),
    name: string(fields, 'name', 'health'),
    version: string(fields, 'version', 'health'),
    apiVersion: count(fields, 'apiVersion', 'health'),
  };
}

export function parseGameSummary(value: unknown, path = 'game'): GameSummary {
  const fields = object(value, path);
  return {
    id: string(fields, 'id', path),
    title: string(fields, 'title', path),
    titleId: nullableString(fields, 'titleId', path),
    contentId: nullableString(fields, 'contentId', path),
    version: nullableString(fields, 'version', path),
    newestVersion: optional(string, fields, 'newestVersion', path),
    platform: oneOf(fields, 'platform', PLATFORMS, path),
    // Un servidor anterior a la 0.10 solo tiene paquetes.
    format: fields.format === undefined ? 'pkg' : oneOf(fields, 'format', GAME_FORMATS, path),
    sizeBytes: fields.sizeBytes === null ? null : count(fields, 'sizeBytes', path),
    coverPath: fields.coverPath === null ? null : serverPath(fields, 'coverPath', path),
    coverRatio: optional(ratio, fields, 'coverRatio', path),
    backdropPath: optional(serverPath, fields, 'backdropPath', path),
    description: optional(string, fields, 'description', path) ?? '',
    genres: optional(strings, fields, 'genres', path) ?? [],
    year: optional(count, fields, 'year', path),
    score: optional(count, fields, 'score', path),
    integrity: oneOf(fields, 'integrity', INTEGRITY_STATES, path),
    addedAt: string(fields, 'addedAt', path),
  };
}

function sha256(fields: Fields, key: string, path: string): string {
  const value = string(fields, key, path);
  if (!/^[0-9a-f]{64}$/.test(value)) {
    throw new ContractError(`${path}.${key}`, 'un SHA-256 en hexadecimal');
  }
  return value;
}

function parseAddon(value: unknown, path: string): Addon {
  const fields = object(value, path);
  return {
    id: string(fields, 'id', path),
    kind: oneOf(fields, 'kind', ADDON_KINDS, path),
    title: string(fields, 'title', path),
    version: nullableString(fields, 'version', path),
    sizeBytes: fields.sizeBytes === null ? null : count(fields, 'sizeBytes', path),
    // Un servidor anterior a la 0.11 solo verifica los juegos.
    sha256: optional(sha256, fields, 'sha256', path),
    integrity:
      fields.integrity === undefined
        ? 'unverified'
        : oneOf(fields, 'integrity', INTEGRITY_STATES, path),
    minFirmware: optional(string, fields, 'minFirmware', path),
    downloadPath: serverPath(fields, 'downloadPath', path),
    livePath: optional(serverPath, fields, 'livePath', path),
  };
}

export function parseGameDetail(value: unknown): GameDetail {
  const fields = object(value, 'game');
  return {
    ...parseGameSummary(value),
    developer: optional(string, fields, 'developer', 'game'),
    minFirmware: optional(string, fields, 'minFirmware', 'game'),
    screenshots: optional(serverPaths, fields, 'screenshots', 'game') ?? [],
    trailerPath: optional(serverPath, fields, 'trailerPath', 'game'),
    notes: string(fields, 'notes', 'game'),
    fileName: string(fields, 'fileName', 'game'),
    sha256: fields.sha256 === null ? null : sha256(fields, 'sha256', 'game'),
    downloadPath: serverPath(fields, 'downloadPath', 'game'),
    livePath: optional(serverPath, fields, 'livePath', 'game'),
    // Un servidor anterior a la 0.5 no los envía.
    addons: fields.addons === undefined ? [] : list(fields.addons, 'game.addons', parseAddon),
  };
}

/** Ruta que se puede escribir en la consola sin salir de la carpeta del juego. */
function relativePath(fields: Fields, key: string, path: string): string {
  const value = string(fields, key, path);
  const parts = value.split('/');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\\]/.test(value) || parts.some((part) => ['', '.', '..'].includes(part))) {
    throw new ContractError(`${path}.${key}`, 'una ruta relativa');
  }
  return value;
}

export function parseGameFiles(value: unknown): GameFiles {
  const fields = object(value, 'files');
  const name = relativePath(fields, 'name', 'files');
  if (name.includes('/')) throw new ContractError('files.name', 'un nombre');
  return {
    name,
    total: count(fields, 'total', 'files'),
    files: list(fields.files, 'files', (item, path) => {
      const file = object(item, path);
      return {
        path: relativePath(file, 'path', path),
        sizeBytes: count(file, 'sizeBytes', path),
      };
    }),
  };
}

export function parseGamePage(value: unknown): Page<GameSummary> {
  const fields = object(value, 'page');
  return {
    items: list(fields.items, 'items', parseGameSummary),
    page: count(fields, 'page', 'page'),
    pageSize: count(fields, 'pageSize', 'page'),
    total: count(fields, 'total', 'page'),
    totalPages: count(fields, 'totalPages', 'page'),
  };
}

export function parseDiscover(value: unknown): Discover {
  const fields = object(value, 'discover');
  return {
    featured: list(fields.featured, 'featured', parseGameSummary),
    rows: list(fields.rows, 'rows', (item, path) => {
      const row = object(item, path);
      return {
        id: string(row, 'id', path),
        title: string(row, 'title', path),
        items: list(row.items, `${path}.items`, parseGameSummary),
      };
    }),
  };
}

/** Los juegos parecidos a otro, primero el que más. */
export const parseSimilarGames = (value: unknown): GameSummary[] =>
  list(object(value, 'similar').items, 'items', parseGameSummary);

export function parseGenres(value: unknown): GenreCount[] {
  return list(value, 'genres', (item, path) => {
    const fields = object(item, path);
    return { name: string(fields, 'name', path), count: count(fields, 'count', path) };
  });
}

/** null si no hay ninguna versión publicada o el servidor no las busca. */
export function parseStoreUpdate(value: unknown): StoreUpdate | null {
  const { update } = object(value, 'store');
  if (update === null) return null;
  const fields = object(update, 'update');
  const version = string(fields, 'version', 'update');
  // Acaba en una ruta de la consola y se compara por números.
  if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(version)) {
    throw new ContractError('update.version', 'una versión como 1.2.3');
  }
  return {
    version,
    notes: strings(fields, 'notes', 'update'),
    sizeBytes: count(fields, 'sizeBytes', 'update'),
    sha256: sha256(fields, 'sha256', 'update'),
    downloadPath: serverPath(fields, 'downloadPath', 'update'),
  };
}

export function parseConsoleAccess(value: unknown): ConsoleAccess {
  const fields = object(value, 'access');
  return {
    token: string(fields, 'token', 'access'),
    username: string(fields, 'username', 'access'),
  };
}

export function parseLoginRequest(value: unknown): LoginRequest {
  const fields = object(value, 'request');
  return {
    id: string(fields, 'id', 'request'),
    code: string(fields, 'code', 'request'),
    path: serverPath(fields, 'path', 'request'),
    expiresIn: count(fields, 'expiresIn', 'request'),
  };
}

export function parseLoginRequestState(value: unknown): LoginRequestState {
  const fields = object(value, 'request');
  const status = oneOf(fields, 'status', ['pending', 'denied', 'approved'] as const, 'request');
  return status === 'approved' ? { status, ...parseConsoleAccess(value) } : { status };
}

/** null si lo que ha respondido en la red no es un servidor Vault5. */
export function parseDiscoveryReply(text: string): DiscoveryReply | null {
  try {
    const fields = object(JSON.parse(text), 'reply');
    const port = count(fields, 'port', 'reply');
    if (fields.vault5 !== 1 || port < 1 || port > 65535) return null;
    const name = string(fields, 'name', 'reply').slice(0, 60);
    return { name, version: string(fields, 'version', 'reply').slice(0, 20), port };
  } catch {
    return null;
  }
}

/** Los favoritos de la cuenta, con el último marcado primero. */
export const parseFavoriteIds = (value: unknown): string[] =>
  strings(object(value, 'favorites'), 'ids', 'favorites');

export function parseInstallRequests(value: unknown): InstallRequest[] {
  return list(object(value, 'sync').installs, 'installs', (item, path) => {
    const fields = object(item, path);
    return {
      id: string(fields, 'id', path),
      gameId: string(fields, 'gameId', path),
      game: fields.game === true,
      addonIds: strings(fields, 'addonIds', path),
    };
  });
}
