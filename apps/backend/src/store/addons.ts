import { randomUUID } from 'node:crypto';
import type { SQLInputValue } from 'node:sqlite';
import { type AddonKind, compareVersions, type IntegrityState } from '@vault5/contracts';
import type { Database, Row } from './database.ts';
import type { PackageFile } from './files.ts';
import type { Game } from './games.ts';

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

/** Actualizaciones y DLC. */
export class AddonStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  /** Los de un juego o, con null, los que no se sabe de qué juego son. */
  list(gameId: string | null): StoredAddon[] {
    if (gameId !== null) return this.of([gameId]).get(gameId) ?? [];
    return sortAddons(
      this.db.all('SELECT * FROM addons WHERE game_id IS NULL ORDER BY title COLLATE NOCASE'),
    );
  }

  /** Los de varios juegos en una sola consulta. No están los juegos que no tienen ninguno. */
  of(gameIds: readonly string[]): Map<string, StoredAddon[]> {
    const rows = this.db.all(
      `SELECT * FROM addons WHERE game_id IN (SELECT value FROM json_each(?))
       ORDER BY title COLLATE NOCASE`,
      JSON.stringify(gameIds),
    );
    const groups = Map.groupBy(rows, (row) => row.game_id as string);
    return new Map([...groups].map(([id, group]) => [id, sortAddons(group)]));
  }

  get(id: string): StoredAddon | null {
    const row = this.db.get('SELECT * FROM addons WHERE id = ?', id);
    return row ? toAddon(row) : null;
  }

  find(sourceId: string, path: string): StoredAddon | null {
    const row = this.db.get(
      'SELECT * FROM addons WHERE source_id = ? AND path = ?',
      sourceId,
      path,
    );
    return row ? toAddon(row) : null;
  }

  create(addon: NewAddon): StoredAddon {
    const id = randomUUID();
    this.db.run(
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
    return this.get(id) as StoredAddon;
  }

  update(id: string, changes: AddonChanges): StoredAddon | null {
    const keys = (Object.keys(changes) as (keyof AddonChanges)[]).filter(
      (key) => changes[key] !== undefined,
    );
    if (keys.length > 0) {
      this.db.run(
        `UPDATE addons SET ${keys.map((key) => `${ADDON_COLUMNS[key]} = ?`).join(', ')} WHERE id = ?`,
        ...keys.map((key) => changes[key] as SQLInputValue),
        id,
      );
    }
    return this.get(id);
  }

  delete(id: string): boolean {
    return this.db.run('DELETE FROM addons WHERE id = ?', id) > 0;
  }

  /** Da a un juego recién añadido los paquetes que lo estaban esperando. */
  adopt(game: Game): void {
    if (game.titleId === null) return;
    this.db.run(
      'UPDATE addons SET game_id = ? WHERE game_id IS NULL AND title_id = ?',
      game.id,
      game.titleId,
    );
  }
}
