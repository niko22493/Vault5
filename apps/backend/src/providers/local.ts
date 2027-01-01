import { createReadStream } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import { join, relative, isAbsolute } from 'node:path';
import type { Readable } from 'node:stream';
import { z } from 'zod';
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
import { t } from '../i18n.ts';

export const localConfigSchema = z.object({
  /** Subcarpeta de VAULT5_LIBRARY_DIR. Vacía equivale a la biblioteca completa. */
  path: z.string().default(''),
});
export type LocalConfig = z.infer<typeof localConfigSchema>;

/** Carpeta montada en el contenedor. También sirve para volúmenes CIFS o NFS de Docker. */
export class LocalProvider implements SourceProvider {
  private readonly config: LocalConfig;
  private readonly libraryDir: string;

  constructor(config: LocalConfig, libraryDir: string) {
    this.config = config;
    this.libraryDir = libraryDir;
  }

  async check(): Promise<string> {
    return t`Carpeta accesible: ${(await this.list('')).length} elementos.`;
  }

  async list(path: string): Promise<SourceEntry[]> {
    const folder = await this.resolve(path);
    try {
      const entries = await readdir(folder, { withFileTypes: true });
      const found = await Promise.all(
        entries
          .filter((entry) => entry.isDirectory() || entry.isFile())
          .map(async (entry): Promise<SourceEntry | null> => {
            const item = { name: entry.name, path: joinPath(path, entry.name) };
            if (entry.isDirectory()) return { ...item, type: 'directory', size: null };
            try {
              const { size } = await stat(join(folder, entry.name));
              return { ...item, type: 'file', size };
            } catch (error) {
              // Un fichero temporal puede borrarse mientras se lee la carpeta.
              if (errorCode(error) === 'ENOENT') return null;
              throw error;
            }
          }),
      );
      return found.filter((entry) => entry !== null);
    } catch (error) {
      throw this.translate(error);
    }
  }

  async stat(path: string): Promise<SourceStat> {
    const stats = await stat(await this.resolve(path));
    if (!stats.isFile()) throw new SourceError('NOT_FOUND', t`La ruta no es un fichero.`);
    return {
      size: stats.size,
      modifiedAt: Math.trunc(stats.mtimeMs),
      etag: null,
      rangeable: true,
    };
  }

  async open(path: string, range?: ByteRange): Promise<Readable> {
    return createReadStream(await this.resolve(path), range);
  }

  /** Resuelve enlaces simbólicos antes de comprobar que el destino sigue en la biblioteca. */
  private async resolve(path: string): Promise<string> {
    try {
      const root = await realpath(this.libraryDir);
      const target = await realpath(join(root, joinPath(this.config.path, path)));
      const inside = relative(root, target);
      if (inside.startsWith('..') || isAbsolute(inside)) {
        throw new SourceError('INVALID_PATH', t`La ruta sale de la biblioteca.`);
      }
      return target;
    } catch (error) {
      throw this.translate(error);
    }
  }

  private translate(error: unknown): SourceError {
    const code = errorCode(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return new SourceError('NOT_FOUND', t`La ruta no existe en la biblioteca.`);
    }
    if (code === 'EACCES' || code === 'EPERM') {
      return new SourceError('AUTH', t`El servidor no tiene permiso para leer esa ruta.`);
    }
    return toSourceError(error, t`la biblioteca local`);
  }
}
