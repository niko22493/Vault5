import { PassThrough, Writable, type Readable } from 'node:stream';
import { Client, FTPError } from 'basic-ftp';
import { z } from 'zod';
import { Sessions } from './sessions.ts';
import {
  SourceError,
  joinPath,
  toSourceError,
  type ByteRange,
  type SourceEntry,
  type SourceProvider,
  type SourceStat,
} from './types.ts';
import { t } from '../i18n.ts';

const TIMEOUT_MS = 30_000;

export const ftpConfigSchema = z.object({
  host: z.string().min(1).max(253),
  port: z.coerce.number().int().min(1).max(65535).default(21),
  path: z.string().default(''),
  username: z.string().default('anonymous'),
  password: z.string().default(''),
  /** `explicit` es FTPS con AUTH TLS; `implicit` cifra desde la conexión (puerto 990). */
  security: z.enum(['none', 'explicit', 'implicit']).default('none'),
  /** Desactivar solo para NAS de la LAN con certificado autofirmado. */
  verifyCertificate: z.boolean().default(true),
});
export type FtpConfig = z.infer<typeof ftpConfigSchema>;

export class FtpProvider implements SourceProvider {
  private readonly config: FtpConfig;
  private readonly sessions: Sessions<Client>;

  constructor(config: FtpConfig) {
    this.config = config;
    this.sessions = new Sessions({
      connect: () => this.connect(),
      close: (client) => client.close(),
      alive: (client) => !client.closed,
      translate: (error) => this.translate(error),
    });
  }

  hold(): () => Promise<void> {
    return this.sessions.hold();
  }

  async check(): Promise<string> {
    const entries = await this.list('');
    const secure = this.config.security === 'none' ? t`sin cifrar` : t`cifrada`;
    return t`Conexión ${secure} correcta: ${entries.length} elementos en la carpeta.`;
  }

  list(path: string): Promise<SourceEntry[]> {
    return this.sessions.run(async (client) => {
      const files = await client.list(this.absolute(path));
      return files
        .filter((file) => file.isDirectory || file.isFile)
        .map((file) => ({
          name: file.name,
          path: joinPath(path, file.name),
          type: file.isDirectory ? 'directory' : 'file',
          size: file.isDirectory ? null : file.size,
        }));
    });
  }

  stat(path: string): Promise<SourceStat> {
    return this.sessions.run(async (client) => {
      const size = await client.size(this.absolute(path));
      // MDTM es opcional en el protocolo.
      const modified = await client.lastMod(this.absolute(path)).catch(() => null);
      return { size, modifiedAt: modified?.getTime() ?? null, etag: null, rangeable: true };
    });
  }

  async open(path: string, range?: ByteRange): Promise<Readable> {
    const target = this.absolute(path);
    // Esta no se devuelve: al cortarla se pierde.
    const client = await this.sessions.take();
    const output = new PassThrough();
    // FTP solo sabe empezar en un punto (REST). El final se corta cerrando la conexión.
    let remaining = range ? range.end - range.start + 1 : Infinity;
    let finished = false;

    const sink = new Writable({
      write(chunk: Buffer, _encoding, done) {
        if (finished) return done();
        const part = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
        remaining -= part.length;
        if (remaining === 0) {
          finished = true;
          output.end(part);
          client.close();
          return done();
        }
        if (output.write(part)) done();
        else output.once('drain', () => done());
      },
    });

    output.once('close', () => {
      finished = true;
      client.close();
    });
    client.downloadTo(sink, target, range?.start ?? 0).then(
      () => {
        if (finished) return;
        finished = true;
        if (Number.isFinite(remaining)) {
          output.destroy(new SourceError('PROTOCOL', t`El fichero terminó antes de lo esperado.`));
        } else {
          output.end();
        }
      },
      (error: unknown) => {
        if (!finished) output.destroy(this.translate(error));
      },
    );
    return output;
  }

  private absolute(path: string): string {
    return `/${joinPath(this.config.path, path)}`;
  }

  private async connect(): Promise<Client> {
    const { host, port, username, password, security, verifyCertificate } = this.config;
    const client = new Client(TIMEOUT_MS);
    try {
      await client.access({
        host,
        port,
        user: username,
        password,
        secure: security === 'none' ? false : security === 'implicit' ? 'implicit' : true,
        secureOptions: { host, rejectUnauthorized: verifyCertificate },
      });
      return client;
    } catch (error) {
      client.close();
      throw error;
    }
  }

  private translate(error: unknown): SourceError {
    if (error instanceof FTPError) {
      if (error.code === 530) return new SourceError('AUTH', t`Usuario o contraseña incorrectos.`);
      if (error.code === 550) return new SourceError('NOT_FOUND', t`La ruta no existe en el FTP.`);
    }
    return toSourceError(error, t`el FTP ${this.config.host}`);
  }
}
