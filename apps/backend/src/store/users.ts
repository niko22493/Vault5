import { randomUUID } from 'node:crypto';
import { hashToken, newToken } from '../crypto.ts';
import type { Database, Row } from './database.ts';

export type UserRole = 'admin' | 'user';

export interface User {
  id: string;
  username: string;
  role: UserRole;
  createdAt: string;
  /** Edad máxima de los juegos que ve; null si no tiene límite. */
  maxAge: number | null;
}

/**
 * Cuenta con la que se mira el catálogo, o null si se ve entero. Solo se limita a los usuarios: un
 * administrador podría quitarse el límite.
 */
export type Viewer = Pick<User, 'id' | 'maxAge'> | null;

export const viewerOf = (user: User | null): Viewer => (user?.role === 'user' ? user : null);

const toUser = (row: Row): User => ({
  id: row.id as string,
  username: row.username as string,
  role: row.role as UserRole,
  createdAt: row.created_at as string,
  maxAge: row.max_age as number | null,
});

/** Cuentas, con sus sesiones, permisos y favoritos. */
export class UserStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  list(): User[] {
    return this.db.all('SELECT * FROM users ORDER BY username').map(toUser);
  }

  get(id: string): User | null {
    const row = this.db.get('SELECT * FROM users WHERE id = ?', id);
    return row ? toUser(row) : null;
  }

  find(username: string): (User & { passwordHash: string }) | null {
    const row = this.db.get('SELECT * FROM users WHERE username = ?', username);
    return row ? { ...toUser(row), passwordHash: row.password_hash as string } : null;
  }

  countAdmins(): number {
    return Number(this.db.get("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'")?.n ?? 0);
  }

  create(username: string, passwordHash: string, role: UserRole): User {
    const id = randomUUID();
    this.db.run(
      'INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)',
      id,
      username,
      passwordHash,
      role,
      new Date().toISOString(),
    );
    return this.get(id) as User;
  }

  /** Cambiar la contraseña cierra las sesiones abiertas; las consolas siguen conectadas. */
  update(
    id: string,
    changes: { passwordHash?: string; role?: UserRole; maxAge?: number | null },
  ): void {
    if (changes.role) this.db.run('UPDATE users SET role = ? WHERE id = ?', changes.role, id);
    if (changes.maxAge !== undefined) {
      this.db.run('UPDATE users SET max_age = ? WHERE id = ?', changes.maxAge, id);
    }
    if (changes.passwordHash) {
      this.db.run('UPDATE users SET password_hash = ? WHERE id = ?', changes.passwordHash, id);
      this.db.run('DELETE FROM sessions WHERE user_id = ?', id);
    }
  }

  /** Borra también sus sesiones y sus consolas. */
  delete(id: string): boolean {
    return this.db.run('DELETE FROM users WHERE id = ?', id) > 0;
  }

  hiddenGames(userId: string): string[] {
    return this.db
      .all('SELECT game_id FROM hidden_games WHERE user_id = ?', userId)
      .map((row) => row.game_id as string);
  }

  setHiddenGames(userId: string, gameIds: string[]): void {
    this.db.transaction(() => {
      this.db.run('DELETE FROM hidden_games WHERE user_id = ?', userId);
      this.db.run(
        `INSERT INTO hidden_games (user_id, game_id)
         SELECT ?, id FROM games WHERE id IN (SELECT value FROM json_each(?))`,
        userId,
        JSON.stringify(gameIds),
      );
    });
  }

  /** A diferencia de `setHiddenGames`, no cambia los demás juegos. */
  hideGames(userId: string, gameIds: string[]): void {
    this.db.run(
      `INSERT OR IGNORE INTO hidden_games (user_id, game_id)
       SELECT ?, id FROM games WHERE id IN (SELECT value FROM json_each(?))`,
      userId,
      JSON.stringify(gameIds),
    );
  }

  showGames(userId: string, gameIds: string[]): void {
    this.db.run(
      `DELETE FROM hidden_games
       WHERE user_id = ? AND game_id IN (SELECT value FROM json_each(?))`,
      userId,
      JSON.stringify(gameIds),
    );
  }

  /** Con el último marcado primero. Si entre varias consolas hay más de `limit`, no salen los antiguos. */
  favorites(userId: string, limit: number): string[] {
    return this.db
      .all(
        'SELECT game_id FROM favorites WHERE user_id = ? ORDER BY position DESC LIMIT ?',
        userId,
        limit,
      )
      .map((row) => row.game_id as string);
  }

  /** `add` va del más antiguo al más reciente. Los juegos que ya no existen se ignoran. */
  changeFavorites(userId: string, { add, remove }: { add: string[]; remove: string[] }): void {
    this.db.transaction(() => {
      for (const id of remove) {
        this.db.run('DELETE FROM favorites WHERE user_id = ? AND game_id = ?', userId, id);
      }
      for (const id of add) {
        this.db.run(
          `INSERT OR IGNORE INTO favorites (user_id, game_id, position)
           SELECT ?, id, (SELECT COALESCE(MAX(position), 0) + 1 FROM favorites WHERE user_id = ?)
           FROM games WHERE id = ?`,
          userId,
          userId,
          id,
        );
      }
    });
  }

  createSession(userId: string, lifetimeMs: number): string {
    const token = newToken();
    this.db.run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
    this.db.run(
      'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
      hashToken(token),
      userId,
      Date.now() + lifetimeMs,
    );
    return token;
  }

  sessionUser(token: string): User | null {
    const row = this.db.get(
      `SELECT users.* FROM sessions JOIN users ON users.id = sessions.user_id
       WHERE token_hash = ? AND expires_at > ?`,
      hashToken(token),
      Date.now(),
    );
    return row ? toUser(row) : null;
  }

  deleteSession(token: string): void {
    this.db.run('DELETE FROM sessions WHERE token_hash = ?', hashToken(token));
  }
}
