import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, type ReadStream } from 'node:fs';
import { chmod, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';
import { ApiError, notFound } from './errors.ts';
import { MIGRATIONS, type Store } from './store.ts';
import { t } from './i18n.ts';

/** `previa` es la que se hace sola antes de restaurar otra, por si hay que volver atrás. */
const KINDS = ['manual', 'auto', 'previa', 'subida'] as const;
export type BackupKind = (typeof KINDS)[number];

export interface Backup {
  name: string;
  kind: BackupKind;
  createdAt: string;
  sizeBytes: number;
}

const NAME = new RegExp(
  `^vault5-(\\d{4}-\\d\\d-\\d\\d)T(\\d\\d)-(\\d\\d)-(\\d\\d)-(\\d{3})-(${KINDS.join('|')})\\.sqlite$`,
);
/** Las que se guardan de cada tipo que se crea solo. Las demás solo las borra el usuario. */
const KEPT: Partial<Record<BackupKind, number>> = { auto: 7, previa: 3 };
const SETTING = 'backup-days';
const DEFAULT_DAYS = 7;
const DAY_MS = 24 * 60 * 60_000;
const CHECK_MS = 60_000;
/** Tras un fallo, por ejemplo con el disco lleno, no se insiste cada minuto. */
const RETRY_MS = 60 * 60_000;
export const MAX_UPLOAD_BYTES = 4 * 1024 ** 3;
const HEADER = Buffer.from('SQLite format 3\0', 'latin1');

function describe(name: string): Omit<Backup, 'sizeBytes'> | null {
  const [, day, hours, minutes, seconds, ms, kind] = NAME.exec(name) ?? [];
  if (kind === undefined) return null;
  return {
    name,
    kind: kind as BackupKind,
    createdAt: `${day}T${hours}:${minutes}:${seconds}.${ms}Z`,
  };
}

const invalid = (message: string) => new ApiError(400, 'INVALID_BACKUP', message);

/** Comprueba que es una copia entera de Vault5 y que esta versión la entiende. */
function validate(file: string): void {
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(file);
    const all = (sql: string) => db?.prepare(sql).all() as Record<string, unknown>[];
    // Queda en un solo fichero, sin los que acompañan a una base de datos en uso.
    db.exec('PRAGMA trusted_schema = OFF; PRAGMA journal_mode = DELETE;');
    if (all('PRAGMA integrity_check')[0]?.integrity_check !== 'ok') {
      throw invalid(t`La copia está dañada.`);
    }
    const objects = all('SELECT type, name FROM sqlite_schema');
    const has = (name: string) =>
      objects.some((item) => item.type === 'table' && item.name === name);
    const version = Number(all('PRAGMA user_version')[0]?.user_version ?? 0);
    const strange = objects.some(({ type }) => type !== 'table' && type !== 'index');
    if (version < 1 || strange || !has('games') || !has('sources')) {
      throw invalid(t`El fichero no es una copia de Vault5.`);
    }
    if (version > MIGRATIONS.length) {
      throw invalid(
        t`La copia es de una versión de Vault5 más reciente. Actualiza antes el servidor.`,
      );
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw invalid(t`El fichero no es una copia de Vault5, o está dañado.`);
  } finally {
    db?.close();
  }
}

/**
 * Copias de la base de datos: catálogo, imágenes, cuentas, orígenes y ajustes. Los juegos no entran.
 * Se guardan en la carpeta de datos y se pueden descargar.
 */
export class Backups {
  private readonly store: Store;
  private readonly dir: string;
  private readonly onRestored: () => void;
  private readonly timer: NodeJS.Timeout;
  /** De una en una: restaurar cierra la base de datos que otra podría estar leyendo. */
  private tail: Promise<unknown> = Promise.resolve();
  private failedAt = 0;

  constructor(store: Store, dir: string, onRestored: () => void) {
    this.store = store;
    this.dir = dir;
    this.onRestored = onRestored;
    this.timer = setInterval(() => void this.check(new Date()).catch(() => undefined), CHECK_MS);
    this.timer.unref();
  }

  /** Días entre copias automáticas; 0 si solo se hacen a mano. */
  get days(): number {
    return Number(this.store.settings.get(SETTING) ?? DEFAULT_DAYS);
  }

  set days(value: number) {
    this.store.settings.set(SETTING, String(value));
  }

  /** De la más nueva a la más antigua. */
  async list(): Promise<Backup[]> {
    const names = await readdir(this.dir).catch(() => []);
    const found = await Promise.all(
      names.map(async (name) => {
        const backup = describe(name);
        const size = backup && (await stat(join(this.dir, name)).catch(() => null))?.size;
        return backup && typeof size === 'number' ? [{ ...backup, sizeBytes: size }] : [];
      }),
    );
    return found.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  create(kind: BackupKind): Promise<Backup> {
    return this.queue(() => this.save(kind));
  }

  /** Hace la copia automática si ya toca. */
  async check(now: Date): Promise<void> {
    const { days } = this;
    if (days === 0 || now.getTime() - this.failedAt < RETRY_MS) return;
    const last = (await this.list()).find(({ kind }) => kind === 'auto');
    if (last && now.getTime() - Date.parse(last.createdAt) < days * DAY_MS) return;
    try {
      await this.create('auto');
    } catch (error) {
      this.failedAt = now.getTime();
      throw error;
    }
  }

  async open(name: string): Promise<{ backup: Backup; stream: ReadStream }> {
    const backup = await this.find(name);
    return { backup, stream: createReadStream(join(this.dir, name)) };
  }

  async remove(name: string): Promise<void> {
    await this.find(name);
    await rm(join(this.dir, name));
  }

  /** Guarda una copia descargada antes. Se comprueba aquí: la lista solo tiene copias válidas. */
  async upload(input: Readable): Promise<Backup> {
    const file = await this.temporary();
    let size = 0;
    let start = Buffer.alloc(0);
    // Tras un fallo se sigue leyendo sin guardar: cortar la petición dejaría al panel sin respuesta.
    let failure: ApiError | null = null;
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        if (start.length < HEADER.length) start = Buffer.concat([start, chunk]);
        const wrong =
          start.length >= HEADER.length && !start.subarray(0, HEADER.length).equals(HEADER);
        if (wrong) failure ??= invalid(t`El fichero no es una copia de Vault5.`);
        if (size > MAX_UPLOAD_BYTES) failure ??= invalid(t`El fichero es demasiado grande.`);
        done(null, failure ? undefined : chunk);
      },
    });
    try {
      await pipeline(input, limit, createWriteStream(file, { mode: 0o600 }));
      if (failure) throw failure as ApiError;
      validate(file);
      return await this.keep(file, 'subida');
    } finally {
      await rm(file, { force: true });
    }
  }

  /** Sustituye todos los datos por los de la copia. Antes guarda los actuales. */
  restore(name: string, isBusy: () => boolean): Promise<void> {
    return this.queue(async () => {
      await this.find(name);
      const assertIdle = () => {
        if (!isBusy()) return;
        throw new ApiError(
          409,
          'JOBS_RUNNING',
          t`Hay trabajos en marcha. Espera a que terminen o cancélalos antes de restaurar.`,
        );
      };
      assertIdle();
      const previous = await this.save('previa', name);
      assertIdle();
      this.store.replaceWith(join(this.dir, name), join(this.dir, previous.name), this.onRestored);
    });
  }

  async close(): Promise<void> {
    clearInterval(this.timer);
    await this.tail;
  }

  private queue<T>(work: () => Promise<T>): Promise<T> {
    const result = this.tail.then(work);
    this.tail = result.catch(() => undefined);
    return result;
  }

  private async save(kind: BackupKind, except?: string): Promise<Backup> {
    const file = await this.temporary();
    try {
      await this.store.copyTo(file);
      validate(file);
      const saved = await this.keep(file, kind);
      await this.prune(kind, except);
      return saved;
    } finally {
      await rm(file, { force: true });
    }
  }

  private async temporary(): Promise<string> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    return join(this.dir, `.${randomUUID()}.tmp`);
  }

  private async keep(file: string, kind: BackupKind): Promise<Backup> {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('Z', '');
    const name = `vault5-${stamp}-${kind}.sqlite`;
    // Lleva las contraseñas cifradas y los resúmenes de las cuentas.
    await chmod(file, 0o600);
    await rename(file, join(this.dir, name));
    return this.find(name);
  }

  private async prune(kind: BackupKind, except?: string): Promise<void> {
    const kept = KEPT[kind];
    if (kept === undefined) return;
    const old = (await this.list()).filter((backup) => backup.kind === kind).slice(kept);
    for (const { name } of old) if (name !== except) await rm(join(this.dir, name));
  }

  private async find(name: string): Promise<Backup> {
    const backup = (await this.list()).find((item) => item.name === name);
    if (!backup) throw notFound(t`La copia`);
    return backup;
  }
}
