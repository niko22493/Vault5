/**
 * Juegos que no son un paquete: imágenes de disco y carpetas con los ficheros sueltos. La consola no
 * los instala; los monta ShadowMount+ desde su disco.
 */
import type { GameFile } from '@vault5/contracts';
import { ApiError } from './errors.ts';
import {
  MAX_IMAGE_BYTES,
  consoleImageMime,
  metadataFromFileName,
  paramJsonMetadata,
  paramSfoMetadata,
  platformOf,
  type PackageMetadata,
} from './pkg-metadata.ts';
import type { SourceEntry, SourceProvider } from './providers/types.ts';
import { t } from './i18n.ts';

const IMAGE = /\.(ffpkg|exfat|ffpfsc?)$/i;
const PARAMS = 'sce_sys';
/** El ejecutable: sin él no hay nada que montar, y sirve para saber si la carpeta sigue ahí. */
export const EXECUTABLE = 'eboot.bin';
const MAX_PARAM_BYTES = 256 * 1024;
const MAX_FILES = 100_000;
const WALKERS = 4;

export const isImage = (fileName: string): boolean => IMAGE.test(fileName);

/** Si el contenido de una carpeta es el de un juego. */
export const isGameFolder = (entries: SourceEntry[]): boolean =>
  entries.some(({ name, type }) => type === 'directory' && name.toLowerCase() === PARAMS) &&
  entries.some(({ name, type }) => type === 'file' && name.toLowerCase() === EXECUTABLE);

/** De una imagen solo se conoce el nombre: abrirla exigiría entender su sistema de ficheros. */
export function imageMetadata(fileName: string): PackageMetadata {
  return { ...metadataFromFileName(fileName.replace(IMAGE, '')), kind: 'game' };
}

async function readSmall(
  provider: SourceProvider,
  path: string,
  maxBytes: number,
): Promise<Buffer | null> {
  try {
    const { size } = await provider.stat(path);
    if (size === null || size === 0 || size > maxBytes) return null;
    const parts: Buffer[] = [];
    for await (const part of await provider.open(path)) parts.push(part as Buffer);
    return Buffer.concat(parts);
  } catch {
    // Ninguno es imprescindible: el nombre de la carpeta ya dice algo.
    return null;
  }
}

/** Los mismos datos que se leen de un paquete, pero de los ficheros de `sce_sys`. */
export async function readFolderMetadata(
  provider: SourceProvider,
  path: string,
): Promise<PackageMetadata> {
  const name = path.split('/').at(-1) ?? path;
  const read = (file: string, maxBytes = MAX_PARAM_BYTES) =>
    readSmall(provider, `${path}/${PARAMS}/${file}`, maxBytes);
  const picture = async (file: string) => {
    const data = await read(file, MAX_IMAGE_BYTES);
    return data && consoleImageMime(data) !== null ? data : null;
  };
  const json = await read('param.json');
  const sfo = json ? null : await read('param.sfo');
  const param = json ? paramJsonMetadata(json) : sfo ? paramSfoMetadata(sfo) : null;
  const guess = metadataFromFileName(name);
  const titleId = param?.titleId ?? guess.titleId;
  return {
    kind: 'game',
    title: param?.title ?? guess.title,
    titleId,
    contentId: param?.contentId ?? null,
    version: param?.version ?? guess.version,
    platform: json ? 'ps5' : platformOf(titleId),
    minAge: param?.minAge ?? null,
    minFirmware: param?.minFirmware ?? null,
    icon: await picture('icon0.png'),
    backdrop: (await picture('pic1.png')) ?? (await picture('pic0.png')),
  };
}

/** Versión que declara una carpeta, para saber si ha cambiado sin recorrerla entera. */
export async function folderVersion(
  provider: SourceProvider,
  path: string,
): Promise<string | null> {
  const json = await readSmall(provider, `${path}/${PARAMS}/param.json`, MAX_PARAM_BYTES);
  if (json) return paramJsonMetadata(json).version;
  const sfo = await readSmall(provider, `${path}/${PARAMS}/param.sfo`, MAX_PARAM_BYTES);
  return sfo ? paramSfoMetadata(sfo).version : null;
}

/** Todos los ficheros de una carpeta, con rutas relativas a ella y en un orden estable. */
export async function listFolder(provider: SourceProvider, root: string): Promise<GameFile[]> {
  const files: GameFile[] = [];
  let level = [root];
  while (level.length > 0) {
    const next: string[] = [];
    const visit = async () => {
      for (let folder = level.pop(); folder !== undefined; folder = level.pop()) {
        for (const entry of await provider.list(folder)) {
          if (entry.type === 'directory') next.push(entry.path);
          else {
            files.push({ path: entry.path.slice(root.length + 1), sizeBytes: entry.size ?? 0 });
          }
        }
        if (files.length > MAX_FILES) {
          throw new ApiError(
            409,
            'TOO_MANY_FILES',
            t`La carpeta del juego tiene demasiados ficheros.`,
          );
        }
      }
    };
    await Promise.all(Array.from({ length: WALKERS }, visit));
    level = next;
  }
  return files.sort((a, b) => (a.path < b.path ? -1 : 1));
}
