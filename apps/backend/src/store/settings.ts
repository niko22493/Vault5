import type { Database } from './database.ts';

/** Ajustes sueltos, cada uno con su clave. */
export class SettingStore {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  get(key: string): string | null {
    return (this.db.get('SELECT value FROM settings WHERE key = ?', key)?.value as string) ?? null;
  }

  set(key: string, value: string): void {
    this.db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', key, value);
  }
}
