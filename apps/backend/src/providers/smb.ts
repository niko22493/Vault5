import { Readable } from 'node:stream';
import { z } from 'zod';
import { connectSmb, type SmbConnection, type SmbFile, type SmbSession } from './smb-session.ts';
import {
  SourceError,
  errorCode,
  joinPath,
  toSourceError,
  type ByteRange,
  type SourceEntry,
  type SourceProvider,
  type SourceStat,
} from './types.ts';

/** 64 KiB es el máximo que consume un solo crédito SMB2. */
const CHUNK = 64 * 1024;
/** Lecturas en vuelo: ocultan la latencia sin acumular más de 512 KiB por descarga. */
const WINDOW = 8;

export const smbConfigSchema = z.object({
  host: z.string().min(1).max(253),
  port: z.coerce.number().int().min(1).max(65535).default(445),
  share: z.string().regex(/^[^/\\]{1,80}$/, 'Escribe solo el nombre del recurso compartido.'),
  path: z.string().default(''),
  domain: z.string().default(''),
  username: z.string().min(1),
  password: z.string().default(''),
  encryption: z.enum(['if-offered', 'required']).default('if-offered'),
});
export type SmbConfig = z.infer<typeof smbConfigSchema>;

async function readFully(file: SmbFile, offset: number, length: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let read = 0;
  while (read < length) {
    const part = await file.read(offset + read, length - read);
    if (part.length === 0) {
      throw new SourceError('PROTOCOL', 'El fichero terminó antes de lo esperado.');
    }
    parts.push(part);
    read += part.length;
  }
  return parts.length === 1 && parts[0] ? parts[0] : Buffer.concat(parts);
}

/** Emite los bloques en orden; al ser un generador, solo avanza cuando el consumidor pide datos. */
export async function* readChunks(file: SmbFile, range: ByteRange): AsyncGenerator<Buffer> {
  const pending: Promise<Buffer>[] = [];
  let next = range.start;
  for (;;) {
    while (pending.length < WINDOW && next <= range.end) {
      const length = Math.min(CHUNK, range.end - next + 1);
      const chunk = readFully(file, next, length);
      // El error se observa al llegar su turno; esto evita un «unhandled rejection» antes.
      chunk.catch(() => undefined);
      pending.push(chunk);
      next += length;
    }
    const head = pending.shift();
    if (head === undefined) return;
    yield await head;
  }
}

export class SmbProvider implements SourceProvider {
  private readonly config: SmbConfig;
  private readonly connectSession: (connection: SmbConnection) => Promise<SmbSession>;

  constructor(config: SmbConfig, connect = connectSmb) {
    this.config = config;
    this.connectSession = connect;
  }

  async check(): Promise<string> {
    const entries = await this.withSession((session) => session.list(joinPath(this.config.path)));
    return `Conexión correcta: ${entries.length} elementos en la carpeta.`;
  }

  list(path: string): Promise<SourceEntry[]> {
    return this.withSession(async (session) => {
      const folder = joinPath(this.config.path, path);
      const result: SourceEntry[] = [];
      for (const { name, isDirectory } of await session.list(folder)) {
        result.push({
          name,
          path: joinPath(path, name),
          type: isDirectory ? 'directory' : 'file',
          size: isDirectory ? null : (await session.stat(joinPath(folder, name))).size,
        });
      }
      return result;
    });
  }

  stat(path: string): Promise<SourceStat> {
    return this.withSession(async (session) => {
      const stats = await session.stat(joinPath(this.config.path, path));
      if (stats.isDirectory) throw new SourceError('NOT_FOUND', 'La ruta es una carpeta.');
      return { size: stats.size, modifiedAt: stats.modifiedAt, etag: null, rangeable: true };
    });
  }

  async open(path: string, range?: ByteRange): Promise<Readable> {
    const target = joinPath(this.config.path, path);
    const session = await this.connect();
    let file: SmbFile;
    try {
      file = await session.openFile(target);
    } catch (error) {
      await session.close();
      throw this.translate(error);
    }
    const chunks = readChunks(file, range ?? { start: 0, end: file.size - 1 });
    const stream = Readable.from(chunks, { objectMode: false, highWaterMark: CHUNK });
    // En `close` y no en un `finally` del generador: este no se ejecuta si nunca se llegó a leer.
    stream.once('close', () => {
      void file
        .close()
        .catch(() => undefined)
        .then(() => session.close());
    });
    return stream;
  }

  private async connect(): Promise<SmbSession> {
    try {
      return await this.connectSession(this.config);
    } catch (error) {
      throw this.translate(error);
    }
  }

  private async withSession<T>(work: (session: SmbSession) => Promise<T>): Promise<T> {
    const session = await this.connect();
    try {
      return await work(session);
    } catch (error) {
      throw this.translate(error);
    } finally {
      await session.close();
    }
  }

  private translate(error: unknown): SourceError {
    const code = errorCode(error);
    if (error instanceof Error && error.name === 'SmbAuthError') {
      return new SourceError('AUTH', 'Usuario o contraseña incorrectos.', { cause: error });
    }
    if (code === 'EACCES') {
      return new SourceError('AUTH', 'El usuario no tiene permiso para leer esa ruta.');
    }
    if (code === 'ENOENT') return new SourceError('NOT_FOUND', 'La ruta no existe en el recurso.');
    if (code === 'ENXIO') {
      return new SourceError('NOT_FOUND', `No existe el recurso «${this.config.share}».`);
    }
    return toSourceError(error, `el servidor SMB ${this.config.host}`);
  }
}
