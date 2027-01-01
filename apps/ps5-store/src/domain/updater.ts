import { compareVersions, type StoreUpdate } from '@vault5/contracts';
import type { ApiClient } from './api-client.ts';
import { downloadFiles, type DownloadHandle, type Downloader } from './downloader.ts';
import { AppError, toAppError } from './errors.ts';
import { JsonFile, asRecord, type TextFiles } from './json-file.ts';
import { RETRY_DELAYS_MS } from './queue.ts';
import { t } from '../i18n/index.ts';

/** Las mismas rutas están fijas en `payloads/store_updater.c`. */
export const UPDATE_DIR = '/data/vault5/update';
export const UPDATE_PACKAGE = `${UPDATE_DIR}/vault5.pkg`;
export const UPDATE_RESULT = `${UPDATE_DIR}/result.txt`;
/** Mientras se instala, la consola guarda a la vez el paquete y su contenido. */
const SPACE_MARGIN_BYTES = 500_000_000;

/** Sustituye la tienda por el paquete de `UPDATE_PACKAGE`. Si lo consigue, la tienda se cierra. */
export interface StoreInstaller {
  /** Rechaza con `AppError` si no se ha podido empezar. */
  install(): Promise<void>;
}

export interface UpdaterState {
  phase: 'idle' | 'checking' | 'downloading' | 'verifying' | 'closing';
  /** Versión más nueva que la instalada. */
  update: StoreUpdate | null;
  /** El servidor ha respondido que no hay nada más nuevo. */
  current: boolean;
  /** Por qué falló la última búsqueda automática. No interrumpe: se ve en Servidores. */
  missed: string | null;
  receivedBytes: number;
  error: string | null;
}

export interface UpdaterDependencies {
  version: string;
  titleId: string;
  files: TextFiles;
  downloader: Downloader;
  installer: StoreInstaller;
  freeBytes(path: string): number;
  delay(ms: number): Promise<void>;
}

/** Explica lo que anotó `store_updater.c`: el paso que falló y el código de la consola. */
function explain(result: string): string {
  const [step = '', code = ''] = result.trim().split(' ');
  const detail = /^0*$/.test(code) ? '' : ` (0x${code.toUpperCase()})`;
  switch (step) {
    case 'close':
      return t`La tienda tardó demasiado en cerrarse.`;
    case 'service':
      return t`El instalador de la consola no está disponible${detail}.`;
    case 'refused':
      return t`La consola rechazó el paquete${detail}.`;
    case 'failed':
      return t`La instalación falló${detail}.`;
    default:
      return t`La consola no confirmó la instalación${detail}. Mira en sus descargas si sigue en marcha.`;
  }
}

/** Busca una versión nueva de la tienda en el servidor, la descarga y la entrega al instalador. */
export class StoreUpdater {
  private readonly deps: UpdaterDependencies;
  /** `version` es la del paquete descargado, entero o a medias. */
  private readonly file: JsonFile<{ version: string | null; installing: boolean }>;
  private readonly listeners = new Set<() => void>();
  private current: UpdaterState = {
    phase: 'idle',
    update: null,
    current: false,
    missed: null,
    receivedBytes: 0,
    error: null,
  };
  /** Servidor de la última búsqueda. */
  private server: string | null = null;
  /** Número de la última búsqueda. */
  private lastCheck = 0;
  private download: DownloadHandle | null = null;
  private cancelled = false;

  constructor(deps: UpdaterDependencies) {
    this.deps = deps;
    this.file = new JsonFile(deps.files, 'update.json', (value) => {
      const { version, installing } = asRecord(value);
      return {
        version: typeof version === 'string' ? version : null,
        installing: installing === true,
      };
    });
    this.resume();
  }

  /** Al arrancar: comprueba si la instalación que cerró la tienda salió bien. */
  private resume(): void {
    const { version, installing } = this.file.load();
    if (version === null) return;
    const installed = compareVersions(this.deps.version, version) >= 0;
    if (!installing) {
      if (installed) this.clean();
      return;
    }
    // La consola podría estar leyendo aún el paquete: se borra en el siguiente arranque.
    this.save(version, false);
    if (!installed) this.patch({ error: explain(this.readResult()) });
  }

  private readResult(): string {
    try {
      return this.deps.files.exists(UPDATE_RESULT) ? this.deps.files.readFile(UPDATE_RESULT) : '';
    } catch {
      return '';
    }
  }

