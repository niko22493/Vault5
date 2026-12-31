import type { ConsoleAccess, LoginRequest, LoginRequestState } from '@vault5/contracts';
import type { FastifyRequest } from 'fastify';
import type { Config } from './config.ts';
import { newCode, newToken, verifyPassword, type SecretBox } from './crypto.ts';
import { ApiError } from './errors.ts';
import type { Store, User } from './store.ts';
import { t } from './i18n.ts';

const WINDOW_MS = 60_000;
const MAX_FAILURES = 10;
const REQUEST_TTL_MS = 10 * 60_000;
const MAX_REQUESTS = 100;
const SESSION_MS = 12 * 60 * 60_000;

/** Frena la fuerza bruta contra contraseñas y códigos: cuenta solo los intentos fallidos. */
export class FailureLimiter {
  private readonly failures = new Map<string, { count: number; resetAt: number }>();

  assertAllowed(key: string): void {
    const entry = this.failures.get(key);
    if (entry && entry.resetAt > Date.now() && entry.count >= MAX_FAILURES) {
      throw new ApiError(429, 'RATE_LIMITED', t`Demasiados intentos fallidos. Espera un minuto.`);
    }
  }

  fail(key: string): void {
    const now = Date.now();
    for (const [id, entry] of this.failures) if (entry.resetAt <= now) this.failures.delete(id);
    const entry = this.failures.get(key) ?? { count: 0, resetAt: now + WINDOW_MS };
    entry.count += 1;
    this.failures.set(key, entry);
  }
}

interface PendingRequest {
  id: string;
  code: string;
  deviceName: string;
  expires: number;
  /** Quién la aprobó, false si se rechazó, o null si nadie ha respondido. */
  answer: User | false | null;
}

/**
 * Entrada con QR: la consola pide un código, lo enseña y pregunta con su secreto si alguien lo ha
 * aprobado desde una sesión del panel. Así no hay que escribir la contraseña con el mando.
 */
export class LoginRequests {
  private readonly requests: PendingRequest[] = [];

  create(deviceName: string): LoginRequest {
    this.prune();
    if (this.requests.length >= MAX_REQUESTS) {
      throw new ApiError(
        429,
        'RATE_LIMITED',
        t`Hay demasiadas consolas esperando. Espera un poco.`,
      );
    }
    const [id, code] = [newToken(), newCode()];
    this.requests.push({
      id,
      code,
      deviceName,
      expires: Date.now() + REQUEST_TTL_MS,
      answer: null,
    });
    return { id, code, path: `/admin/#entrar/${code}`, expiresIn: REQUEST_TTL_MS / 1000 };
  }

  find(code: string): PendingRequest | null {
    this.prune();
    const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
    return this.requests.find((request) => request.code === clean && !request.answer) ?? null;
  }

  /** La respuesta se entrega una sola vez. */
  claim(id: string, grant: (user: User, deviceName: string) => ConsoleAccess): LoginRequestState {
    this.prune();
    const index = this.requests.findIndex((request) => request.id === id);
    const request = this.requests[index];
    if (!request) return { status: 'denied' };
    if (request.answer === null) return { status: 'pending' };
    this.requests.splice(index, 1);
    if (request.answer === false) return { status: 'denied' };
    return { status: 'approved', ...grant(request.answer, request.deviceName) };
  }

  private prune(): void {
    for (let index = this.requests.length - 1; index >= 0; index -= 1) {
      if ((this.requests[index]?.expires ?? 0) <= Date.now()) this.requests.splice(index, 1);
    }
  }
}

export type Principal =
  | { kind: 'session'; user: User; token: string }
  /** Sin cuenta si se emparejó antes de que las hubiera. */
  | { kind: 'console'; user: User | null; deviceId: string };

export class Authenticator {
  readonly limiter = new FailureLimiter();
  private readonly store: Store;

  constructor(store: Store) {
    this.store = store;
  }

  /** Comprueba usuario y contraseña. El mensaje no dice cuál de los dos falla. */
  async login(ip: string, username: string, password: string): Promise<User> {
    this.limiter.assertAllowed(ip);
    const user = this.store.findUser(username);
    if (!(await verifyPassword(password, user?.passwordHash ?? null)) || !user) {
      this.limiter.fail(ip);
      throw new ApiError(401, 'INVALID_LOGIN', t`El usuario o la contraseña no son correctos.`);
    }
    return user;
  }

  startSession(user: User): string {
    return this.store.createSession(user.id, SESSION_MS);
  }

  /** Una sesión abierta en el navegador o una consola conectada. */
  identify(request: FastifyRequest): Principal {
    this.limiter.assertAllowed(request.ip);
    const token = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
    if (token !== undefined) {
      const user = this.store.sessionUser(token);
      if (user) return { kind: 'session', user, token };
      const device = this.store.touchDevice(token);
      if (device) return { kind: 'console', user: device.user, deviceId: device.id };
      this.limiter.fail(request.ip);
    }
    throw new ApiError(401, 'UNAUTHORIZED', t`Inicia sesión para continuar.`);
  }

  requireSession(request: FastifyRequest): { user: User; token: string } {
    const principal = this.identify(request);
    if (principal.kind === 'session') return principal;
    throw new ApiError(403, 'FORBIDDEN', t`Esto se hace desde el navegador, no desde la consola.`);
  }

  requireAdmin(request: FastifyRequest): User {
    const principal = this.identify(request);
    if (principal.kind === 'session' && principal.user.role === 'admin') return principal.user;
    throw new ApiError(403, 'FORBIDDEN', t`Esta acción necesita una cuenta de administrador.`);
  }
}

/**
 * Crea o actualiza el administrador de las variables de entorno. Solo actúa cuando cambian: así se
 * puede cambiar la contraseña en el panel, y recuperar el acceso poniendo otra en la configuración.
 */
export function ensureAdmin(
  store: Store,
  box: SecretBox,
  config: Config,
  hash: (password: string) => string,
): void {
  const { adminUser, adminPassword } = config;
  if (adminPassword === null) {
    if (store.countAdmins() > 0) return;
    throw new Error(
      t`Falta VAULT5_ADMIN_PASSWORD: la contraseña del administrador, de al menos 8 caracteres.`,
    );
  }
  const mark = box.sign(JSON.stringify(['admin', adminUser, adminPassword]));
  if (store.getSetting('admin-env') === mark && store.countAdmins() > 0) return;
  const passwordHash = hash(adminPassword);
  store.transaction(() => {
    const existing = store.findUser(adminUser);
    if (existing) store.updateUser(existing.id, { passwordHash, role: 'admin' });
    const { id } = existing ?? store.createUser(adminUser, passwordHash, 'admin');
    store.adoptDevices(id);
    store.setSetting('admin-env', mark);
  });
}
