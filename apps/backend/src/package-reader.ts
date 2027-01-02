import { posix } from 'node:path';
import type { GameFile, GameFormat } from '@vault5/contracts';
import {
  EXECUTABLE,
  imageMetadata,
  isImage,
  listFolder,
  readFolderMetadata,
} from './game-files.ts';
import { type PackageMetadata, type ReadAt, readPackageMetadata } from './pkg-metadata.ts';
import type { SourceProvider, SourceStat } from './providers/types.ts';

/** Lo que se lee de una vez de un paquete: suele bastar para todo menos las imágenes grandes. */
const READ_BLOCK = 256 * 1024;

export const sum = (files: GameFile[]) =>
  files.reduce((total, { sizeBytes }) => total + sizeBytes, 0);

interface Inspected {
  size: number | null;
  format: GameFormat;
  read: () => Promise<PackageMetadata>;
}

async function readRange(
  provider: SourceProvider,
  path: string,
  offset: number,
  length: number,
): Promise<Buffer> {
  const parts: Buffer[] = [];
  const stream = await provider.open(path, { start: offset, end: offset + length - 1 });
  for await (const part of stream) parts.push(part as Buffer);
  return Buffer.concat(parts);
}

/** Lee por bloques, para no hacer una petición por cada dato de la cabecera. */
function blockReader(provider: SourceProvider, path: string, size: number): ReadAt {
  let block: Buffer = Buffer.alloc(0);
  let start = 0;
  return async (offset, length) => {
    if (offset < start || offset + length > start + block.length) {
      const wanted = Math.max(length, Math.min(READ_BLOCK, size - offset));
      block = await readRange(provider, path, offset, wanted);
      start = offset;
    }
    return block.subarray(offset - start, offset - start + length);
  };
}

/** Hace todo con las mismas conexiones y las cierra al terminar. */
export async function connected<T>(
  provider: SourceProvider,
  work: (provider: SourceProvider) => Promise<T>,
): Promise<T> {
  const release = provider.hold?.();
  try {
    return await work(provider);
  } finally {
    await release?.();
  }
}

/** Qué hay en una ruta: un paquete, una imagen de disco o una carpeta con un juego. */
export async function inspect(provider: SourceProvider, path: string): Promise<Inspected> {
  const folder = async (): Promise<Inspected> => ({
    size: sum(await listFolder(provider, path)),
    format: 'folder',
    read: () => readFolderMetadata(provider, path),
  });
  let stat: SourceStat;
  try {
    stat = await provider.stat(path);
  } catch (error) {
    const isFolder = await provider.stat(`${path}/${EXECUTABLE}`).then(
      () => true,
      () => false,
    );
    if (isFolder) return folder();
    throw error;
  }
  if (isImage(path)) {
    const metadata = imageMetadata(posix.basename(path));
    return { size: stat.size, format: 'image', read: () => Promise.resolve(metadata) };
  }
  // Sin rangos habría que descargar el paquete entero para leer la cabecera.
  const size = stat.rangeable ? (stat.size ?? 0) : 0;
  const readAt = blockReader(provider, path, size);
  return {
    size: stat.size,
    format: 'pkg',
    read: () => readPackageMetadata(posix.basename(path), size, readAt),
  };
}
