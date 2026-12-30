/**
 * Validadores sin dependencias: se ejecutan también en el runtime de la consola,
 * que no tiene `Proxy` ni arrays tipados, así que no se puede dar por hecho que
 * una librería de esquemas funcione allí.
 */
import {
  INTEGRITY_STATES,
  PLATFORMS,
  type GameDetail,
  type GameSummary,
  type HealthInfo,
  type Page,
  type PairResult,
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
    integrity: oneOf(fields, 'integrity', INTEGRITY_STATES, path),
    addedAt: string(fields, 'addedAt', path),
  };
}

export function parseGameDetail(value: unknown): GameDetail {
  const fields = object(value, 'game');
  const sha256 = nullableString(fields, 'sha256', 'game');
  if (sha256 !== null && !/^[0-9a-f]{64}$/.test(sha256)) {
    throw new ContractError('game.sha256', 'un SHA-256 en hexadecimal');
  }
  return {
    ...parseGameSummary(value),
    notes: string(fields, 'notes', 'game'),
    fileName: string(fields, 'fileName', 'game'),
    sha256,
    downloadPath: serverPath(fields, 'downloadPath', 'game'),
  };
}

export function parseGamePage(value: unknown): Page<GameSummary> {
  const fields = object(value, 'page');
  if (!Array.isArray(fields.items)) throw new ContractError('page.items', 'una lista');
  return {
    items: fields.items.map((item, index) => parseGameSummary(item, `items[${index}]`)),
    page: count(fields, 'page', 'page'),
    pageSize: count(fields, 'pageSize', 'page'),
    total: count(fields, 'total', 'page'),
    totalPages: count(fields, 'totalPages', 'page'),
  };
}

export function parsePairResult(value: unknown): PairResult {
  const fields = object(value, 'pair');
  return {
    token: string(fields, 'token', 'pair'),
    deviceName: string(fields, 'deviceName', 'pair'),
  };
}
