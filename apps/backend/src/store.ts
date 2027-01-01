import { randomUUID } from 'node:crypto';
import { copyFileSync, rmSync } from 'node:fs';
import { DatabaseSync, backup, type SQLInputValue } from 'node:sqlite';
import {
  compareVersions,
  type AddonKind,
  type ConsoleCheck,
  type ConsoleInfo,
  type GameFormat,
  type GameSort,
  type GenreCount,
  type IntegrityState,
  type Page,
  type Platform,
} from '@vault5/contracts';
import { hashToken, newToken, type SecretBox } from './crypto.ts';
import { imageRatio } from './pkg-metadata.ts';
import { providerFor, type SourceKind } from './providers/registry.ts';
import { t } from './i18n.ts';

/**
 * Cada elemento lleva la base de datos a la versión siguiente. Solo se añaden al final: las bases
 * de datos existentes ya aplicaron los anteriores.
 */
export const MIGRATIONS = [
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
  // Las carátulas ya guardadas cuentan como del usuario, salvo las leídas del paquete al importar.
  `ALTER TABLE games ADD COLUMN description TEXT NOT NULL DEFAULT '';
   ALTER TABLE games ADD COLUMN genres TEXT NOT NULL DEFAULT '[]';
   ALTER TABLE games ADD COLUMN developer TEXT;
   ALTER TABLE games ADD COLUMN year INTEGER;
   ALTER TABLE games ADD COLUMN score INTEGER;
   ALTER TABLE games ADD COLUMN info_checked_at TEXT;
   CREATE INDEX games_added ON games (added_at);
   ALTER TABLE covers ADD COLUMN origin TEXT NOT NULL DEFAULT 'user';
   UPDATE covers SET origin = 'package' WHERE mime = 'image/png' AND EXISTS (
     SELECT 1 FROM games WHERE games.id = covers.game_id AND
       abs(covers.updated_at - CAST(strftime('%s', games.added_at) AS INTEGER) * 1000) < 60000);
   CREATE TABLE media (
     id TEXT PRIMARY KEY,
     game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
     kind TEXT NOT NULL,
     origin TEXT NOT NULL,
     position INTEGER NOT NULL,
     mime TEXT NOT NULL,
     data BLOB NOT NULL
   ) STRICT;
   CREATE INDEX media_game ON media (game_id, kind, position);`,
  // Los juegos guardados hasta ahora se vuelven a mirar en el siguiente escaneo: alguno puede ser
  // en realidad una actualización o un DLC.
  `CREATE TABLE users (
     id TEXT PRIMARY KEY,
     username TEXT NOT NULL UNIQUE COLLATE NOCASE,
     password_hash TEXT NOT NULL,
     role TEXT NOT NULL,
     created_at TEXT NOT NULL
   ) STRICT;
   CREATE TABLE sessions (
     token_hash TEXT PRIMARY KEY,
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     expires_at INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
   ALTER TABLE devices ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE CASCADE;
   ALTER TABLE games ADD COLUMN classified INTEGER NOT NULL DEFAULT 0;
   CREATE TABLE addons (
     id TEXT PRIMARY KEY,
     game_id TEXT REFERENCES games(id) ON DELETE SET NULL,
     source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
     path TEXT NOT NULL,
     kind TEXT NOT NULL,
     title TEXT NOT NULL,
     title_id TEXT,
     version TEXT,
     size_bytes INTEGER,
     added_at TEXT NOT NULL,
     UNIQUE (source_id, path)
   ) STRICT;
   CREATE INDEX addons_game ON addons (game_id);`,
  // Las fichas con carátula de PlayStation Store se vuelven a pedir: ahora se usa la cuadrada.
  `ALTER TABLE covers ADD COLUMN ratio REAL;
   UPDATE covers SET ratio = image_ratio(data);
   UPDATE games SET info_checked_at = NULL
     WHERE id IN (SELECT game_id FROM covers WHERE origin = 'provider');`,
  `ALTER TABLE games ADD COLUMN missing INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE addons ADD COLUMN missing INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE sources ADD COLUMN scanned_at TEXT;`,
  // El siguiente escaneo vuelve a mirar los paquetes para leer la edad recomendada.
  `ALTER TABLE games ADD COLUMN format TEXT NOT NULL DEFAULT 'pkg';
   ALTER TABLE games ADD COLUMN min_age INTEGER;
   UPDATE games SET classified = 0;
   ALTER TABLE users ADD COLUMN max_age INTEGER;
   CREATE TABLE hidden_games (
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
     PRIMARY KEY (user_id, game_id)
   ) STRICT;
   CREATE TABLE collections (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     position INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE collection_games (
     collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
     game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
     PRIMARY KEY (collection_id, game_id)
   ) STRICT;`,
  `ALTER TABLE addons ADD COLUMN sha256 TEXT;
   ALTER TABLE addons ADD COLUMN integrity TEXT NOT NULL DEFAULT 'unverified';
   ALTER TABLE games ADD COLUMN installs INTEGER NOT NULL DEFAULT 0;`,
  // El siguiente escaneo vuelve a mirar los paquetes de PS5 para leer el firmware que piden.
  `ALTER TABLE games ADD COLUMN min_firmware TEXT;
   ALTER TABLE addons ADD COLUMN min_firmware TEXT;
   ALTER TABLE addons ADD COLUMN classified INTEGER NOT NULL DEFAULT 1;
   UPDATE games SET classified = 0 WHERE platform = 'ps5' AND format <> 'image';
   UPDATE addons SET classified = 0 WHERE title_id LIKE 'PPSA%';
   ALTER TABLE devices ADD COLUMN info TEXT;
   ALTER TABLE devices ADD COLUMN report TEXT;
   CREATE TABLE favorites (
     user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
     position INTEGER NOT NULL,
     PRIMARY KEY (user_id, game_id)
   ) STRICT;`,
  // Las fichas encontradas se vuelven a pedir para saber de dónde salen sus imágenes y su tráiler.
  // Lo que se ve directamente de PlayStation Store tiene `url` y `data` vacío.
  `ALTER TABLE covers ADD COLUMN url TEXT;
   ALTER TABLE media ADD COLUMN url TEXT;
   CREATE TABLE trailers (
     game_id TEXT PRIMARY KEY REFERENCES games(id) ON DELETE CASCADE,
     id TEXT NOT NULL UNIQUE,
     url TEXT NOT NULL
   ) STRICT;
   UPDATE games SET info_checked_at = NULL
     WHERE id IN (SELECT game_id FROM covers WHERE origin = 'provider'
       UNION SELECT game_id FROM media WHERE origin = 'provider');
   ALTER TABLE collections ADD COLUMN rules TEXT;
   ALTER TABLE devices ADD COLUMN news_since TEXT;`,
];

