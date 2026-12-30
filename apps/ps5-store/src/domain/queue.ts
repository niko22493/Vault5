import type { GameDetail } from '@vault5/contracts';
import type { FpkgInstallerAdapter } from '../installer/types.ts';
import type { DownloadHandle, Downloader } from './downloader.ts';
import { AppError, toAppError, type AppErrorCode } from './errors.ts';
import { JsonFile, asRecord, type TextFiles } from './json-file.ts';

export type JobState =
  | 'queued'
  | 'downloading'
  | 'verifying'
  | 'waiting'
  | 'installing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface QueueJob {
  id: string;
  gameId: string;
  profileId: string;
  title: string;
  version: string | null;
  sizeBytes: number | null;
  sha256: string | null;
  downloadPath: string;
  destination: string;
  state: JobState;
  receivedBytes: number;
  bytesPerSecond: number;
  /** De 0 a 1; null si la consola no informa. */
  installFraction: number | null;
  /** Intentos automáticos consumidos en esta tanda. */
  retries: number;
  error: { code: AppErrorCode; message: string } | null;
}

export interface QueueDependencies {
  files: TextFiles;
  downloader: Downloader;
  installer: FpkgInstallerAdapter;
  /** Dirección y cabeceras del servidor, o null si ya no está guardado. */
  connection(profileId: string): { baseUrl: string; headers: Record<string, string> } | null;
  freeBytes(path: string): number;
  delay(ms: number): Promise<void>;
}

interface Run {
  id: string;
  download: DownloadHandle | null;
  cancelled: boolean;
  /** Interrumpe la espera entre reintentos. */
  wake: (() => void) | null;
}

/** `Packages.install` solo admite paquetes en /data, /mnt/usb* y /mnt/ext*. */
export const PACKAGES_DIR = '/data/vault5/packages';
export const RETRY_DELAYS_MS = [2_000, 5_000, 15_000];
/** Margen para que la consola no se quede sin espacio al instalar. */
const SPACE_MARGIN_BYTES = 1_000_000_000;

const FINISHED: JobState[] = ['completed', 'failed', 'cancelled'];
export const isFinished = (job: QueueJob) => FINISHED.includes(job.state);
export const canCancel = (job: QueueJob) => !isFinished(job) && job.state !== 'installing';
export const canRetry = (job: QueueJob) => job.state === 'failed' || job.state === 'cancelled';

function parseJobs(value: unknown): QueueJob[] {
  const { jobs } = asRecord(value);
  if (!Array.isArray(jobs)) return [];
  return (jobs as QueueJob[])
    .filter(
      (job) =>
        [job?.id, job?.gameId, job?.profileId, job?.title, job?.downloadPath].every(
          (field) => typeof field === 'string',
        ) &&
        // El destino se borra al terminar: no puede apuntar a otro sitio.
        typeof job.destination === 'string' &&
        job.destination.startsWith(`${PACKAGES_DIR}/`) &&
        !job.destination.includes('..'),
    )
    .map((job) =>
      isFinished(job)
        ? job
        : {
            ...job,
            state: 'failed',
            bytesPerSecond: 0,
            error: {
              code: 'INTERRUPTED',
              message: 'Se detuvo al cerrar la aplicación. Reintenta para continuar.',
            },
          },
    );
}

/** Descarga e instala de uno en uno, en orden. No depende de React ni de la consola. */
export class InstallQueue {
  private readonly deps: QueueDependencies;
  private readonly file: JsonFile<{ jobs: QueueJob[] }>;
  private readonly listeners = new Set<() => void>();
  private jobs: QueueJob[];
  private running: Run | null = null;

  constructor(deps: QueueDependencies) {
    this.deps = deps;
    this.file = new JsonFile(deps.files, 'queue.json', (value) => ({ jobs: parseJobs(value) }));
    this.jobs = this.file.load().jobs;
  }