  get state(): UpdaterState {
    return this.current;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private get busy(): boolean {
    const { phase } = this.current;
    return phase !== 'idle' && phase !== 'checking';
  }

  /**
   * `asked` si lo pide el usuario. Las demás se repiten solas: no cambian lo que se ve hasta tener la
   * respuesta, y un fallo no hace olvidar la versión que ya se conocía.
   */
  async check(client: ApiClient, asked = false): Promise<void> {
    if (this.busy) return;
    this.lastCheck += 1;
    const turn = this.lastCheck;
    const repeated = !asked && client.baseUrl === this.server;
    this.server = client.baseUrl;
    if (!repeated) {
      this.patch({
        phase: 'checking',
        update: null,
        current: false,
        missed: null,
        ...(asked ? { error: null } : {}),
      });
    }
    let changes: Partial<UpdaterState>;
    try {
      const found = await client.storeUpdate(this.deps.version, asked);
      const newer = found !== null && compareVersions(this.deps.version, found.version) < 0;
      changes = { update: newer ? found : null, current: !newer, missed: null };
    } catch (error) {
      const { message } = toAppError(error);
      changes = asked ? { error: message } : { missed: message };
    }
    // Si se ha cambiado de servidor entre tanto, vale la otra respuesta.
    if (turn === this.lastCheck && !this.busy) this.patch({ phase: 'idle', ...changes });
  }

  /** Descarga la versión nueva y cierra la tienda para instalarla. */
  async start(client: ApiClient): Promise<void> {
    const { update } = this.current;
    if (this.busy || !update) return;
    this.cancelled = false;
    this.patch({ phase: 'downloading', receivedBytes: 0, error: null });
    try {
      await this.fetchPackage(client, update);
      if (this.cancelled) throw new Error('cancelado');
      this.patch({ phase: 'closing' });
      this.remove(UPDATE_RESULT);
      this.save(update.version, true);
      try {
        await this.deps.installer.install();
      } catch (error) {
        this.save(update.version, false);
        throw error;
      }
    } catch (error) {
      this.patch({ phase: 'idle', error: this.cancelled ? null : toAppError(error).message });
    }
  }

  /** Solo durante la descarga: después, la tienda ya se está cerrando. */
  cancel(): void {
    const { phase } = this.current;
    if (phase !== 'downloading' && phase !== 'verifying') return;
    this.cancelled = true;
    this.download?.cancel();
  }

  private async fetchPackage(client: ApiClient, update: StoreUpdate): Promise<void> {
    const { files, titleId, downloader, freeBytes, delay } = this.deps;
    // La consola no admite dos copias de la misma aplicación.
    if (files.exists(`/data/homebrew/${titleId}/eboot.bin`)) {
      throw new AppError(
        'INSTALL_FAILED',
        t`Esta copia está en una carpeta. Borra /data/homebrew/${titleId} e instala el paquete a mano una vez.`,
      );
    }
    try {
      files.mkdir(UPDATE_DIR, { recursive: true });
    } catch {
      // Ya existe, o no hay permisos: en ese caso la descarga lo dirá.
    }
    if (this.file.load().version !== update.version) this.clean();
    this.save(update.version, false);
    if (freeBytes(UPDATE_DIR) < update.sizeBytes * 2 + SPACE_MARGIN_BYTES) {
      throw new AppError('NO_SPACE', t`No hay espacio suficiente en la consola para actualizar.`);
    }

    for (let attempt = 0; ; attempt += 1) {
      try {
        this.download = downloader.start(
          {
            url: client.url(update.downloadPath),
            headers: client.authHeaders,
            destination: UPDATE_PACKAGE,
            expectedBytes: update.sizeBytes,
            sha256: update.sha256,
          },
          ({ phase, receivedBytes }) => {
            if (this.busy && this.current.phase !== 'closing') this.patch({ phase, receivedBytes });
          },
        );
        return await this.download.done;
      } catch (error) {
        const wait = RETRY_DELAYS_MS[attempt];
        if (this.cancelled || !toAppError(error).transient || wait === undefined) throw error;
        await delay(wait);
        if (this.cancelled) throw error;
      } finally {
        this.download = null;
      }
    }
  }

  /** Borra el paquete guardado, entero o a medias. */
  private clean(): void {
    for (const path of downloadFiles(UPDATE_PACKAGE)) this.remove(path);
    this.remove(UPDATE_RESULT);
    this.save(null, false);
  }

  private remove(path: string): void {
    try {
      if (this.deps.files.exists(path)) this.deps.files.remove(path);
    } catch {
      console.error(`No se pudo borrar ${path}`);
    }
  }

  private save(version: string | null, installing: boolean): void {
    try {
      this.file.save({ version, installing });
    } catch {
      console.error('No se pudo guardar el estado de la actualización');
    }
  }

  private patch(changes: Partial<UpdaterState>): void {
    this.current = { ...this.current, ...changes };
    for (const listener of this.listeners) listener();
  }
}