/** Tras este tiempo sin abrir la tienda, volver a abrirla es otra visita. */
const VISIT_GAP_MS = 4 * 60 * 60 * 1000;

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

/** Lista propia de juegos, que se ve como una fila en Descubrir. */
export interface Collection {
  id: string;
  name: string;
  /** En las automáticas, los que ahora cumplen las reglas. */
  gameIds: string[];
  /** null si los juegos se eligen a mano. */
  rules: CollectionRules | null;
}

/** Lo que cumplen los juegos de una colección automática. Los criterios vacíos no cuentan. */
export interface CollectionRules {
  platform: Platform | null;
  /** Basta con uno. */
  genres: string[];
  minScore: number | null;
  fromYear: number | null;
  toYear: number | null;
  /** Edad recomendada más alta. Los juegos sin ella no entran. */
  maxAge: number | null;
  /** Solo los añadidos en estos últimos días. */
  addedDays: number | null;
  sort: GameSort;
}

/** Lo que se compara para saber si dos juegos se parecen. */
export type GameTraits = Pick<
  Game,
  'id' | 'title' | 'genres' | 'developer' | 'platform' | 'year' | 'score'
>;

/** De dónde salió una imagen. Las del usuario nunca se sustituyen solas. */
export type ImageOrigin = 'package' | 'provider' | 'user';
export type MediaKind = 'backdrop' | 'screenshot';

export interface ImageData {
  mime: string;
  data: Uint8Array;
  /** De dónde se descargó, si se puede volver a ver allí. */
  url?: string;
}

/** Una imagen guardada. Si no tiene datos, hay que verla en `url`. */
export interface StoredImage {
  mime: string;
  data: Buffer;
  url: string | null;
}

/** Imagen que todavía se ve directamente de PlayStation Store. */
export interface RemoteImage {
  table: 'covers' | 'media';
  /** El del juego en las carátulas y el suyo en las demás. */
  id: string;
  url: string;
}

export interface Trailer {
  id: string;
  gameId: string;
  url: string;
}

const NO_DATA = new Uint8Array();
/** Solo se puede dejar fuera lo que tiene dirección. */
const savedData = ({ data, url }: ImageData, keep: boolean) =>
  keep || url === undefined ? data : NO_DATA;

export interface MediaRef {
  id: string;
  kind: MediaKind;
  origin: ImageOrigin;
}

export interface Source {
  id: string;
  name: string;
  kind: SourceKind;
  /** Configuración completa, con los secretos ya descifrados. No debe salir de la API. */
  config: Record<string, unknown>;
  createdAt: string;
  /** Último escaneo, haya terminado bien o no. */
  scannedAt: string | null;
  /** Sus secretos se cifraron con otra clave: no están en `config` y hay que volver a escribirlos. */
  locked: boolean;
}

/** Fichero de un origen que se puede descargar: un juego o algo que se instala encima. */
export interface PackageFile {
  id: string;
  sourceId: string;
  path: string;
  format: GameFormat;
  /** El último escaneo no encontró el fichero en su origen. */
  missing: boolean;
}

export interface StoredAddon extends PackageFile {
  /** null si todavía no se sabe de qué juego es. */
  gameId: string | null;
  kind: AddonKind;
  title: string;
  titleId: string | null;
  version: string | null;
  sizeBytes: number | null;
  sha256: string | null;
  integrity: IntegrityState;
  minFirmware: string | null;
  addedAt: string;
  /** Se ha leído entero. Deja de estarlo cuando una versión de Vault5 empieza a leer algo más. */
  classified: boolean;
}

export type NewAddon = Omit<
  StoredAddon,
  'id' | 'addedAt' | 'missing' | 'format' | 'sha256' | 'integrity' | 'classified'
>;
export type AddonChanges = Partial<
  Pick<
    StoredAddon,
    'gameId' | 'kind' | 'title' | 'version' | 'sizeBytes' | 'sha256' | 'integrity' | 'minFirmware'
  >
>;

