import type { ApiErrorBody } from '@vault5/contracts';
import { z } from 'zod';
import { SourceError, type SourceErrorCode } from './providers/types.ts';
import { t } from './i18n.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  /** `cause` solo aparece en el registro del servidor. */
  constructor(status: number, code: string, message: string, cause?: unknown) {
    super(message, { cause });
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export const notFound = (what: string) => new ApiError(404, 'NOT_FOUND', t`${what} no existe.`);

const SOURCE_STATUS: Record<SourceErrorCode, number> = {
  UNREACHABLE: 502,
  AUTH: 502,
  PROTOCOL: 502,
  NOT_FOUND: 404,
  UNSUPPORTED: 400,
  INVALID_PATH: 400,
  FORBIDDEN_TARGET: 400,
};

/** Respuesta para el cliente, o null si el error es interno y no debe mostrarse. */
export function describeError(error: unknown): { status: number; body: ApiErrorBody } | null {
  const describe = (status: number, code: string, message: string) => ({
    status,
    body: { error: { code, message } },
  });
  if (error instanceof ApiError) return describe(error.status, error.code, error.message);
  if (error instanceof SourceError) {
    return describe(SOURCE_STATUS[error.code], `SOURCE_${error.code}`, error.message);
  }
  if (error instanceof z.ZodError) {
    return describe(400, 'INVALID_INPUT', z.prettifyError(error));
  }
  // Errores propios de Fastify: JSON mal formado, cuerpo demasiado grande…
  if (error instanceof Error && 'statusCode' in error) {
    const status = Number(error.statusCode);
    if (status >= 400 && status < 500) return describe(status, 'BAD_REQUEST', error.message);
  }
  return null;
}
