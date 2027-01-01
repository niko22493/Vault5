import { t } from '../i18n/index.ts';
export type AppErrorCode =
  | 'NETWORK'
  | 'AUTH'
  | 'NOT_FOUND'
  | 'SERVER'
  | 'BAD_RESPONSE'
  | 'INCOMPATIBLE'
  | 'INVALID_LOGIN'
  | 'NO_PROFILE'
  | 'DEPENDENCY'
  | 'NO_SPACE'
  /** El disco elegido no está conectado. */
  | 'NO_DISK'
  /** Ya hay algo donde iría el juego. */
  | 'ALREADY_THERE'
  /** El juego está en el disco, pero no aparece en la consola. */
  | 'NOT_MOUNTED'
  | 'UNINSTALL_FAILED'
  | 'CHECKSUM'
  | 'INTERRUPTED'
  | 'INSTALLER_UNAVAILABLE'
  | 'INSTALL_FAILED'
  | 'LAUNCH_FAILED'
  /** La consola no quiere instalar mientras descarga. No ha empezado nada. */
  | 'LIVE_REFUSED'
  /** La consola ha empezado, pero la tienda ya no sabe cómo va. */
  | 'LIVE_LOST'
  | 'UNKNOWN';

/** Fallos que suelen resolverse solos: la cola los reintenta sin preguntar. */
const TRANSIENT: AppErrorCode[] = ['NETWORK', 'SERVER'];

/** Error con un mensaje que se puede mostrar tal cual en la tele. */
export class AppError extends Error {
  readonly code: AppErrorCode;

  constructor(code: AppErrorCode, message: string) {
    super(message);
    this.name = 'AppError';
    this.code = code;
  }

  get transient(): boolean {
    return TRANSIENT.includes(this.code);
  }
}

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  return new AppError('UNKNOWN', error instanceof Error ? error.message : String(error));
}

export function errorForStatus(status: number): AppError {
  if (status === 401 || status === 403) {
    return new AppError(
      'AUTH',
      t`El servidor ya no reconoce esta consola. Vuelve a conectarla en Servidores.`,
    );
  }
  if (status === 404) {
    return new AppError('NOT_FOUND', t`El servidor ya no encuentra este juego en su origen.`);
  }
  return new AppError('SERVER', t`El servidor respondió con un error (HTTP ${status}).`);
}