/** Lo que hace falta de cada fichero del catálogo para las estadísticas. */
export interface StoredFile {
  id: string;
  sourceId: string;
  path: string;
  kind: AddonKind | 'game';
  /** El juego al que se asocia una actualización o un DLC. */
  gameId: string | null;
  title: string;
  titleId: string | null;
  version: string | null;
  platform: Platform | null;
  sizeBytes: number | null;
}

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
  description: 'description',
  genres: 'genres',
  developer: 'developer',
  year: 'year',
  score: 'score',
  minAge: 'min_age',
  minFirmware: 'min_firmware',
  infoCheckedAt: 'info_checked_at',
} as const satisfies Record<keyof GameChanges, string>;

const ADDON_COLUMNS = {
  gameId: 'game_id',
  kind: 'kind',
  title: 'title',
  version: 'version',
  sizeBytes: 'size_bytes',
  sha256: 'sha256',
  integrity: 'integrity',
  minFirmware: 'min_firmware',
} as const satisfies Record<keyof AddonChanges, string>;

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

function toAddon(row: Row): StoredAddon {
  return {
    id: row.id as string,
    gameId: row.game_id as string | null,
    sourceId: row.source_id as string,
    path: row.path as string,
    format: 'pkg',
    kind: row.kind as AddonKind,
    title: row.title as string,
    titleId: row.title_id as string | null,
    version: row.version as string | null,
    sizeBytes: row.size_bytes as number | null,
    sha256: row.sha256 as string | null,
    integrity: row.integrity as IntegrityState,
    minFirmware: row.min_firmware as string | null,
    addedAt: row.added_at as string,
    classified: row.classified === 1,
    missing: row.missing === 1,
  };
}

const fromJson = <T>(value: unknown): T | null =>
  typeof value === 'string' ? (JSON.parse(value) as T) : null;

const toMediaRef = (row: Row): MediaRef => ({
  id: row.id as string,
  kind: row.kind as MediaKind,
  origin: row.origin as ImageOrigin,
});

const toImage = (row: Row): StoredImage => ({
  mime: row.mime as string,
  data: Buffer.from(row.data as Uint8Array),
  url: row.url as string | null,
});

const toTrailer = (row: Row): Trailer => ({
  id: row.id as string,
  gameId: row.game_id as string,
  url: row.url as string,
});

const toUser = (row: Row): User => ({
  id: row.id as string,
  username: row.username as string,
  role: row.role as UserRole,
  createdAt: row.created_at as string,
  maxAge: row.max_age as number | null,
});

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

function matching(rules: CollectionRules): { sql: string[]; params: SQLInputValue[] } {
  const { platform, genres, minScore, fromYear, toYear, maxAge, addedDays } = rules;
  const since =
    addedDays === null ? null : new Date(Date.now() - addedDays * 86_400_000).toISOString();
  const filters: [string, SQLInputValue | null][] = [
    ['platform = ?', platform],
    [
      `EXISTS (SELECT 1 FROM json_each(games.genres)
         WHERE value IN (SELECT value FROM json_each(?)))`,
      genres.length === 0 ? null : JSON.stringify(genres),
    ],
    ['score >= ?', minScore],
    ['year >= ?', fromYear],
    ['year <= ?', toYear],
    ['min_age <= ?', maxAge],
    ['added_at >= ?', since],
  ];
  const used = filters.filter(([, value]) => value !== null);
  return { sql: used.map(([sql]) => sql), params: used.map(([, value]) => value) };
}

/** Sin mayúsculas ni acentos: con el mando se busca «cartografos», no «Cartógrafos». */
const plain = (text: unknown) =>
  typeof text === 'string' ? text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase() : null;

const byVersion = (a: string | null, b: string | null) => compareVersions(a ?? '', b ?? '');

/** Primero las actualizaciones, de la más nueva a la más antigua, y después los DLC. */
function sortAddons(rows: Row[]): StoredAddon[] {
  const rank = (addon: StoredAddon) => (addon.kind === 'update' ? 0 : 1);
  return rows
    .map(toAddon)
    .sort(
      (a, b) => rank(a) - rank(b) || (a.kind === 'update' ? byVersion(b.version, a.version) : 0),
    );
}

/** La más alta entre la del juego y las de sus actualizaciones. */
export function newestVersion(game: Game, addons: readonly StoredAddon[]): string | null {
  const update = addons.find(({ kind, missing }) => kind === 'update' && !missing);
  return byVersion(update?.version ?? null, game.version) > 0
    ? (update?.version ?? null)
    : game.version;
}

function migrate(db: DatabaseSync): void {
  const current = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0);
  if (current > MIGRATIONS.length) {
    throw new Error(t`La base de datos es de una versión de Vault5 más reciente que esta.`);
  }
  for (const [offset, sql] of MIGRATIONS.slice(current).entries()) {
    db.exec(`BEGIN; ${sql} PRAGMA user_version = ${current + offset + 1}; COMMIT;`);
  }
}

export class Store {
  private db: DatabaseSync;
  private readonly file: string;
  private readonly box: SecretBox;

  constructor(file: string, box: SecretBox) {
    this.box = box;
    this.file = file;
    this.db = this.open();
  }

  close(): void {
    this.db.close();
  }

  private open(): DatabaseSync {
    const db = new DatabaseSync(this.file);
    try {
      db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
      // La usa una migración, para las carátulas que ya estaban guardadas.
      db.function('image_ratio', (data) => imageRatio(data as Uint8Array));
      db.function('plain', { deterministic: true }, plain);
      migrate(db);
      return db;
    } catch (error) {
      db.close();
      throw error;
    }
  }

