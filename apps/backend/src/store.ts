import { randomUUID } from 'node:crypto';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { GameSort, IntegrityState, Page, Platform } from '@vault5/contracts';
import { hashToken, newToken, type SecretBox } from './crypto.ts';
import { providerFor, type SourceKind } from './providers/registry.ts';

/** Cada elemento lleva la base de datos a la versión siguiente. Nunca se edita uno publicado. */
const MIGRATIONS = [
  `CREATE TABLE sources (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     kind TEXT NOT NULL,
     config TEXT NOT NULL,
     secrets TEXT,
     created_at TEXT NOT NULL
   ) STRICT;
   CREATE TABLE games (
     id TEXT PRIMARY KEY,
     source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
     path TEXT NOT NULL,
     title TEXT NOT NULL,
     title_id TEXT,
     content_id TEXT,
     version TEXT,
     platform TEXT NOT NULL,
     size_bytes INTEGER,
     notes TEXT NOT NULL DEFAULT '',
     sha256 TEXT,
     integrity TEXT NOT NULL DEFAULT 'unverified',
     added_at TEXT NOT NULL,
     UNIQUE (source_id, path)
   ) STRICT;
   CREATE INDEX games_title ON games (title COLLATE NOCASE);
   CREATE TABLE covers (
     game_id TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
     mime TEXT NOT NULL,
     data BLOB NOT NULL,
     updated_at INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE devices (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     token_hash TEXT NOT NULL UNIQUE,
     created_at TEXT NOT NULL,
     last_seen_at TEXT
   ) STRICT;`,
];

export interface Source {
  id: string;
  name: string;
  kind: SourceKind;
  /** Configuración completa, con los secretos ya descifrados. No debe salir de la API. */
  config: Record<string, unknown>;
  createdAt: string;
}

export interface Game {
  id: string;
  sourceId: string;
  path: string;
  title: string;
  titleId: string | null;
  contentId: string | null;
  version: string | null;
  platform: Platform;
  sizeBytes: number | null;
  notes: string;
  sha256: string | null;
  integrity: IntegrityState;
  addedAt: string;
  coverUpdatedAt: number | null;
}

export type NewGame = Pick<Game, 'sourceId' | 'path' | 'title' | 'platform'> &
  Partial<Pick<Game, 'titleId' | 'contentId' | 'version' | 'sizeBytes' | 'notes' | 'sha256'>>;

export type GameChanges = Partial<Omit<Game, 'id' | 'sourceId' | 'addedAt' | 'coverUpdatedAt'>>;

export interface GameQuery {
  search: string;
  platform: Platform | null;
  sort: GameSort;
  page: number;
  pageSize: number;
}

export interface Device {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string | null;
}

type Row = Record<string, unknown>;

const GAME_COLUMNS = {
  path: 'path',
  title: 'title',
  titleId: 'title_id',
  contentId: 'content_id',
  version: 'version',
  platform: 'platform',
  sizeBytes: 'size_bytes',
  notes: 'notes',
  sha256: 'sha256',
  integrity: 'integrity',
} as const satisfies Record<keyof GameChanges, string>;

const GAME_ORDER: Record<GameSort, string> = {
  title: 'title COLLATE NOCASE, id',
  recent: 'added_at DESC, id',
  size: 'size_bytes DESC, id',
};

const SELECT_GAME = `SELECT games.*, covers.updated_at AS cover_updated_at
  FROM games LEFT JOIN covers ON covers.game_id = games.id`;

function toGame(row: Row): Game {
  return {
    id: row.id as string,
    sourceId: row.source_id as string,
    path: row.path as string,
    title: row.title as string,
    titleId: row.title_id as string | null,
    contentId: row.content_id as string | null,
    version: row.version as string | null,
    platform: row.platform as Platform,
    sizeBytes: row.size_bytes as number | null,
    notes: row.notes as string,
    sha256: row.sha256 as string | null,
    integrity: row.integrity as IntegrityState,
    addedAt: row.added_at as string,
    coverUpdatedAt: row.cover_updated_at as number | null,
  };
}

