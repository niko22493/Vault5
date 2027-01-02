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
const MAX_REQUESTS_PER_IP = 20;
const SESSION_MS = 12 * 60 * 60_000;

interface Failures {
  count: number;
  resetAt: number;
}

/** Frena la fuerza bruta contra contraseñas y códigos: cuenta solo los intentos fallidos. */
export class FailureLimiter {
  private readonly failures = new Map<string, Failures>();

  assertAllowed(key: string): void {
    const entry = this.failures.get(key);
    if (entry && entry.resetAt > Date.now() && entry.count >= MAX_FAILURES) {
      throw new ApiError(429, 'RATE_LIMITED', t`Demasiados intentos fallidos. Espera un minuto.`);
    }
  }

  fail(key: string): Failures {
    const now = Date.now();
    for (const [id, entry] of this.failures) if (entry.resetAt <= now) this.failures.delete(id);
    const entry = this.failures.get(key) ?? { count: 0, resetAt: now + WINDOW_MS };
    entry.count += 1;
    this.failures.set(key, entry);
    return entry;
  }

  /**
   * Cuenta el intento antes de comprobarlo y lo descuenta si acierta. Al revés, muchos a la vez pasarían
   * todos antes de que se anotara el primer fallo.
   */
  async attempt<T>(key: string, work: () => Promise<T>): Promise<T> {
    this.assertAllowed(key);
    const entry = this.fail(key);
    const result = await work();
    entry.count -= 1;
    return result;
  }
}

interface PendingRequest {
  id: string;
  ip: string;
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

  /** Si hay demasiadas se olvida la más antigua: rechazar las nuevas dejaría fuera a todo el mundo. */
  create(ip: string, deviceName: string): LoginRequest {
    this.prune();
    const same = this.requests.filter((request) => request.ip === ip);
    const oldest =
      same.length >= MAX_REQUESTS_PER_IP
        ? same[0]
        : this.requests.length >= MAX_REQUESTS
          ? this.requests[0]
          : undefined;
    if (oldest) this.requests.splice(this.requests.indexOf(oldest), 1);
    const [id, code] = [newToken(), newCode()];
    this.requests.push({
      id,
      ip,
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
    return this.requests.find(({ code: own, answer }) => own === clean && answer === null) ?? null;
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
    return this.limiter.attempt(ip, async () => {
      const user = this.store.users.find(username);
      if (!(await verifyPassword(password, user?.passwordHash ?? null)) || !user) {
        throw new ApiError(401, 'INVALID_LOGIN', t`El usuario o la contraseña no son correctos.`);
      }
      return user;
    });
  }

  startSession(user: User): string {
    return this.store.users.createSession(user.id, SESSION_MS);
  }

  /**
   * Una sesión abierta en el navegador o una consola conectada. Un token que no vale no cuenta como intento
   * fallido: tiene 256 bits, así que no se puede adivinar, y tras un proxy o Docker todos comparten
   * dirección. Una pestaña con la sesión caducada dejaría fuera a los demás.
   */
  identify(request: FastifyRequest): Principal {
    const token = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
    if (token !== undefined) {
      const user = this.store.users.sessionUser(token);
      if (user) return { kind: 'session', user, token };
      const device = this.store.devices.touch(token);
      if (device) return { kind: 'console', user: device.user, deviceId: device.id };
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
    if (store.users.countAdmins() > 0) return;
    throw new Error(
      t`Falta VAULT5_ADMIN_PASSWORD: la contraseña del administrador, de al menos 8 caracteres.`,
    );
  }
  const mark = box.sign(JSON.stringify(['admin', adminUser, adminPassword]));
  if (store.settings.get('admin-env') === mark && store.users.countAdmins() > 0) return;
  const passwordHash = hash(adminPassword);
  store.transaction(() => {
    const existing = store.users.find(adminUser);
    if (existing) store.users.update(existing.id, { passwordHash, role: 'admin' });
    const { id } = existing ?? store.users.create(adminUser, passwordHash, 'admin');
    store.devices.adopt(id);
    store.settings.set('admin-env', mark);
  });
}
