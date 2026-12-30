import type { FastifyRequest } from 'fastify';
import { newPairingCode, safeEqual } from './crypto.ts';
import { ApiError } from './errors.ts';
import type { Store } from './store.ts';

export type Role = 'admin' | 'console';

const WINDOW_MS = 60_000;
const MAX_FAILURES = 10;
const PAIRING_TTL_MS = 10 * 60_000;

/** Frena la fuerza bruta contra tokens y códigos: cuenta solo los intentos fallidos. */
export class FailureLimiter {
  private readonly failures = new Map<string, { count: number; resetAt: number }>();

  assertAllowed(key: string): void {
    const entry = this.failures.get(key);
    if (entry && entry.resetAt > Date.now() && entry.count >= MAX_FAILURES) {
      throw new ApiError(429, 'RATE_LIMITED', 'Demasiados intentos fallidos. Espera un minuto.');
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

/** Códigos de un solo uso para no tener que escribir un token largo con el mando. */
export class PairingCodes {
  private readonly codes = new Map<string, number>();

  create(): { code: string; expiresAt: string } {
    this.prune();
    const code = newPairingCode();
    const expires = Date.now() + PAIRING_TTL_MS;
    this.codes.set(code, expires);
    return { code, expiresAt: new Date(expires).toISOString() };
  }

  consume(input: string): boolean {
    this.prune();
    return this.codes.delete(input.toUpperCase().replace(/[^A-Z0-9]/g, ''));
  }

  private prune(): void {
    for (const [code, expires] of this.codes) if (expires <= Date.now()) this.codes.delete(code);
  }
}

export class Authenticator {
  readonly limiter = new FailureLimiter();
  private readonly adminToken: string;
  private readonly store: Store;

  constructor(adminToken: string, store: Store) {
    this.adminToken = adminToken;
    this.store = store;
  }

  /** El administrador puede usar también las rutas de consola, pero no al revés. */
  require(request: FastifyRequest, role: Role): void {
    this.limiter.assertAllowed(request.ip);
    const token = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
    if (token !== undefined) {
      if (safeEqual(token, this.adminToken)) return;
      if (this.store.touchDevice(token)) {
        if (role === 'console') return;
        throw new ApiError(403, 'FORBIDDEN', 'Esta acción necesita el token de administrador.');
      }
      this.limiter.fail(request.ip);
    }
    throw new ApiError(401, 'UNAUTHORIZED', 'Falta un token válido.');
  }
}