  // --- Copias de seguridad ---

  /** Copia coherente en otro fichero, sin parar el servidor. */
  async copyTo(file: string): Promise<void> {
    await backup(this.db, file);
  }

  /**
   * Cambia la base de datos por la de una copia ya comprobada. Si no se puede usar, o falla
   * `afterwards`, vuelve a `previous`.
   */
  replaceWith(file: string, previous: string, afterwards: () => void): void {
    const swap = (source: string) => {
      if (this.db.isOpen) this.db.close();
      copyFileSync(source, this.file);
      for (const suffix of ['-wal', '-shm']) rmSync(this.file + suffix, { force: true });
      this.db = this.open();
    };
    try {
      swap(file);
      afterwards();
    } catch (error) {
      swap(previous);
      throw error;
    }
  }

  // --- Cuentas ---

  listUsers(): User[] {
    return this.all('SELECT * FROM users ORDER BY username').map(toUser);
  }

  getUser(id: string): User | null {
    const row = this.get('SELECT * FROM users WHERE id = ?', id);
    return row ? toUser(row) : null;
  }

  findUser(username: string): (User & { passwordHash: string }) | null {
    const row = this.get('SELECT * FROM users WHERE username = ?', username);
    return row ? { ...toUser(row), passwordHash: row.password_hash as string } : null;
  }

  countAdmins(): number {
    return Number(this.get("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'")?.n ?? 0);
  }

  createUser(username: string, passwordHash: string, role: UserRole): User {
    const id = randomUUID();
    this.run(
      'INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)',
      id,
      username,
      passwordHash,
      role,
      new Date().toISOString(),
    );
    return this.getUser(id) as User;
  }

  /** Cambiar la contraseña cierra las sesiones abiertas; las consolas siguen conectadas. */
  updateUser(
    id: string,
    changes: { passwordHash?: string; role?: UserRole; maxAge?: number | null },
  ): void {
    if (changes.role) this.run('UPDATE users SET role = ? WHERE id = ?', changes.role, id);
    if (changes.maxAge !== undefined) {
      this.run('UPDATE users SET max_age = ? WHERE id = ?', changes.maxAge, id);
    }
    if (changes.passwordHash) {
      this.run('UPDATE users SET password_hash = ? WHERE id = ?', changes.passwordHash, id);
      this.run('DELETE FROM sessions WHERE user_id = ?', id);
    }
  }

  /** Borra también sus sesiones y sus consolas. */
  deleteUser(id: string): boolean {
    return this.run('DELETE FROM users WHERE id = ?', id) > 0;
  }

  hiddenGames(userId: string): string[] {
    return this.all('SELECT game_id FROM hidden_games WHERE user_id = ?', userId).map(
      (row) => row.game_id as string,
    );
  }

  setHiddenGames(userId: string, gameIds: string[]): void {
    this.transaction(() => {
      this.run('DELETE FROM hidden_games WHERE user_id = ?', userId);
      this.run(
        `INSERT INTO hidden_games (user_id, game_id)
         SELECT ?, id FROM games WHERE id IN (SELECT value FROM json_each(?))`,
        userId,
        JSON.stringify(gameIds),
      );
    });
  }

  /** Con el último marcado primero. Si entre varias consolas hay más de `limit`, no salen los antiguos. */
  favorites(userId: string, limit: number): string[] {
    return this.all(
      'SELECT game_id FROM favorites WHERE user_id = ? ORDER BY position DESC LIMIT ?',
      userId,
      limit,
    ).map((row) => row.game_id as string);
  }