export class Store {
  private readonly db: DatabaseSync;
  private readonly box: SecretBox;

  constructor(file: string, box: SecretBox) {
    this.box = box;
    this.db = new DatabaseSync(file);
    this.db.exec(
      'PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;',
    );
    this.migrate();
  }

  close(): void {
    this.db.close();
  }

  // --- Orígenes ---

  listSources(): Source[] {
    return this.all('SELECT * FROM sources ORDER BY name COLLATE NOCASE').map((row) =>
      this.toSource(row),
    );
  }

  getSource(id: string): Source | null {
    const row = this.get('SELECT * FROM sources WHERE id = ?', id);
    return row ? this.toSource(row) : null;
  }

  createSource(name: string, kind: SourceKind, config: Record<string, unknown>): Source {
    const source: Source = {
      id: randomUUID(),
      name,
      kind,
      config,
      createdAt: new Date().toISOString(),
    };
    const { open, sealed } = this.splitSecrets(kind, config);
    this.run(
      'INSERT INTO sources (id, name, kind, config, secrets, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      source.id,
      name,
      kind,
      open,
      sealed,
      source.createdAt,
    );
    return source;
  }

  updateSource(source: Source): void {
    const { open, sealed } = this.splitSecrets(source.kind, source.config);
    this.run(
      'UPDATE sources SET name = ?, config = ?, secrets = ? WHERE id = ?',
      source.name,
      open,
      sealed,
      source.id,
    );
  }

  deleteSource(id: string): boolean {
    return this.run('DELETE FROM sources WHERE id = ?', id) > 0;
  }

  // --- Juegos ---

