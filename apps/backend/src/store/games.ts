import { randomUUID } from 'node:crypto';
import type { SQLInputValue } from 'node:sqlite';
import type {
  GameFormat,
  GameSort,
  GenreCount,
  IntegrityState,
  Page,
  Platform,
} from '@vault5/contracts';
import { type CollectionRules, matching } from './collections.ts';
import { type Database, plain, type Row } from './database.ts';
import type { PackageFile } from './files.ts';
import type { ImageOrigin } from './media.ts';
import type { Viewer } from './users.ts';

/** Lo que se compara para saber si dos juegos se parecen. */
export type GameTraits = Pick<
  Game,
  'id' | 'title' | 'genres' | 'developer' | 'platform' | 'year' | 'score'
>;

export interface Game extends PackageFile {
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
  description: string;
  genres: string[];
  developer: string | null;
  year: number | null;
  score: number | null;
  /** Edad recomendada, o null si no se conoce. */
  minAge: number | null;
  /** Versión del sistema que pide, o null si no se conoce. */
  minFirmware: string | null;
  /** Última búsqueda de información terminada, con o sin resultado. */
  infoCheckedAt: string | null;
  coverUpdatedAt: number | null;
  coverOrigin: ImageOrigin | null;
  /** Ancho entre alto. */
  coverRatio: number | null;
  /** Fondo o, si no hay, la primera captura. */
  backdropId: string | null;
  trailerId: string | null;
  /** Se ha mirado dentro del paquete que es un juego y no una actualización o un DLC. */
  classified: boolean;
}

export type NewGame = Pick<Game, 'sourceId' | 'path' | 'title' | 'platform'> &
  Partial<
    Pick<
      Game,
      | 'titleId'
      | 'contentId'
      | 'version'
      | 'sizeBytes'
      | 'notes'
      | 'sha256'
      | 'minAge'
      | 'minFirmware'
      | 'format'
    >
  >;

export type GameChanges = Partial<
  Omit<
    Game,
    | 'id'
    | 'sourceId'
    | 'addedAt'
    | 'coverUpdatedAt'
    | 'coverOrigin'
    | 'coverRatio'
    | 'backdropId'
    | 'trailerId'
    | 'classified'
    | 'missing'
    | 'format'
  >
>;

export interface GameQuery {
  search: string;
  platform: Platform | null;
  genre: string | null;
  /** Solo estos juegos; null para todos. */
  ids: string[] | null;
  /** Solo los que tengan estos ID de consola (CUSA o PPSA); null para todos. */
  titleIds: string[] | null;
  /** Si entran también los que ya no están en su origen. */
  missing: boolean;
  /** Solo los de esta colección hecha a mano. */
  collection?: string;
  /** Solo los que cumplen estas reglas. */
  rules?: CollectionRules;
  viewer: Viewer;
  sort: GameSort;
  page: number;
  pageSize: number;
}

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
  description: 'description',
  genres: 'genres',
  developer: 'developer',
  year: 'year',
  score: 'score',
  minAge: 'min_age',
  minFirmware: 'min_firmware',
  infoCheckedAt: 'info_checked_at',
} as const satisfies Record<keyof GameChanges, string>;

const GAME_ORDER: Record<GameSort, string> = {
  title: 'title COLLATE NOCASE, id',
  recent: 'added_at DESC, id',
  size: 'size_bytes DESC, id',
  score: 'score DESC, title COLLATE NOCASE, id',
};

const SELECT_GAME = `SELECT games.*, covers.updated_at AS cover_updated_at,
    covers.origin AS cover_origin, covers.ratio AS cover_ratio,
    (SELECT id FROM media WHERE media.game_id = games.id
      ORDER BY kind = 'backdrop' DESC, position LIMIT 1) AS backdrop_id,
    (SELECT id FROM trailers WHERE trailers.game_id = games.id) AS trailer_id
  FROM games LEFT JOIN covers ON covers.game_id = games.id`;

function toGame(row: Row): Game {
  return {
    id: row.id as string,
    sourceId: row.source_id as string,
    path: row.path as string,
    format: row.format as GameFormat,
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
    description: row.description as string,
    genres: JSON.parse(row.genres as string) as string[],
    developer: row.developer as string | null,
    year: row.year as number | null,
    score: row.score as number | null,
    minAge: row.min_age as number | null,
    minFirmware: row.min_firmware as string | null,
    infoCheckedAt: row.info_checked_at as string | null,
    coverUpdatedAt: row.cover_updated_at as number | null,
    coverOrigin: row.cover_origin as ImageOrigin | null,
    coverRatio: row.cover_ratio as number | null,
    backdropId: row.backdrop_id as string | null,
    trailerId: row.trailer_id as string | null,
    classified: row.classified === 1,
    missing: row.missing === 1,
  };
}