  /** `add` va del más antiguo al más reciente. Los juegos que ya no existen se ignoran. */
  changeFavorites(userId: string, { add, remove }: { add: string[]; remove: string[] }): void {
    this.transaction(() => {
      for (const id of remove) {
        this.run('DELETE FROM favorites WHERE user_id = ? AND game_id = ?', userId, id);
      }
      for (const id of add) {
        this.run(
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
    this.run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
    this.run(
      'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
      hashToken(token),
      userId,
      Date.now() + lifetimeMs,
    );
    return token;
  }

  sessionUser(token: string): User | null {
    const row = this.get(
      `SELECT users.* FROM sessions JOIN users ON users.id = sessions.user_id
       WHERE token_hash = ? AND expires_at > ?`,
      hashToken(token),
      Date.now(),
    );
    return row ? toUser(row) : null;
  }

  deleteSession(token: string): void {
    this.run('DELETE FROM sessions WHERE token_hash = ?', hashToken(token));
  }

  getSetting(key: string): string | null {
    return (this.get('SELECT value FROM settings WHERE key = ?', key)?.value as string) ?? null;
  }

  setSetting(key: string, value: string): void {
    this.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', key, value);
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
      scannedAt: null,
      locked: false,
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
    this.run('UPDATE sources SET name = ?, config = ? WHERE id = ?', source.name, open, source.id);
    // Los que no se pueden leer se conservan: volverían a servir con la clave anterior.
    if (!source.locked) this.run('UPDATE sources SET secrets = ? WHERE id = ?', sealed, source.id);
  }

  markScanned(id: string): void {
    this.run('UPDATE sources SET scanned_at = ? WHERE id = ?', new Date().toISOString(), id);
  }

  deleteSource(id: string): boolean {
    return this.run('DELETE FROM sources WHERE id = ?', id) > 0;
  }

  // --- Juegos ---

  listGames(query: GameQuery): Page<Game> {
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
    const filter = `WHERE ${where.join(' AND ')}`;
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

  /** Géneros con su número de juegos, de más a menos. */
  listGenres(viewer: Viewer): GenreCount[] {
    const visible = visibleTo(viewer);
    return this.all(
      `SELECT value AS name, COUNT(*) AS n FROM games, json_each(games.genres)
       WHERE missing = 0 AND ${visible.sql} GROUP BY value ORDER BY n DESC, value COLLATE NOCASE`,
      ...visible.params,
    ).map((row) => ({ name: row.name as string, count: Number(row.n) }));
  }

  /** Selección que cambia con la semilla y se mantiene mientras no cambie. */
  sampleGames(seed: number, limit: number, viewer: Viewer): Game[] {
    const visible = visibleTo(viewer);
    return this.all(
      `${SELECT_GAME} WHERE missing = 0 AND ${visible.sql}
       ORDER BY (games.rowid * 7919 + ?) * (games.rowid + ?) % 10007 LIMIT ?`,
      ...visible.params,
      seed,
      seed,
      limit,
    ).map(toGame);
  }

  /** Juegos añadidos después de una fecha, o con actualizaciones o DLC que lo fueron. */
  gamesSince(since: string, limit: number, viewer: Viewer): Game[] {
    const visible = visibleTo(viewer);
    const newest = `max(games.added_at, COALESCE((SELECT MAX(addons.added_at) FROM addons
      WHERE addons.game_id = games.id AND addons.missing = 0), ''))`;
    return this.all(
      `${SELECT_GAME} WHERE missing = 0 AND ${visible.sql} AND ${newest} > ?
       ORDER BY ${newest} DESC, games.id LIMIT ?`,
      ...visible.params,
      since,
      limit,
    ).map(toGame);
  }

  listTraits(viewer: Viewer): GameTraits[] {
    const visible = visibleTo(viewer);
    return this.all(
      `SELECT id, title, genres, developer, platform, year, score FROM games
       WHERE missing = 0 AND ${visible.sql}`,
      ...visible.params,
    ).map((row) => ({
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
  gamesById(ids: readonly string[]): Game[] {
    return this.all(
      `${SELECT_GAME} WHERE games.id IN (SELECT value FROM json_each(?))`,
      JSON.stringify(ids),
    ).map(toGame);
  }

  /** Juegos sin información: los nunca buscados o, con `retry`, también los que no se encontraron. */
  gamesWithoutInfo(retry: boolean): string[] {
    const filter = `info_checked_at IS NULL${retry ? " OR description = ''" : ''}`;
    return this.all(`SELECT id FROM games WHERE ${filter} ORDER BY added_at DESC`).map(
      (row) => row.id as string,
    );
  }

  getGame(id: string): Game | null {
    const row = this.get(`${SELECT_GAME} WHERE games.id = ?`, id);
    return row ? toGame(row) : null;
  }

  canSee(viewer: Viewer, gameId: string): boolean {
    const visible = visibleTo(viewer);
    const sql = `SELECT 1 FROM games WHERE id = ? AND ${visible.sql}`;
    return this.get(sql, gameId, ...visible.params) !== undefined;
  }

  findGame(sourceId: string, path: string): Game | null {
    const row = this.get(`${SELECT_GAME} WHERE source_id = ? AND path = ?`, sourceId, path);
    return row ? toGame(row) : null;
  }

  /** El juego perdido que coincide con un fichero nuevo del mismo origen: se movió o se renombró. */
  findMoved(sourceId: string, sizeBytes: number | null, contentId: string | null): Game | null {
    if (sizeBytes === null || contentId === null) return null;
    const row = this.get(
      `${SELECT_GAME} WHERE missing = 1 AND source_id = ? AND size_bytes = ? AND content_id = ?`,
      sourceId,
      sizeBytes,
      contentId,
    );
    return row ? toGame(row) : null;
  }

  /** Lo que hay en el catálogo de un origen: juegos, actualizaciones y DLC. */
  listFiles(sourceId: string): PackageFile[] {
    return this.all(
      `SELECT id, source_id, path, format, missing FROM games WHERE source_id = ?
       UNION ALL SELECT id, source_id, path, 'pkg', missing FROM addons WHERE source_id = ?`,
      sourceId,
      sourceId,
    ).map((row) => ({
      id: row.id as string,
      sourceId: row.source_id as string,
      path: row.path as string,
      format: row.format as GameFormat,
      missing: row.missing === 1,
    }));
  }

  /** Todo lo que está en su origen. */
  listStored(): StoredFile[] {
    return this.all(
      `SELECT id, source_id, path, 'game' AS kind, NULL AS game_id, title, title_id, version,
         platform, size_bytes FROM games WHERE missing = 0
       UNION ALL SELECT id, source_id, path, kind, game_id, title, title_id, version,
         NULL, size_bytes FROM addons WHERE missing = 0 ORDER BY title COLLATE NOCASE, path`,
    ).map((row) => ({
      id: row.id as string,
      sourceId: row.source_id as string,
      path: row.path as string,
      kind: row.kind as StoredFile['kind'],
      gameId: row.game_id as string | null,
      title: row.title as string,
      titleId: row.title_id as string | null,
      version: row.version as string | null,
      platform: row.platform as Platform | null,
      sizeBytes: row.size_bytes as number | null,
    }));
  }

  /** Cuenta una instalación terminada en una consola. */
  countInstall(gameId: string): void {
    this.run('UPDATE games SET installs = installs + 1 WHERE id = ?', gameId);
  }

  mostInstalled(limit: number): { id: string; title: string; installs: number }[] {
    return this.all(
      `SELECT id, title, installs FROM games WHERE installs > 0
       ORDER BY installs DESC, title COLLATE NOCASE LIMIT ?`,
      limit,
    ).map((row) => ({
      id: row.id as string,
      title: row.title as string,
      installs: Number(row.installs),
    }));
  }

  /** Los identificadores no se repiten entre tablas: solo cambia una fila. */
  setMissing(id: string, missing: boolean): void {
    for (const table of ['games', 'addons']) {
      this.run(`UPDATE ${table} SET missing = ? WHERE id = ?`, missing ? 1 : 0, id);
    }
  }

  /** Títulos de lo que ya no está en su origen. */
  listMissing(): string[] {
    return this.all(
      `SELECT title FROM games WHERE missing = 1
       UNION ALL SELECT title FROM addons WHERE missing = 1 ORDER BY title COLLATE NOCASE`,
    ).map((row) => row.title as string);
  }

  deleteMissing(): void {
    this.run('DELETE FROM games WHERE missing = 1');
    this.run('DELETE FROM addons WHERE missing = 1');
  }

  createGame(game: NewGame): Game {
    const id = randomUUID();
    this.run(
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
    return this.getGame(id) as Game;
  }

  updateGame(id: string, changes: GameChanges): Game | null {
    const keys = (Object.keys(changes) as (keyof GameChanges)[]).filter(
      (key) => changes[key] !== undefined,
    );
    if (keys.length > 0) {
      this.run(
        `UPDATE games SET ${keys.map((key) => `${GAME_COLUMNS[key]} = ?`).join(', ')} WHERE id = ?`,
        ...keys.map((key) => {
          const value = changes[key];
          return Array.isArray(value) ? JSON.stringify(value) : (value as SQLInputValue);
        }),
        id,
      );
    }
    return this.getGame(id);
  }

  deleteGame(id: string): boolean {
    return this.run('DELETE FROM games WHERE id = ?', id) > 0;
  }

  /** Como en `setMissing`, solo cambia una fila. */
  markClassified(id: string): void {
    for (const table of ['games', 'addons']) {
      this.run(`UPDATE ${table} SET classified = 1 WHERE id = ?`, id);
    }
  }

  // --- Colecciones ---

  listCollections(): Collection[] {
    return this.all(
      `SELECT collections.id, name, rules, json_group_array(game_id) FILTER (WHERE game_id IS NOT NULL) AS games
       FROM collections LEFT JOIN collection_games ON collection_id = collections.id
       GROUP BY collections.id ORDER BY position`,
    ).map((row) => {
      const rules = fromJson<CollectionRules>(row.rules);
      return {
        id: row.id as string,
        name: row.name as string,
        gameIds: rules ? this.matchingIds(rules) : (JSON.parse(row.games as string) as string[]),
        rules,
      };
    });
  }

  private matchingIds(rules: CollectionRules): string[] {
    const { sql, params } = matching(rules);
    return this.all(
      `SELECT id FROM games WHERE ${['missing = 0', ...sql].join(' AND ')}`,
      ...params,
    ).map((row) => row.id as string);
  }

  createCollection(name: string): string {
    const id = randomUUID();
    this.run(
      `INSERT INTO collections (id, name, position)
       VALUES (?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM collections))`,
      id,
      name,
    );
    return id;
  }

  /** Con `rules` pasa a ser automática y pierde los juegos elegidos; con null, vuelve a ser manual. */
  updateCollection(
    id: string,
    changes: { name?: string; gameIds?: string[]; rules?: CollectionRules | null },
  ): void {
    this.transaction(() => {
      if (changes.name !== undefined) {
        this.run('UPDATE collections SET name = ? WHERE id = ?', changes.name, id);
      }
      if (changes.rules !== undefined) {
        const rules = changes.rules && JSON.stringify(changes.rules);
        this.run('UPDATE collections SET rules = ? WHERE id = ?', rules, id);
      }
      if (!changes.gameIds && !changes.rules) return;
      this.run('DELETE FROM collection_games WHERE collection_id = ?', id);
      if (!changes.gameIds) return;
      this.run(
        `INSERT INTO collection_games (collection_id, game_id)
         SELECT ?, id FROM games WHERE id IN (SELECT value FROM json_each(?))`,
        id,
        JSON.stringify(changes.gameIds),
      );
    });
  }

  /** Las pone en el orden de `ids`. */
  sortCollections(ids: string[]): void {
    this.transaction(() => {
      for (const [index, id] of ids.entries()) {
        this.run('UPDATE collections SET position = ? WHERE id = ?', index + 1, id);
      }
    });
  }

  deleteCollection(id: string): boolean {
    return this.run('DELETE FROM collections WHERE id = ?', id) > 0;
  }

  // --- Actualizaciones y DLC ---

  /** Los de un juego o, con null, los que no se sabe de qué juego son. */
  listAddons(gameId: string | null): StoredAddon[] {
    if (gameId !== null) return this.addonsOf([gameId]).get(gameId) ?? [];
    return sortAddons(
      this.all('SELECT * FROM addons WHERE game_id IS NULL ORDER BY title COLLATE NOCASE'),
    );
  }

  /** Los de varios juegos en una sola consulta. No están los juegos que no tienen ninguno. */
  addonsOf(gameIds: readonly string[]): Map<string, StoredAddon[]> {
    const rows = this.all(
      `SELECT * FROM addons WHERE game_id IN (SELECT value FROM json_each(?))
       ORDER BY title COLLATE NOCASE`,
      JSON.stringify(gameIds),
    );
    const groups = Map.groupBy(rows, (row) => row.game_id as string);
    return new Map([...groups].map(([id, group]) => [id, sortAddons(group)]));
  }

  getAddon(id: string): StoredAddon | null {
    const row = this.get('SELECT * FROM addons WHERE id = ?', id);
    return row ? toAddon(row) : null;
  }

  findAddon(sourceId: string, path: string): StoredAddon | null {
    const row = this.get('SELECT * FROM addons WHERE source_id = ? AND path = ?', sourceId, path);
    return row ? toAddon(row) : null;
  }

  createAddon(addon: NewAddon): StoredAddon {
    const id = randomUUID();
    this.run(
      `INSERT INTO addons (id, game_id, source_id, path, kind, title, title_id, version,
         size_bytes, min_firmware, added_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      addon.gameId,
      addon.sourceId,
      addon.path,
      addon.kind,
      addon.title,
      addon.titleId,
      addon.version,
      addon.sizeBytes,
      addon.minFirmware,
      new Date().toISOString(),
    );
    return this.getAddon(id) as StoredAddon;
  }

  updateAddon(id: string, changes: AddonChanges): StoredAddon | null {
    const keys = (Object.keys(changes) as (keyof AddonChanges)[]).filter(
      (key) => changes[key] !== undefined,
    );
    if (keys.length > 0) {
      this.run(
        `UPDATE addons SET ${keys.map((key) => `${ADDON_COLUMNS[key]} = ?`).join(', ')} WHERE id = ?`,
        ...keys.map((key) => changes[key] as SQLInputValue),
        id,
      );
    }
    return this.getAddon(id);
  }

  deleteAddon(id: string): boolean {
    return this.run('DELETE FROM addons WHERE id = ?', id) > 0;
  }

  findGameByTitleId(titleId: string): Game | null {
    const row = this.get(`${SELECT_GAME} WHERE title_id = ? ORDER BY added_at LIMIT 1`, titleId);
    return row ? toGame(row) : null;
  }

  /** Da a un juego recién añadido los paquetes que lo estaban esperando. */
  adoptAddons(game: Game): void {
    if (game.titleId === null) return;
    this.run(
      'UPDATE addons SET game_id = ? WHERE game_id IS NULL AND title_id = ?',
      game.id,
      game.titleId,
    );
  }

  /** Con `keep` a false solo se guarda su dirección, si la tiene. */
  setCover(gameId: string, image: ImageData, origin: ImageOrigin, keep = true): void {
    this.run(
      `INSERT INTO covers (game_id, mime, data, url, updated_at, origin, ratio)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (game_id) DO UPDATE SET mime = excluded.mime, data = excluded.data,
         url = excluded.url, updated_at = excluded.updated_at, origin = excluded.origin,
         ratio = excluded.ratio`,
      gameId,
      image.mime,
      savedData(image, keep),
      image.url ?? null,
      Date.now(),
      origin,
      imageRatio(image.data),
    );
  }

  getCover(gameId: string): StoredImage | null {
    const row = this.get('SELECT mime, data, url FROM covers WHERE game_id = ?', gameId);
    return row ? toImage(row) : null;
  }

  // --- Fondos y capturas ---

  listMedia(gameId: string): MediaRef[] {
    return this.mediaOf([gameId]).get(gameId) ?? [];
  }

  /** Como `addonsOf`. */
  mediaOf(gameIds: readonly string[]): Map<string, MediaRef[]> {
    const rows = this.all(
      `SELECT id, game_id, kind, origin FROM media
       WHERE game_id IN (SELECT value FROM json_each(?)) ORDER BY kind, position`,
      JSON.stringify(gameIds),
    );
    const groups = Map.groupBy(rows, (row) => row.game_id as string);
    return new Map([...groups].map(([id, group]) => [id, group.map(toMediaRef)]));
  }

  /** `keep`, como en `setCover`. */
  addMedia(
    gameId: string,
    kind: MediaKind,
    image: ImageData,
    origin: ImageOrigin,
    keep = true,
  ): void {
    this.run(
      `INSERT INTO media (id, game_id, kind, origin, position, mime, data, url)
       VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM media WHERE game_id = ?),
         ?, ?, ?)`,
      randomUUID(),
      gameId,
      kind,
      origin,
      gameId,
      image.mime,
      savedData(image, keep),
      image.url ?? null,
    );
  }

  getMedia(gameId: string, id: string): StoredImage | null {
    const row = this.get(
      'SELECT mime, data, url FROM media WHERE id = ? AND game_id = ?',
      id,
      gameId,
    );
    return row ? toImage(row) : null;
  }

  listRemoteImages(): RemoteImage[] {
    return this.all(
      `SELECT 'covers' AS source, game_id AS id, url FROM covers
         WHERE url IS NOT NULL AND length(data) = 0
       UNION ALL SELECT 'media', id, url FROM media WHERE url IS NOT NULL AND length(data) = 0`,
    ).map((row) => ({
      table: row.source as RemoteImage['table'],
      id: row.id as string,
      url: row.url as string,
    }));
  }

  /** No hace nada si entretanto cambió por otra. */
  keepImage({ table, id, url }: RemoteImage, { mime, data }: ImageData): void {
    const key = table === 'covers' ? 'game_id' : 'id';
    this.run(
      `UPDATE ${table} SET mime = ?, data = ? WHERE ${key} = ? AND url = ?`,
      mime,
      data,
      id,
      url,
    );
  }

  // --- Tráilers ---

  getTrailer(gameId: string): Trailer | null {
    const row = this.get('SELECT * FROM trailers WHERE game_id = ?', gameId);
    return row ? toTrailer(row) : null;
  }

  listTrailers(): Trailer[] {
    return this.all('SELECT * FROM trailers').map(toTrailer);
  }

  /** El identificador cambia con la dirección: es también el nombre del fichero guardado. */
  setTrailer(gameId: string, url: string | null): void {
    if (url !== null && this.getTrailer(gameId)?.url === url) return;
    this.run('DELETE FROM trailers WHERE game_id = ?', gameId);
    if (url === null) return;
    this.run('INSERT INTO trailers (game_id, id, url) VALUES (?, ?, ?)', gameId, randomUUID(), url);
  }

  deleteMedia(gameId: string, id: string): boolean {
    return this.run('DELETE FROM media WHERE id = ? AND game_id = ?', id, gameId) > 0;
  }

  deleteMediaFrom(gameId: string, origin: ImageOrigin): void {
    this.run('DELETE FROM media WHERE game_id = ? AND origin = ?', gameId, origin);
  }

  /** Aplica todos los cambios o ninguno. */
  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  // --- Consolas emparejadas ---

  listDevices(): Device[] {
    return this.all(
      `SELECT devices.*, users.username FROM devices LEFT JOIN users ON users.id = devices.user_id
       ORDER BY devices.created_at DESC`,
    ).map((row) => ({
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
  setDeviceInfo(id: string, info: ConsoleInfo): void {
    this.run('UPDATE devices SET info = ? WHERE id = ?', JSON.stringify(info), id);
  }

  setDeviceReport(id: string, checks: ConsoleCheck[]): void {
    const report: ConsoleReport = { at: new Date().toISOString(), checks };
    this.run('UPDATE devices SET report = ? WHERE id = ?', JSON.stringify(report), id);
  }

  /** El juego del catálogo que corresponde a cada ID de consola. */
  gamesByTitleId(titleIds: readonly string[]): Map<string, string> {
    const rows = this.all(
      `SELECT title_id, id FROM games WHERE title_id IN (SELECT value FROM json_each(?))
       ORDER BY missing, added_at`,
      JSON.stringify(titleIds),
    );
    // Gana el primero, así que se recorren del revés.
    return new Map(rows.reverse().map((row) => [row.title_id as string, row.id as string]));
  }

  getDevice(id: string): { user: User | null } | null {
    const row = this.get('SELECT user_id FROM devices WHERE id = ?', id);
    if (!row) return null;
    return { user: row.user_id === null ? null : this.getUser(row.user_id as string) };
  }

  /** El token solo se conoce en este momento: en la base de datos queda su resumen. */
  createDevice(name: string, userId: string): string {
    const token = newToken();
    this.run(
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
  touchDevice(token: string): { id: string; user: User | null } | null {
    const row = this.get(
      'SELECT id, user_id, last_seen_at FROM devices WHERE token_hash = ?',
      hashToken(token),
    );
    if (!row) return null;
    const lastSeen = row.last_seen_at === null ? 0 : Date.parse(row.last_seen_at as string);
    if (Date.now() - lastSeen > 60_000) {
      this.run(
        'UPDATE devices SET last_seen_at = ? WHERE id = ?',
        new Date().toISOString(),
        row.id as string,
      );
    }
    // Empieza otra visita: lo nuevo es lo que ha llegado desde la anterior.
    if (lastSeen > 0 && Date.now() - lastSeen > VISIT_GAP_MS) {
      this.run(
        'UPDATE devices SET news_since = ? WHERE id = ?',
        row.last_seen_at as string,
        row.id as string,
      );
    }
    const user = row.user_id === null ? null : this.getUser(row.user_id as string);
    return { id: row.id as string, user };
  }

  /** Cuándo terminó la visita anterior de una consola, o null si es la primera. */
  newsSince(deviceId: string): string | null {
    const row = this.get('SELECT news_since FROM devices WHERE id = ?', deviceId);
    return (row?.news_since as string | null | undefined) ?? null;
  }

  /** Las consolas emparejadas antes de que hubiera cuentas pasan a ser de este usuario. */
  adoptDevices(userId: string): void {
    this.run('UPDATE devices SET user_id = ? WHERE user_id IS NULL', userId);
  }

  deleteDevice(id: string): boolean {
    return this.run('DELETE FROM devices WHERE id = ?', id) > 0;
  }

  // --- Interno ---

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
    let locked = false;
    if (row.secrets !== null) {
      try {
        secrets = JSON.parse(this.box.decrypt(row.secrets as string)) as Record<string, unknown>;
      } catch {
        locked = true;
      }
    }
    return {
      id: row.id as string,
      name: row.name as string,
      kind: row.kind as SourceKind,
      config: { ...(JSON.parse(row.config as string) as Record<string, unknown>), ...secrets },
      createdAt: row.created_at as string,
      scannedAt: row.scanned_at as string | null,
      locked,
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
