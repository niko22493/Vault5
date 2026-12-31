/**
 * Validadores sin dependencias: se ejecutan también en el runtime de la consola,
 * que no tiene `Proxy` ni arrays tipados, así que no se puede dar por hecho que
 * una librería de esquemas funcione allí.
 */
import {
  INTEGRITY_STATES,
  PLATFORMS,
  type Discover,
  type GameDetail,
  type GameSummary,
  type GenreCount,
  type HealthInfo,
  type Page,
  type PairResult,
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
    platform: oneOf(fields, 'platform', PLATFORMS, path),
    sizeBytes: fields.sizeBytes === null ? null : count(fields, 'sizeBytes', path),
    coverPath: fields.coverPath === null ? null : serverPath(fields, 'coverPath', path),
    backdropPath: optional(serverPath, fields, 'backdropPath', path),
    description: optional(string, fields, 'description', path) ?? '',
    genres: optional(strings, fields, 'genres', path) ?? [],
    year: optional(count, fields, 'year', path),
    score: optional(count, fields, 'score', path),
    integrity: oneOf(fields, 'integrity', INTEGRITY_STATES, path),
    addedAt: string(fields, 'addedAt', path),
  };
}

function sha256Of(fields: Fields, path: string): string {
  const value = string(fields, 'sha256', path);
  if (!/^[0-9a-f]{64}$/.test(value)) {
    throw new ContractError(`${path}.sha256`, 'un SHA-256 en hexadecimal');
  }
  return value;
}

export function parseGameDetail(value: unknown): GameDetail {
  const fields = object(value, 'game');
  return {
    ...parseGameSummary(value),
    developer: optional(string, fields, 'developer', 'game'),
    screenshots: optional(serverPaths, fields, 'screenshots', 'game') ?? [],
    notes: string(fields, 'notes', 'game'),
    fileName: string(fields, 'fileName', 'game'),
    sha256: fields.sha256 === null ? null : sha256Of(fields, 'game'),
    downloadPath: serverPath(fields, 'downloadPath', 'game'),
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
    sha256: sha256Of(fields, 'update'),
    downloadPath: serverPath(fields, 'downloadPath', 'update'),
  };
}

export function parsePairResult(value: unknown): PairResult {
  const fields = object(value, 'pair');
  return {
    token: string(fields, 'token', 'pair'),
    deviceName: string(fields, 'deviceName', 'pair'),
  };
}
