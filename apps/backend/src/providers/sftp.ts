import { createHash, timingSafeEqual } from 'node:crypto';
import type { Readable } from 'node:stream';
import { Client, type SFTPWrapper } from 'ssh2';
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

const TIMEOUT_MS = 20_000;
const SFTP_NO_SUCH_FILE = 2;
const SFTP_PERMISSION_DENIED = 3;

export const sftpConfigSchema = z
  .object({
    host: z.string().min(1).max(253),
    port: z.coerce.number().int().min(1).max(65535).default(22),
    path: z.string().default(''),
    username: z.string().min(1),
    password: z.string().optional(),
    privateKey: z.string().optional(),
    passphrase: z.string().optional(),
    /** Huella `SHA256:…` del servidor. El panel la muestra al probar la conexión. */
    hostFingerprint: z
      .string()
      .regex(/^SHA256:[A-Za-z0-9+/]{43}$/, {
        error: () => t`Formato esperado: SHA256:… (43 caracteres).`,
      })
      .optional(),
  })
  .refine((config) => config.password || config.privateKey, {
    error: () => t`Indica una contraseña o una clave privada.`,
    path: ['password'],
  });
export type SftpConfig = z.infer<typeof sftpConfigSchema>;

interface Session {
  sftp: SFTPWrapper;
  fingerprint: string;
  alive: boolean;
  close(): void;
}

export class SftpProvider implements SourceProvider {
  private readonly config: SftpConfig;
  private readonly sessions: Sessions<Session>;

  constructor(config: SftpConfig) {
    this.config = config;
    this.sessions = new Sessions({
      connect: () => this.connect(),
      close: (session) => session.close(),
      alive: (session) => session.alive,
      translate: (error) => this.translate(error),
    });
  }

  hold(): () => Promise<void> {
    return this.sessions.hold();
  }

  async check(): Promise<string> {
    const { fingerprint, count } = await this.sessions.run(async (session) => ({
      fingerprint: session.fingerprint,
      count: (await this.entries(session, '')).length,
    }));
    const trust = this.config.hostFingerprint
      ? t`La huella del servidor coincide.`
      : t`Huella sin fijar: ${fingerprint}`;
    return t`Conexión correcta: ${count} elementos en la carpeta. ${trust}`;
  }

  list(path: string): Promise<SourceEntry[]> {
    return this.sessions.run((session) => this.entries(session, path));
  }

  private entries({ sftp }: Session, path: string): Promise<SourceEntry[]> {
    return new Promise((resolve, reject) => {
      sftp.readdir(this.absolute(path), (error, files) => {
        if (error) return reject(error);
        resolve(
          files
            .filter(({ attrs }) => attrs.isDirectory() || attrs.isFile())
            .map(({ filename, attrs }) => ({
              name: filename,
              path: joinPath(path, filename),
              type: attrs.isDirectory() ? 'directory' : 'file',
              size: attrs.isDirectory() ? null : attrs.size,
            })),
        );
      });
    });
  }

  stat(path: string): Promise<SourceStat> {
    return this.sessions.run(
      ({ sftp }) =>
        new Promise((resolve, reject) => {
          sftp.stat(this.absolute(path), (error, stats) => {
            if (error) return reject(error);
            resolve({
              size: stats.size,
              modifiedAt: stats.mtime * 1000,
              etag: null,
              rangeable: true,
            });
          });
        }),
    );
  }

  async open(path: string, range?: ByteRange): Promise<Readable> {
    const target = this.absolute(path);
    const session = await this.sessions.take();
    const stream = session.sftp.createReadStream(target, range ?? {});
    // El oyente de `error` es permanente a propósito: ssh2 no emite `close` si hubo un error y,
    // al cerrar la sesión, puede emitir otro sobre un stream ya destruido, que tumbaría el proceso.
    stream.on('error', () => void this.sessions.drop(session));
    stream.once('close', () => {
      void (stream.readableEnded ? this.sessions.give(session) : this.sessions.drop(session));
    });
    return stream;
  }

  private absolute(path: string): string {
    const joined = joinPath(this.config.path, path);
    // Una ruta base sin `/` inicial es relativa a la carpeta personal del usuario.
    if (this.config.path.startsWith('/')) return `/${joined}`;
    return joined === '' ? '.' : joined;
  }

  private connect(): Promise<Session> {
    const { host, port, username, password, privateKey, passphrase, hostFingerprint } = this.config;
    return new Promise((resolve, reject) => {
      const client = new Client();
      let fingerprint = '';
      let rejectedHost = false;
      const abort = (error: unknown) => {
        client.end();
        reject(rejectedHost ? this.untrusted(fingerprint) : this.translate(error));
      };
      client
        .once('ready', () => {
          client.sftp((error, sftp) => {
            if (error) return abort(error);
            const session = { sftp, fingerprint, alive: true, close: () => client.end() };
            // Por un canal cerrado, ssh2 deja las peticiones sin respuesta para siempre.
            const lost = () => void (session.alive = false);
            sftp.on('error', lost).on('end', lost).on('close', lost);
            client.on('close', lost);
            resolve(session);
          });
        })
        // Permanente: un error tardío sin oyente tumbaría el proceso.
        .on('error', abort)
        .connect({
          host,
          port,
          username,
          readyTimeout: TIMEOUT_MS,
          keepaliveInterval: 15_000,
          ...(password ? { password } : {}),
          ...(privateKey ? { privateKey } : {}),
          ...(passphrase ? { passphrase } : {}),
          hostVerifier: (key: Buffer) => {
            const digest = createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
            fingerprint = `SHA256:${digest}`;
            if (!hostFingerprint) return true;
            const matches = timingSafeEqual(Buffer.from(fingerprint), Buffer.from(hostFingerprint));
            rejectedHost = !matches;
            return matches;
          },
        });
    });
  }

  private untrusted(fingerprint: string): SourceError {
    return new SourceError(
      'FORBIDDEN_TARGET',
      t`La huella del servidor no coincide con la guardada. Recibida: ${fingerprint}`,
    );
  }

  private translate(error: unknown): SourceError {
    if (error instanceof Error) {
      if ('level' in error && error.level === 'client-authentication') {
        return new SourceError('AUTH', t`El servidor SFTP rechazó las credenciales.`);
      }
      const code: unknown = 'code' in error ? error.code : undefined;
      if (code === SFTP_NO_SUCH_FILE) {
        return new SourceError('NOT_FOUND', t`La ruta no existe en el SFTP.`);
      }
      if (code === SFTP_PERMISSION_DENIED) {
        return new SourceError('AUTH', t`El usuario no tiene permiso para leer esa ruta.`);
      }
    }
    return toSourceError(error, t`el SFTP ${this.config.host}`);
  }
}
