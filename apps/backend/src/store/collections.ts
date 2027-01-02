import { randomUUID } from 'node:crypto';
import type { SQLInputValue } from 'node:sqlite';
import type { GameSort, Platform } from '@vault5/contracts';
import { type Database, fromJson } from './database.ts';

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

export function matching(rules: CollectionRules): { sql: string[]; params: SQLInputValue[] } {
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

/** Colecciones, hechas a mano o con reglas. */
export class CollectionStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  list(): Collection[] {
    return this.db
      .all(
        `SELECT collections.id, name, rules, json_group_array(game_id) FILTER (WHERE game_id IS NOT NULL) AS games
       FROM collections LEFT JOIN collection_games ON collection_id = collections.id
       GROUP BY collections.id ORDER BY position`,
      )
      .map((row) => {
        const rules = fromJson<CollectionRules>(row.rules);
        return {
          id: row.id as string,
          name: row.name as string,
          gameIds: rules ? this.matchingIds(rules) : (JSON.parse(row.games as string) as string[]),
          rules,
        };
      });
  }

  create(name: string): string {
    const id = randomUUID();
    this.db.run(
      `INSERT INTO collections (id, name, position)
       VALUES (?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM collections))`,
      id,
      name,
    );
    return id;
  }

  /** Con `rules` pasa a ser automática y pierde los juegos elegidos; con null, vuelve a ser manual. */
  update(
    id: string,
    changes: { name?: string; gameIds?: string[]; rules?: CollectionRules | null },
  ): void {
    this.db.transaction(() => {
      if (changes.name !== undefined) {
        this.db.run('UPDATE collections SET name = ? WHERE id = ?', changes.name, id);
      }
      if (changes.rules !== undefined) {
        const rules = changes.rules && JSON.stringify(changes.rules);
        this.db.run('UPDATE collections SET rules = ? WHERE id = ?', rules, id);
      }
      if (!changes.gameIds && !changes.rules) return;
      this.db.run('DELETE FROM collection_games WHERE collection_id = ?', id);
      if (!changes.gameIds) return;
      this.db.run(
        `INSERT INTO collection_games (collection_id, game_id)
         SELECT ?, id FROM games WHERE id IN (SELECT value FROM json_each(?))`,
        id,
        JSON.stringify(changes.gameIds),
      );
    });
  }

  /** A diferencia de `update`, no toca los demás juegos que tenga. */
  addGames(id: string, gameIds: string[]): void {
    this.db.run(
      `INSERT OR IGNORE INTO collection_games (collection_id, game_id)
       SELECT ?, id FROM games WHERE id IN (SELECT value FROM json_each(?))`,
      id,
      JSON.stringify(gameIds),
    );
  }

  removeGames(id: string, gameIds: string[]): void {
    this.db.run(
      `DELETE FROM collection_games
       WHERE collection_id = ? AND game_id IN (SELECT value FROM json_each(?))`,
      id,
      JSON.stringify(gameIds),
    );
  }

  /** Las pone en el orden de `ids`. */
  sort(ids: string[]): void {
    this.db.transaction(() => {
      for (const [index, id] of ids.entries()) {
        this.db.run('UPDATE collections SET position = ? WHERE id = ?', index + 1, id);
      }
    });
  }

  delete(id: string): boolean {
    return this.db.run('DELETE FROM collections WHERE id = ?', id) > 0;
  }

  private matchingIds(rules: CollectionRules): string[] {
    const { sql, params } = matching(rules);
    return this.db
      .all(`SELECT id FROM games WHERE ${['missing = 0', ...sql].join(' AND ')}`, ...params)
      .map((row) => row.id as string);
  }
}
