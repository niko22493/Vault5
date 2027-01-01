import type { Readable } from 'node:stream';
import { t } from '../i18n.ts';

/** Rango de bytes con ambos extremos incluidos, como en HTTP. */
export interface ByteRange {
  start: number;
  end: number;
}

export interface SourceEntry {
  name: string;
  /** Ruta relativa a la raíz del origen, separada por `/`. */
  path: string;
  type: 'file' | 'directory';
  size: number | null;
}

export interface SourceStat {
  size: number | null;
  modifiedAt: number | null;
  /** Identificador de versión que da el propio origen, si existe. */
  etag: string | null;
  /** Falso si el origen solo sabe enviar el fichero completo. */
  rangeable: boolean;
}

/** Punto de extensión: un origen nuevo implementa esto y se añade a `registry.ts`. */
export interface SourceProvider {
  /** Comprueba conexión y credenciales. Devuelve un detalle útil para el panel. */
  check(): Promise<string>;
  list(path: string): Promise<SourceEntry[]>;
  stat(path: string): Promise<SourceStat>;
  /** El stream debe respetar la contrapresión y liberar la conexión al cerrarse. */
  open(path: string, range?: ByteRange): Promise<Readable>;
  /**
   * Para hacer muchas cosas seguidas sin conectar en cada una. Hay que llamar siempre a lo que devuelve,
   * que cierra las conexiones. No existe en los orígenes que no las mantienen.
   */
  hold?(): () => Promise<void>;
}

export type SourceErrorCode =
  | 'UNREACHABLE'
  | 'AUTH'
  | 'NOT_FOUND'
  | 'UNSUPPORTED'
  | 'PROTOCOL'
  | 'INVALID_PATH'
  | 'FORBIDDEN_TARGET';

export class SourceError extends Error {
  readonly code: SourceErrorCode;

  constructor(code: SourceErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SourceError';
    this.code = code;
  }
}

/**
 * Normaliza una ruta relativa. Rechaza `..` y caracteres de control: además de
 * salir de la raíz, un salto de línea permitiría inyectar comandos en FTP.
 */
export function normalizePath(path: string): string {
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(path)) {
    throw new SourceError('INVALID_PATH', t`La ruta contiene caracteres no permitidos.`);
  }
  const parts = path.split('/').filter((part) => part !== '' && part !== '.');
  if (parts.includes('..')) {
    throw new SourceError('INVALID_PATH', t`La ruta no puede salir de la carpeta del origen.`);
  }
  return parts.join('/');
}

export function joinPath(...parts: string[]): string {
  return parts
    .map(normalizePath)
    .filter((part) => part !== '')
    .join('/');
}

const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EPIPE',
]);

export function errorCode(error: unknown): string | null {
  for (let current = error; current instanceof Error; current = current.cause) {
    if ('code' in current && typeof current.code === 'string') return current.code;
  }
  return null;
}

/** Traduce errores de red comunes a todos los protocolos. */
export function toSourceError(error: unknown, target: string): SourceError {
  if (error instanceof SourceError) return error;
  const code = errorCode(error);
  const timedOut = error instanceof Error && /time(d )?out/i.test(`${error.name} ${error.message}`);
  if ((code !== null && NETWORK_CODES.has(code)) || timedOut) {
    return new SourceError('UNREACHABLE', t`No se pudo conectar con ${target}.`, { cause: error });
  }
  const detail = error instanceof Error ? error.message : String(error);
  return new SourceError('PROTOCOL', t`Error de ${target}: ${detail}`, { cause: error });
}
