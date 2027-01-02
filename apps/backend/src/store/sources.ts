import { randomUUID } from 'node:crypto';
import type { SecretBox } from '../crypto.ts';
import { providerFor, type SourceKind } from '../providers/registry.ts';
import type { Database, Row } from './database.ts';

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

/** Orígenes. Sus secretos se guardan cifrados. */
export class SourceStore {
  private readonly db: Database;
  private readonly box: SecretBox;

  constructor(db: Database, box: SecretBox) {
    this.db = db;
    this.box = box;
  }

  list(): Source[] {
    return this.db
      .all('SELECT * FROM sources ORDER BY name COLLATE NOCASE')
      .map((row) => this.toSource(row));
  }

  get(id: string): Source | null {
    const row = this.db.get('SELECT * FROM sources WHERE id = ?', id);
    return row ? this.toSource(row) : null;
  }

  create(name: string, kind: SourceKind, config: Record<string, unknown>): Source {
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
    this.db.run(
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

  update(source: Source): void {
    const { open, sealed } = this.splitSecrets(source.kind, source.config);
    this.db.run(
      'UPDATE sources SET name = ?, config = ? WHERE id = ?',
      source.name,
      open,
      source.id,
    );
    // Los que no se pueden leer se conservan: volverían a servir con la clave anterior.
    if (!source.locked)
      this.db.run('UPDATE sources SET secrets = ? WHERE id = ?', sealed, source.id);
  }

  markScanned(id: string): void {
    this.db.run('UPDATE sources SET scanned_at = ? WHERE id = ?', new Date().toISOString(), id);
  }

  delete(id: string): boolean {
    return this.db.run('DELETE FROM sources WHERE id = ?', id) > 0;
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
}
