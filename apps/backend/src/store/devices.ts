import { randomUUID } from 'node:crypto';
import type { ConsoleCheck, ConsoleInfo } from '@vault5/contracts';
import { hashToken, newToken } from '../crypto.ts';
import { type Database, fromJson } from './database.ts';
import type { User, UserStore } from './users.ts';

/** Tras este tiempo sin abrir la tienda, volver a abrirla es otra visita. */
const VISIT_GAP_MS = 4 * 60 * 60 * 1000;

export interface Device {
  id: string;
  name: string;
  /** null en las consolas emparejadas antes de que hubiera cuentas. */
  username: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  /** Lo último que contó de sí misma, o null si su tienda es anterior a la 0.13. */
  info: ConsoleInfo | null;
  /** El último diagnóstico que envió. */
  report: ConsoleReport | null;
}

export interface ConsoleReport {
  at: string;
  checks: ConsoleCheck[];
}

/** Consolas emparejadas. */
export class DeviceStore {
  private readonly db: Database;
  private readonly users: UserStore;

  constructor(db: Database, users: UserStore) {
    this.db = db;
    this.users = users;
  }

  list(): Device[] {
    return this.db
      .all(
        `SELECT devices.*, users.username FROM devices LEFT JOIN users ON users.id = devices.user_id
       ORDER BY devices.created_at DESC`,
      )
      .map((row) => ({
        id: row.id as string,
        name: row.name as string,
        username: row.username as string | null,
        createdAt: row.created_at as string,
        lastSeenAt: row.last_seen_at as string | null,
        info: fromJson<ConsoleInfo>(row.info),
        report: fromJson<ConsoleReport>(row.report),
      }));
  }

  /** Se guarda para poder verlo con la tienda cerrada. */
  setInfo(id: string, info: ConsoleInfo): void {
    this.db.run('UPDATE devices SET info = ? WHERE id = ?', JSON.stringify(info), id);
  }

  setReport(id: string, checks: ConsoleCheck[]): void {
    const report: ConsoleReport = { at: new Date().toISOString(), checks };
    this.db.run('UPDATE devices SET report = ? WHERE id = ?', JSON.stringify(report), id);
  }

  get(id: string): { user: User | null } | null {
    const row = this.db.get('SELECT user_id FROM devices WHERE id = ?', id);
    if (!row) return null;
    return { user: row.user_id === null ? null : this.users.get(row.user_id as string) };
  }

  /** El token solo se conoce en este momento: en la base de datos queda su resumen. */
  create(name: string, userId: string): string {
    const token = newToken();
    this.db.run(
      'INSERT INTO devices (id, name, token_hash, created_at, user_id) VALUES (?, ?, ?, ?, ?)',
      randomUUID(),
      name,
      hashToken(token),
      new Date().toISOString(),
      userId,
    );
    return token;
  }

  /** Consola a la que pertenece el token. Anota el último uso, como mucho una vez por minuto. */
  touch(token: string): { id: string; user: User | null } | null {
    const row = this.db.get(
      'SELECT id, user_id, last_seen_at FROM devices WHERE token_hash = ?',
      hashToken(token),
    );
    if (!row) return null;
    const lastSeen = row.last_seen_at === null ? 0 : Date.parse(row.last_seen_at as string);
    if (Date.now() - lastSeen > 60_000) {
      this.db.run(
        'UPDATE devices SET last_seen_at = ? WHERE id = ?',
        new Date().toISOString(),
        row.id as string,
      );
    }
    // Empieza otra visita: lo nuevo es lo que ha llegado desde la anterior.
    if (lastSeen > 0 && Date.now() - lastSeen > VISIT_GAP_MS) {
      this.db.run(
        'UPDATE devices SET news_since = ? WHERE id = ?',
        row.last_seen_at as string,
        row.id as string,
      );
    }
    const user = row.user_id === null ? null : this.users.get(row.user_id as string);
    return { id: row.id as string, user };
  }

  /** Cuándo terminó la visita anterior de una consola, o null si es la primera. */
  newsSince(deviceId: string): string | null {
    const row = this.db.get('SELECT news_since FROM devices WHERE id = ?', deviceId);
    return (row?.news_since as string | null | undefined) ?? null;
  }

  /** Las consolas emparejadas antes de que hubiera cuentas pasan a ser de este usuario. */
  adopt(userId: string): void {
    this.db.run('UPDATE devices SET user_id = ? WHERE user_id IS NULL', userId);
  }

  delete(id: string): boolean {
    return this.db.run('DELETE FROM devices WHERE id = ?', id) > 0;
  }
}
