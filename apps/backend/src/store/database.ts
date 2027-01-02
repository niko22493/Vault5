import { copyFileSync, rmSync } from 'node:fs';
import { backup, DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { imageRatio } from '../pkg-metadata.ts';
import { migrate } from './migrations.ts';

export type Row = Record<string, unknown>;

export const fromJson = <T>(value: unknown): T | null =>
  typeof value === 'string' ? (JSON.parse(value) as T) : null;

/** Sin mayúsculas ni acentos: con el mando se busca «cartografos», no «Cartógrafos». */
export const plain = (text: unknown) =>
  typeof text === 'string' ? text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase() : null;

/**
 * La conexión con SQLite. Cada parte del catálogo usa la misma, que cambia por otra al restaurar una copia.
 */
export class Database {
  private db: DatabaseSync;
  private readonly file: string;

  constructor(file: string) {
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

  all(sql: string, ...params: SQLInputValue[]): Row[] {
    return this.db.prepare(sql).all(...params) as Row[];
  }

  get(sql: string, ...params: SQLInputValue[]): Row | undefined {
    return this.db.prepare(sql).get(...params) as Row | undefined;
  }

  run(sql: string, ...params: SQLInputValue[]): number {
    return Number(this.db.prepare(sql).run(...params).changes);
  }
}
