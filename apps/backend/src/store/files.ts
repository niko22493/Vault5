import type { AddonKind, GameFormat, Platform } from '@vault5/contracts';
import type { Database } from './database.ts';

/** Fichero de un origen que se puede descargar: un juego o algo que se instala encima. */
export interface PackageFile {
  id: string;
  sourceId: string;
  path: string;
  format: GameFormat;
  /** El último escaneo no encontró el fichero en su origen. */
  missing: boolean;
}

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

/** Ficheros de los orígenes, sean juegos, actualizaciones o DLC. */
export class FileStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /** Lo que hay en el catálogo de un origen: juegos, actualizaciones y DLC. */
  list(sourceId: string): PackageFile[] {
    return this.db
      .all(
        `SELECT id, source_id, path, format, missing FROM games WHERE source_id = ?
       UNION ALL SELECT id, source_id, path, 'pkg', missing FROM addons WHERE source_id = ?`,
        sourceId,
        sourceId,
      )
      .map((row) => ({
        id: row.id as string,
        sourceId: row.source_id as string,
        path: row.path as string,
        format: row.format as GameFormat,
        missing: row.missing === 1,
      }));
  }

  /** Todo lo que está en su origen. */
  stored(): StoredFile[] {
    return this.db
      .all(
        `SELECT id, source_id, path, 'game' AS kind, NULL AS game_id, title, title_id, version,
         platform, size_bytes FROM games WHERE missing = 0
       UNION ALL SELECT id, source_id, path, kind, game_id, title, title_id, version,
         NULL, size_bytes FROM addons WHERE missing = 0 ORDER BY title COLLATE NOCASE, path`,
      )
      .map((row) => ({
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

  /** Los identificadores no se repiten entre tablas: solo cambia una fila. */
  setMissing(id: string, missing: boolean): void {
    for (const table of ['games', 'addons']) {
      this.db.run(`UPDATE ${table} SET missing = ? WHERE id = ?`, missing ? 1 : 0, id);
    }
  }

  /** Títulos de lo que ya no está en su origen. */
  missingTitles(): string[] {
    return this.db
      .all(
        `SELECT title FROM games WHERE missing = 1
       UNION ALL SELECT title FROM addons WHERE missing = 1 ORDER BY title COLLATE NOCASE`,
      )
      .map((row) => row.title as string);
  }

  deleteMissing(): void {
    this.db.run('DELETE FROM games WHERE missing = 1');
    this.db.run('DELETE FROM addons WHERE missing = 1');
  }

  /** Como en `setMissing`, solo cambia una fila. */
  markClassified(id: string): void {
    for (const table of ['games', 'addons']) {
      this.db.run(`UPDATE ${table} SET classified = 1 WHERE id = ?`, id);
    }
  }
}