/** Condición que cumplen los juegos que puede ver una cuenta. */
function visibleTo(viewer: Viewer): { sql: string; params: SQLInputValue[] } {
  if (viewer === null) return { sql: '1', params: [] };
  const hidden = 'games.id NOT IN (SELECT game_id FROM hidden_games WHERE user_id = ?)';
  if (viewer.maxAge === null) return { sql: hidden, params: [viewer.id] };
  // Sin edad conocida no se sabe si es apto, así que tampoco se enseña.
  return {
    sql: `${hidden} AND games.min_age IS NOT NULL AND games.min_age <= ?`,
    params: [viewer.id, viewer.maxAge],
  };
}

/** Juegos del catálogo. */
export class GameStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /** Todos los que cumplen una búsqueda, sin páginas. */
  ids(query: Omit<GameQuery, 'sort' | 'page' | 'pageSize'>): string[] {
    const { sql, params } = this.filter(query);
    return this.db.all(`SELECT id FROM games ${sql}`, ...params).map((row) => row.id as string);
  }

  list(query: GameQuery): Page<Game> {
    const { sql, params } = this.filter(query);
    const total = Number(this.db.get(`SELECT COUNT(*) AS n FROM games ${sql}`, ...params)?.n ?? 0);
    const rows = this.db.all(
      `${SELECT_GAME} ${sql} ORDER BY ${GAME_ORDER[query.sort]} LIMIT ? OFFSET ?`,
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

  private filter(query: Omit<GameQuery, 'sort' | 'page' | 'pageSize'>): {
    sql: string;
    params: SQLInputValue[];
  } {
    const where: string[] = [];
    const params: SQLInputValue[] = [];
    if (query.search !== '') {
      where.push(`(plain(title) LIKE ? ESCAPE '\\' OR title_id LIKE ? ESCAPE '\\')`);
      const pattern = `%${(plain(query.search) ?? '').replace(/[\\%_]/g, '\\$&')}%`;
      params.push(pattern, pattern);
    }
    if (query.platform !== null) {
      where.push('platform = ?');
      params.push(query.platform);
    }
    if (query.genre !== null) {
      where.push('EXISTS (SELECT 1 FROM json_each(games.genres) WHERE value = ?)');
      params.push(query.genre);
    }
    if (query.ids !== null) {
      where.push('games.id IN (SELECT value FROM json_each(?))');
      params.push(JSON.stringify(query.ids));
    }
    if (query.titleIds !== null) {
      where.push('title_id IN (SELECT value FROM json_each(?))');
      params.push(JSON.stringify(query.titleIds));
    }
    if (query.collection !== undefined) {
      where.push('games.id IN (SELECT game_id FROM collection_games WHERE collection_id = ?)');
      params.push(query.collection);
    }
    if (query.rules !== undefined) {
      const rules = matching(query.rules);
      where.push(...rules.sql);
      params.push(...rules.params);
    }
    if (!query.missing) where.push('missing = 0');
    const visible = visibleTo(query.viewer);
    where.push(visible.sql);
    params.push(...visible.params);
    return { sql: `WHERE ${where.join(' AND ')}`, params };
  }

  /** Géneros con su número de juegos, de más a menos. */
  genres(viewer: Viewer): GenreCount[] {
    const visible = visibleTo(viewer);
    return this.db
      .all(
        `SELECT value AS name, COUNT(*) AS n FROM games, json_each(games.genres)
       WHERE missing = 0 AND ${visible.sql} GROUP BY value ORDER BY n DESC, value COLLATE NOCASE`,
        ...visible.params,
      )
      .map((row) => ({ name: row.name as string, count: Number(row.n) }));
  }

  /** Selección que cambia con la semilla y se mantiene mientras no cambie. */
  sample(seed: number, limit: number, viewer: Viewer): Game[] {
    const visible = visibleTo(viewer);
    return this.db
      .all(
        `${SELECT_GAME} WHERE missing = 0 AND ${visible.sql}
       ORDER BY (games.rowid * 7919 + ?) * (games.rowid + ?) % 10007 LIMIT ?`,
        ...visible.params,
        seed,
        seed,
        limit,
      )
      .map(toGame);
  }

  /** Juegos añadidos después de una fecha, o con actualizaciones o DLC que lo fueron. */
  addedSince(since: string, limit: number, viewer: Viewer): Game[] {
    const visible = visibleTo(viewer);
    const newest = `max(games.added_at, COALESCE((SELECT MAX(addons.added_at) FROM addons
      WHERE addons.game_id = games.id AND addons.missing = 0), ''))`;
    return this.db
      .all(
        `${SELECT_GAME} WHERE missing = 0 AND ${visible.sql} AND ${newest} > ?
       ORDER BY ${newest} DESC, games.id LIMIT ?`,
        ...visible.params,
        since,
        limit,
      )
      .map(toGame);
  }

  traits(viewer: Viewer): GameTraits[] {
    const visible = visibleTo(viewer);
    return this.db
      .all(
        `SELECT id, title, genres, developer, platform, year, score FROM games
       WHERE missing = 0 AND ${visible.sql}`,
        ...visible.params,
      )
      .map((row) => ({
        id: row.id as string,
        title: row.title as string,
        genres: JSON.parse(row.genres as string) as string[],
        developer: row.developer as string | null,
        platform: row.platform as Platform,
        year: row.year as number | null,
        score: row.score as number | null,
      }));
  }

  /** En cualquier orden. */
  byId(ids: readonly string[]): Game[] {
    return this.db
      .all(`${SELECT_GAME} WHERE games.id IN (SELECT value FROM json_each(?))`, JSON.stringify(ids))
      .map(toGame);
  }

  /** El juego del catálogo que corresponde a cada ID de consola. */
  idsByTitleId(titleIds: readonly string[]): Map<string, string> {
    const rows = this.db.all(
      `SELECT title_id, id FROM games WHERE title_id IN (SELECT value FROM json_each(?))
       ORDER BY missing, added_at`,
      JSON.stringify(titleIds),
    );
    // Gana el primero, así que se recorren del revés.
    return new Map(rows.reverse().map((row) => [row.title_id as string, row.id as string]));
  }

  /** Juegos sin información: los nunca buscados o, con `retry`, también los que no se encontraron. */
  withoutInfo(retry: boolean): string[] {
    const filter = `info_checked_at IS NULL${retry ? " OR description = ''" : ''}`;
    return this.db
      .all(`SELECT id FROM games WHERE ${filter} ORDER BY added_at DESC`)
      .map((row) => row.id as string);
  }

  get(id: string): Game | null {
    const row = this.db.get(`${SELECT_GAME} WHERE games.id = ?`, id);
    return row ? toGame(row) : null;
  }

  canSee(viewer: Viewer, gameId: string): boolean {
    const visible = visibleTo(viewer);
    const sql = `SELECT 1 FROM games WHERE id = ? AND ${visible.sql}`;
    return this.db.get(sql, gameId, ...visible.params) !== undefined;
  }

  find(sourceId: string, path: string): Game | null {
    const row = this.db.get(`${SELECT_GAME} WHERE source_id = ? AND path = ?`, sourceId, path);
    return row ? toGame(row) : null;
  }

  findByTitleId(titleId: string): Game | null {
    const row = this.db.get(`${SELECT_GAME} WHERE title_id = ? ORDER BY added_at LIMIT 1`, titleId);
    return row ? toGame(row) : null;
  }

  /** El juego perdido que coincide con un fichero nuevo del mismo origen: se movió o se renombró. */
  findMoved(sourceId: string, sizeBytes: number | null, contentId: string | null): Game | null {
    if (sizeBytes === null || contentId === null) return null;
    const row = this.db.get(
      `${SELECT_GAME} WHERE missing = 1 AND source_id = ? AND size_bytes = ? AND content_id = ?`,
      sourceId,
      sizeBytes,
      contentId,
    );
    return row ? toGame(row) : null;
  }

  /** Cuenta una instalación terminada en una consola. */
  countInstall(gameId: string): void {
    this.db.run('UPDATE games SET installs = installs + 1 WHERE id = ?', gameId);
  }

  mostInstalled(limit: number): { id: string; title: string; installs: number }[] {
    return this.db
      .all(
        `SELECT id, title, installs FROM games WHERE installs > 0
       ORDER BY installs DESC, title COLLATE NOCASE LIMIT ?`,
        limit,
      )
      .map((row) => ({
        id: row.id as string,
        title: row.title as string,
        installs: Number(row.installs),
      }));
  }

  create(game: NewGame): Game {
    const id = randomUUID();
    this.db.run(
      `INSERT INTO games (id, source_id, path, title, title_id, content_id, version, platform,
         size_bytes, notes, sha256, min_age, min_firmware, format, added_at, classified)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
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
      game.minAge ?? null,
      game.minFirmware ?? null,
      game.format ?? 'pkg',
      new Date().toISOString(),
    );
    return this.get(id) as Game;
  }

  update(id: string, changes: GameChanges): Game | null {
    const keys = (Object.keys(changes) as (keyof GameChanges)[]).filter(
      (key) => changes[key] !== undefined,
    );
    if (keys.length > 0) {
      this.db.run(
        `UPDATE games SET ${keys.map((key) => `${GAME_COLUMNS[key]} = ?`).join(', ')} WHERE id = ?`,
        ...keys.map((key) => {
          const value = changes[key];
          return Array.isArray(value) ? JSON.stringify(value) : (value as SQLInputValue);
        }),
        id,
      );
    }
    return this.get(id);
  }

  delete(id: string): boolean {
    return this.db.run('DELETE FROM games WHERE id = ?', id) > 0;
  }
}
