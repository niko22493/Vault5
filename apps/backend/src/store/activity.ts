import type { SQLInputValue } from 'node:sqlite';
import type { Page } from '@vault5/contracts';
import type { Database } from './database.ts';

/** Lo más antiguo se olvida para que la base de datos no crezca sin fin. */
const MAX_ENTRIES = 5000;

/** Una instalación que terminó en una consola, bien o mal. */
export interface ActivityEntry {
  id: number;
  at: string;
  /** La cuenta con la que estaba conectada la consola. */
  username: string | null;
  deviceId: string;
  device: string;
  /** null si el juego ya no está en la biblioteca. */
  gameId: string | null;
  title: string;
  /** Por qué falló, o null si se instaló. */
  failure: string | null;
}

export interface ActivityQuery {
  /** Solo lo que falló. */
  failed: boolean;
  deviceId: string | null;
  username: string | null;
  page: number;
  pageSize: number;
}

/** Historial de lo que se instala en las consolas. */
export class ActivityStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  add(entry: Omit<ActivityEntry, 'id' | 'at'>): void {
    this.db.run(
      `INSERT INTO activity (at, username, device_id, device, game_id, title, failure)
       VALUES (?, ?, ?, ?, (SELECT id FROM games WHERE id = ?), ?, ?)`,
      new Date().toISOString(),
      entry.username,
      entry.deviceId,
      entry.device,
      entry.gameId,
      entry.title,
      entry.failure,
    );
    this.db.run(
      `DELETE FROM activity
       WHERE id <= (SELECT id FROM activity ORDER BY id DESC LIMIT 1 OFFSET ?)`,
      MAX_ENTRIES,
    );
  }

  /** De lo más reciente a lo más antiguo. */
  list({ failed, deviceId, username, page, pageSize }: ActivityQuery): Page<ActivityEntry> {
    const filters: [string, SQLInputValue][] = [];
    if (deviceId !== null) filters.push(['device_id = ?', deviceId]);
    if (username !== null) filters.push(['username = ?', username]);
    const where = [failed ? 'failure IS NOT NULL' : '1', ...filters.map(([sql]) => sql)];
    const params = filters.map(([, value]) => value);
    const from = `FROM activity WHERE ${where.join(' AND ')}`;
    const total = Number(this.db.get(`SELECT COUNT(*) AS n ${from}`, ...params)?.n ?? 0);
    const rows = this.db.all(
      `SELECT * ${from} ORDER BY id DESC LIMIT ? OFFSET ?`,
      ...params,
      pageSize,
      (page - 1) * pageSize,
    );
    return {
      items: rows.map((row) => ({
        id: row.id as number,
        at: row.at as string,
        username: row.username as string | null,
        deviceId: row.device_id as string,
        device: row.device as string,
        gameId: row.game_id as string | null,
        title: row.title as string,
        failure: row.failure as string | null,
      })),
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  /** Las consolas y las cuentas que salen en él, aunque ya no existan. */
  people(): { devices: { id: string; name: string }[]; usernames: string[] } {
    return {
      devices: this.db
        .all(
          `SELECT device_id AS id, device AS name FROM activity
           GROUP BY device_id ORDER BY device COLLATE NOCASE`,
        )
        .map((row) => ({ id: row.id as string, name: row.name as string })),
      usernames: this.db
        .all(
          `SELECT DISTINCT username FROM activity
           WHERE username IS NOT NULL ORDER BY username COLLATE NOCASE`,
        )
        .map((row) => row.username as string),
    };
  }

  clear(): void {
    this.db.run('DELETE FROM activity');
  }
}
