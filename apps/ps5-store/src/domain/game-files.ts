/** Descarga fichero a fichero los juegos que no son un paquete: imágenes de disco y carpetas. */
import type { GameFile, GameFiles } from '@vault5/contracts';
import type { DownloadHandle, DownloadProgress, Downloader } from './downloader.ts';
import type { TextFiles } from './json-file.ts';

/** Lo que hace falta del `FileSystem` de ps5-react para colocar un juego en el disco. */
export interface GameDisk extends TextFiles {
  stat(path: string): { size: number } | null;
  rename(from: string, to: string): void;
  removeAsync(path: string): Promise<void>;
}

/**
 * El motor dice que un fichero ha terminado hasta 250 ms después, así que los pequeños van muchos a la
 * vez. Admite ocho descargas: queda una para la actualización de la tienda. Un fichero grande ya usa por
 * sí solo varias conexiones.
 */
const SMALL_BYTES = 8_000_000;
const PARALLEL = { small: 7, large: 2 };
const REPORT_MS = 250;
const SPEED_MS = 1000;

/** Un nombre que admiten también los discos en exFAT. */
export const safeFileName = (name: string): string =>
  name.replace(/[\\/:*?"<>|\p{Cc}]/gu, '_').replace(/^\.+/, '_');

export interface GameDownload {
  list: GameFiles;
  /** Carpeta en la que se guardan, con la misma estructura. */
  folder: string;
  /** Dirección de los ficheros en el servidor, sin la barra final. */
  url: string;
  headers: Record<string, string>;
  /** El de la imagen, si el servidor la ha verificado. */
  sha256: string | null;
}

/** Lo que ya estuviera completo no se vuelve a descargar: así continúa donde se quedó. */
export function downloadGame(
  { list, folder, url, headers, sha256 }: GameDownload,
  downloader: Downloader,
  disk: GameDisk,
  onProgress: (progress: DownloadProgress) => void,
): DownloadHandle {
  /** Lo recibido de cada fichero en curso, por ruta. */
  const active = new Map<string, number>();
  const handles = new Set<DownloadHandle>();
  let finished = 0;
  let stopped = false;
  let failure: unknown = null;
  let reportedAt = 0;
  let sample = { at: Date.now(), bytes: 0 };
  let bytesPerSecond = 0;

  const report = (force = false) => {
    const now = Date.now();
    if (!force && now - reportedAt < REPORT_MS) return;
    reportedAt = now;
    const receivedBytes = [...active.values()].reduce((sum, bytes) => sum + bytes, finished);
    if (now - sample.at >= SPEED_MS) {
      bytesPerSecond = Math.max(0, ((receivedBytes - sample.bytes) / (now - sample.at)) * 1000);
      sample = { at: now, bytes: receivedBytes };
    }
    onProgress({ phase: 'downloading', receivedBytes, bytesPerSecond });
  };
  const stop = () => {
    stopped = true;
    for (const handle of handles) handle.cancel();
  };
  /** El juego lo abre otro usuario del sistema. */
  const share = (path: string) => {
    try {
      disk.chmod(path, 0o777);
    } catch {
      // Un disco en exFAT no tiene permisos.
    }
  };
  const makeFolders = () => {
    const folders = list.files.map(({ path }) => path.split('/').slice(0, -1).join('/'));
    for (const name of new Set(folders)) {
      try {
        disk.mkdir(name === '' ? folder : `${folder}/${name}`, { recursive: true });
      } catch {
        // Ya existe. Si el problema es otro, lo dirá la descarga.
      }
    }
  };
  const isPending = ({ path, sizeBytes }: GameFile): boolean => {
    const target = `${folder}/${path}`;
    const found = disk.stat(target);
    if (found?.size === sizeBytes) {
      finished += sizeBytes;
      return false;
    }
    if (found) disk.remove(target);
    if (sizeBytes > 0) return true;
    disk.writeFile(target, '');
    share(target);
    return false;
  };
  const fetchFile = async ({ path, sizeBytes }: GameFile) => {
    const target = `${folder}/${path}`;
    active.set(path, 0);
    const handle = downloader.start(
      {
        url: `${url}/${path.split('/').map(encodeURIComponent).join('/')}`,
        headers,
        destination: target,
        expectedBytes: sizeBytes,
        sha256: list.files.length === 1 ? sha256 : null,
        loose: true,
      },
      ({ receivedBytes }) => {
        if (active.has(path)) active.set(path, receivedBytes);
        report();
      },
    );
    handles.add(handle);
    try {
      await handle.done;
      finished += sizeBytes;
    } finally {
      active.delete(path);
      handles.delete(handle);
    }
    share(target);
    report();
  };

  const run = async () => {
    makeFolders();
    const pending = list.files.filter(isPending);
    sample = { at: Date.now(), bytes: finished };
    report(true);
    const work = async (queue: GameFile[]) => {
      for (let file = queue.shift(); file !== undefined && !stopped; file = queue.shift()) {
        try {
          await fetchFile(file);
        } catch (error) {
          // Con uno que falle se detienen los demás; lo que lleven sirve para continuar.
          failure ??= error;
          stop();
        }
      }
    };
    const small = pending.filter(({ sizeBytes }) => sizeBytes < SMALL_BYTES);
    const large = pending.filter(({ sizeBytes }) => sizeBytes >= SMALL_BYTES);
    // Primero los grandes: con los pequeños la velocidad cae y no se sabría cuánto falta.
    await Promise.all(Array.from({ length: PARALLEL.large }, () => work(large)));
    await Promise.all(Array.from({ length: PARALLEL.small }, () => work(small)));
    if (failure !== null) throw failure;
    if (stopped) throw new Error('detenido');
    report(true);
  };
  return { done: run(), cancel: stop };
}
