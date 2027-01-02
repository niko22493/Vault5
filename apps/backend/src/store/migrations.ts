import type { DatabaseSync } from 'node:sqlite';
import { t } from '../i18n.ts';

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
  // Con los nombres de entonces: lo que pasó se sigue contando aunque se borre la cuenta o la consola.
  `CREATE TABLE activity (
     id INTEGER PRIMARY KEY,
     at TEXT NOT NULL,
     username TEXT,
     device_id TEXT NOT NULL,
     device TEXT NOT NULL,
     game_id TEXT REFERENCES games(id) ON DELETE SET NULL,
     title TEXT NOT NULL,
     failure TEXT
   ) STRICT;
   CREATE INDEX activity_game ON activity(game_id);`,
];

export function migrate(db: DatabaseSync): void {
  const current = Number(db.prepare('PRAGMA user_version').get()?.user_version ?? 0);
  if (current > MIGRATIONS.length) {
    throw new Error(t`La base de datos es de una versión de Vault5 más reciente que esta.`);
  }
  for (const [offset, sql] of MIGRATIONS.slice(current).entries()) {
    db.exec(`BEGIN; ${sql} PRAGMA user_version = ${current + offset + 1}; COMMIT;`);
  }
}