  listGames(query: GameQuery): Page<Game> {
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    if (query.search !== '') {
      where.push(`(title LIKE ? ESCAPE '\\' OR title_id LIKE ? ESCAPE '\\')`);
      const pattern = `%${query.search.replace(/[\\%_]/g, '\\$&')}%`;
      params.push(pattern, pattern);
    }
    if (query.platform !== null) {
      where.push('platform = ?');
      params.push(query.platform);
    }
    const filter = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const total = Number(this.get(`SELECT COUNT(*) AS n FROM games ${filter}`, ...params)?.n ?? 0);
    const rows = this.all(
      `${SELECT_GAME} ${filter} ORDER BY ${GAME_ORDER[query.sort]} LIMIT ? OFFSET ?`,
      ...params,
      query.pageSize,
      (query.page - 1) * query.pageSize,
    );
    return {
      items: rows.map(toGame),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  getGame(id: string): Game | null {
    const row = this.get(`${SELECT_GAME} WHERE games.id = ?`, id);
    return row ? toGame(row) : null;
  }

  findGame(sourceId: string, path: string): Game | null {
    const row = this.get(`${SELECT_GAME} WHERE source_id = ? AND path = ?`, sourceId, path);
    return row ? toGame(row) : null;
  }

  createGame(game: NewGame): Game {
    const id = randomUUID();
    this.run(
      `INSERT INTO games (id, source_id, path, title, title_id, content_id, version, platform,
         size_bytes, notes, sha256, added_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      game.sourceId,
      game.path,
      game.title,
      game.titleId ?? null,
      game.contentId ?? null,
      game.version ?? null,
      game.platform,
      game.sizeBytes ?? null,
      game.notes ?? '',
      game.sha256 ?? null,
      new Date().toISOString(),
    );
    return this.getGame(id) as Game;
  }

  updateGame(id: string, changes: GameChanges): Game | null {
    const keys = (Object.keys(changes) as (keyof GameChanges)[]).filter(
      (key) => changes[key] !== undefined,
    );
    if (keys.length > 0) {
      this.run(
        `UPDATE games SET ${keys.map((key) => `${GAME_COLUMNS[key]} = ?`).join(', ')} WHERE id = ?`,
        ...keys.map((key) => changes[key] as SQLInputValue),
        id,
      );
    }
    return this.getGame(id);
  }

  deleteGame(id: string): boolean {
    return this.run('DELETE FROM games WHERE id = ?', id) > 0;
  }

  setCover(gameId: string, mime: string, data: Uint8Array): void {
    this.run(
      `INSERT INTO covers (game_id, mime, data, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (game_id) DO UPDATE SET mime = excluded.mime, data = excluded.data,
         updated_at = excluded.updated_at`,
      gameId,
      mime,
      data,
      Date.now(),
    );
  }

  getCover(gameId: string): { mime: string; data: Buffer } | null {
    const row = this.get('SELECT mime, data FROM covers WHERE game_id = ?', gameId);
    return row ? { mime: row.mime as string, data: Buffer.from(row.data as Uint8Array) } : null;
  }

  // --- Consolas emparejadas ---

  listDevices(): Device[] {
    return this.all('SELECT * FROM devices ORDER BY created_at DESC').map((row) => ({
      id: row.id as string,
      name: row.name as string,
      createdAt: row.created_at as string,
      lastSeenAt: row.last_seen_at as string | null,
    }));
  }

  /** El token solo se conoce en este momento: en la base de datos queda su resumen. */
  createDevice(name: string): string {
    const token = newToken();
    this.run(
      'INSERT INTO devices (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)',
      randomUUID(),
      name,
      hashToken(token),
      new Date().toISOString(),
    );
    return token;
  }

  /** Devuelve si el token es válido y anota el último uso, como mucho una vez por minuto. */
  touchDevice(token: string): boolean {
    const row = this.get(
      'SELECT id, last_seen_at FROM devices WHERE token_hash = ?',
      hashToken(token),
    );
    if (!row) return false;
    const lastSeen = row.last_seen_at === null ? 0 : Date.parse(row.last_seen_at as string);
    if (Date.now() - lastSeen > 60_000) {
      this.run(
        'UPDATE devices SET last_seen_at = ? WHERE id = ?',
        new Date().toISOString(),
        row.id as string,
      );
    }
    return true;
  }

  deleteDevice(id: string): boolean {
    return this.run('DELETE FROM devices WHERE id = ?', id) > 0;
  }

  // --- Interno ---

  private migrate(): void {
    const current = Number(this.get('PRAGMA user_version')?.user_version ?? 0);
    if (current > MIGRATIONS.length) {
      throw new Error('La base de datos es de una versión de Vault5 más reciente que esta.');
    }
    for (const [offset, sql] of MIGRATIONS.slice(current).entries()) {
      this.db.exec(`BEGIN; ${sql} PRAGMA user_version = ${current + offset + 1}; COMMIT;`);
    }
  }

  private splitSecrets(kind: SourceKind, config: Record<string, unknown>) {
    const { secretKeys } = providerFor(kind);
    const entries = Object.entries(config);
    const secrets = entries.filter(([key]) => secretKeys.includes(key));
    return {
      open: JSON.stringify(
        Object.fromEntries(entries.filter(([key]) => !secretKeys.includes(key))),
      ),
      sealed:
        secrets.length > 0 ? this.box.encrypt(JSON.stringify(Object.fromEntries(secrets))) : null,
    };
  }

  private toSource(row: Row): Source {
    let secrets: Record<string, unknown> = {};
    if (row.secrets !== null) {
      try {
        secrets = JSON.parse(this.box.decrypt(row.secrets as string)) as Record<string, unknown>;
      } catch {
        throw new Error(
          `No se pueden descifrar las credenciales de «${row.name as string}». ` +
            '¿Ha cambiado VAULT5_SECRET_KEY?',
        );
      }
    }
    return {
      id: row.id as string,
      name: row.name as string,
      kind: row.kind as SourceKind,
      config: { ...(JSON.parse(row.config as string) as Record<string, unknown>), ...secrets },
      createdAt: row.created_at as string,
    };
  }

  private all(sql: string, ...params: SQLInputValue[]): Row[] {
    return this.db.prepare(sql).all(...params) as Row[];
  }

  private get(sql: string, ...params: SQLInputValue[]): Row | undefined {
    return this.db.prepare(sql).get(...params) as Row | undefined;
  }

  private run(sql: string, ...params: SQLInputValue[]): number {
    return Number(this.db.prepare(sql).run(...params).changes);
  }
}