  /** La referencia cambia con cada actualización, así que sirve para comparar en React. */
  get snapshot(): QueueJob[] {
    return this.jobs;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  find(profileId: string, gameId: string): QueueJob | null {
    return this.jobs.find((job) => job.profileId === profileId && job.gameId === gameId) ?? null;
  }

  add(profileId: string, game: GameDetail): void {
    const existing = this.find(profileId, game.id);
    if (existing && !isFinished(existing)) return;
    // Los identificadores vienen del servidor: solo caracteres seguros en la ruta.
    const safe = (text: string) => text.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
    const job: QueueJob = {
      id: `${profileId}:${game.id}`,
      gameId: game.id,
      profileId,
      title: game.title,
      version: game.version,
      sizeBytes: game.sizeBytes,
      sha256: game.sha256,
      downloadPath: game.downloadPath,
      destination: `${PACKAGES_DIR}/${safe(profileId)}-${safe(game.id)}.pkg`,
      state: 'queued',
      receivedBytes: 0,
      bytesPerSecond: 0,
      installFraction: null,
      retries: 0,
      error: null,
    };
    this.commit([...this.jobs.filter((item) => item.id !== job.id), job]);
    void this.pump();
  }

  retry(id: string): void {
    const job = this.get(id);
    if (!job || !canRetry(job) || this.running?.id === id) return;
    // Al final de la cola: reintentar no debe adelantar a los que ya esperaban.
    this.commit([
      ...this.jobs.filter((item) => item.id !== id),
      { ...job, state: 'queued', error: null, retries: 0, installFraction: null },
    ]);
    void this.pump();
  }

  /** La instalación no se puede cancelar: la consola la termina aunque se deje de mirar. */
  cancel(id: string): void {
    const job = this.get(id);
    if (!job || !canCancel(job)) return;
    this.patch(id, { state: 'cancelled', bytesPerSecond: 0, receivedBytes: 0, error: null });
    if (this.running?.id === id) {
      this.running.cancelled = true;
      this.running.download?.cancel();
      this.running.wake?.();
    } else {
      this.removeFiles(job);
    }
  }

  /** Quita un trabajo terminado y borra lo que hubiera descargado. */
  remove(id: string): void {
    const job = this.get(id);
    if (!job || !isFinished(job) || this.running?.id === id) return;
    if (job.state !== 'completed') this.removeFiles(job);
    this.commit(this.jobs.filter((item) => item.id !== id));
  }

  private get(id: string): QueueJob | undefined {
    return this.jobs.find((job) => job.id === id);
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    const next = this.jobs.find((job) => job.state === 'queued');
    if (!next) return;
    const run: Run = { id: next.id, download: null, cancelled: false, wake: null };
    this.running = run;
    try {
      await this.process(next, run);
    } catch (error) {
      if (run.cancelled) {
        this.removeFiles(next);
      } else {
        const { code, message } = toAppError(error);
        this.patch(next.id, { state: 'failed', bytesPerSecond: 0, error: { code, message } });
      }
    }
    this.running = null;
    void this.pump();
  }

  private async process(job: QueueJob, run: Run): Promise<void> {
    const { installer, freeBytes } = this.deps;
    const availability = await installer.checkAvailability();
    if (!availability.available) {
      throw new AppError('INSTALLER_UNAVAILABLE', availability.reason);
    }
    this.createPackagesDir();
    const missing = (job.sizeBytes ?? 0) - job.receivedBytes;
    if (freeBytes(PACKAGES_DIR) < missing + SPACE_MARGIN_BYTES) {
      throw new AppError('NO_SPACE', 'No hay espacio suficiente en la consola para este juego.');
    }

    await this.download(job, run);
    if (run.cancelled) throw new Error('cancelado');

    this.patch(job.id, { state: 'installing', bytesPerSecond: 0, installFraction: null });
    const { status } = await installer.install(
      { path: job.destination, name: job.title },
      ({ fraction }) => this.patch(job.id, { installFraction: fraction }, false),
    ).done;
    this.patch(job.id, { state: 'completed', installFraction: 1 });
    // Con `playable` la consola sigue leyendo el paquete.
    if (status === 'completed') this.removeFiles(job);
  }

  private async download(job: QueueJob, run: Run): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      if (run.cancelled) throw new Error('cancelado');
      const connection = this.deps.connection(job.profileId);
      if (!connection) {
        throw new AppError('NO_PROFILE', 'El servidor de este juego ya no está guardado.');
      }
      this.patch(job.id, { state: 'downloading', retries: attempt });
      try {
        run.download = this.deps.downloader.start(
          {
            url: connection.baseUrl + job.downloadPath,
            headers: connection.headers,
            destination: job.destination,
            expectedBytes: job.sizeBytes,
            sha256: job.sha256,
          },
          ({ phase, receivedBytes, bytesPerSecond }) => {
            if (run.cancelled) return;
            const persist = this.get(job.id)?.state !== phase;
            this.patch(job.id, { state: phase, receivedBytes, bytesPerSecond }, persist);
          },
        );
        await run.download.done;
        return;
      } catch (error) {
        const failure = toAppError(error);
        const wait = RETRY_DELAYS_MS[attempt];
        if (run.cancelled || !failure.transient || wait === undefined) throw failure;
        this.patch(job.id, { state: 'waiting', bytesPerSecond: 0 });
        await Promise.race([
          this.deps.delay(wait),
          new Promise<void>((resolve) => (run.wake = resolve)),
        ]);
        run.wake = null;
      } finally {
        run.download = null;
      }
    }
  }

  private createPackagesDir(): void {
    try {
      this.deps.files.mkdir(PACKAGES_DIR, { recursive: true });
    } catch {
      // Ya existe, o no hay permisos: en ese caso la descarga lo dirá.
    }
  }

  private removeFiles(job: QueueJob): void {
    // `.part` y `.resume` son los ficheros de trabajo de las descargas de ps5-react.
    for (const path of [job.destination, `${job.destination}.part`, `${job.destination}.resume`]) {
      try {
        if (this.deps.files.exists(path)) this.deps.files.remove(path);
      } catch {
        console.error(`No se pudo borrar ${path}`);
      }
    }
  }

  private patch(id: string, changes: Partial<QueueJob>, persist = true): void {
    this.commit(
      this.jobs.map((job) => (job.id === id ? { ...job, ...changes } : job)),
      persist,
    );
  }

  /** El progreso cambia varias veces por segundo: solo se guardan los cambios de estado. */
  private commit(jobs: QueueJob[], persist = true): void {
    this.jobs = jobs;
    if (persist) {
      try {
        this.file.save({ jobs });
      } catch {
        console.error('No se pudo guardar la cola');
      }
    }
    for (const listener of this.listeners) listener();
  }
}
