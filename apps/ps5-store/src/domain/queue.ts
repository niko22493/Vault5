import type { Addon, AddonKind, GameDetail } from '@vault5/contracts';
import type { FpkgInstallerAdapter } from '../installer/types.ts';
import { downloadFiles, type DownloadHandle, type Downloader } from './downloader.ts';
import { AppError, toAppError, type AppErrorCode } from './errors.ts';
import { JsonFile, asRecord, type TextFiles } from './json-file.ts';

export type JobState =
  | 'queued'
  | 'paused'
  | 'downloading'
  | 'verifying'
  | 'waiting'
  | 'installing'
  | 'completed'
  | 'failed'
  | 'cancelled';

/** Un paquete: el juego, una actualización o un DLC. */
export interface QueueJob {
  id: string;
  kind: 'game' | AddonKind;
  gameId: string;
  profileId: string;
  /** Título del juego. */
  title: string;
  /** Qué es, si no es el propio juego. */
  label: string | null;
  /** Trabajo que debe terminar antes: no se puede actualizar un juego que no se instaló. */
  needs: string | null;
  version: string | null;
  sizeBytes: number | null;
  sha256: string | null;
  downloadPath: string;
  /** Dirección para que la consola instale mientras descarga, si el servidor la ofrece. */
  livePath: string | null;
  /** Se instala mientras se descarga. */
  live: boolean;
  /** La consola ya ha aceptado la instalación en directo, y seguirá con ella pase lo que pase. */
  liveStarted: boolean;
  contentId: string | null;
  destination: string;
  state: JobState;
  receivedBytes: number;
  bytesPerSecond: number;
  /** De 0 a 1; null si la consola no informa. */
  installFraction: number | null;
  /** Ya se puede jugar, aunque la consola siga copiando el paquete. */
  playable: boolean;
  /** Intentos automáticos consumidos en esta tanda. */
  retries: number;
  error: { code: AppErrorCode; message: string } | null;
}

/** Qué paquetes de un juego se instalan. */
export interface Selection {
  game: boolean;
  addonIds: readonly string[];
}

export const addonLabel = ({ kind, title, version }: Addon): string =>
  kind === 'dlc' ? title : version === null ? 'Actualización' : `Actualización ${version}`;

export interface QueueDependencies {
  files: TextFiles;
  downloader: Downloader;
  installer: FpkgInstallerAdapter;
  /** Dirección y cabeceras del servidor, o null si ya no está guardado. */
  connection(profileId: string): { baseUrl: string; headers: Record<string, string> } | null;
  freeBytes(path: string): number;
  delay(ms: number): Promise<void>;
  /** Si lo nuevo se instala mientras se descarga. */
  live(): boolean;
  /** Evita que la consola entre en reposo. */
  keepAwake(enabled: boolean): void;
  /** Aviso del sistema, visible también con la tienda en segundo plano. */
  notify(title: string, message: string): void;
}

interface Run {
  id: string;
  download: DownloadHandle | null;
  /** Por qué debe parar. En pausa, lo descargado se conserva. */
  stopped: 'cancel' | 'pause' | null;
  /** Interrumpe la espera entre reintentos. */
  wake: (() => void) | null;
}

/** `Packages.install` solo admite paquetes en /data, /mnt/usb* y /mnt/ext*. */
export const PACKAGES_DIR = '/data/vault5/packages';
export const RETRY_DELAYS_MS = [2_000, 5_000, 15_000];
/** Margen para que la consola no se quede sin espacio al instalar. */
const SPACE_MARGIN_BYTES = 1_000_000_000;
/** Cada cuánto se guarda lo descargado, por si la tienda se cierra a mitad. */
const SAVE_EVERY_BYTES = 1_000_000_000;

const FINISHED: JobState[] = ['completed', 'failed', 'cancelled'];
export const isFinished = (job: QueueJob) => FINISHED.includes(job.state);
export const canCancel = (job: QueueJob) => !isFinished(job) && job.state !== 'installing';
export const canPause = (job: QueueJob) => canCancel(job) && job.state !== 'paused';
export const canRetry = (job: QueueJob) => job.state === 'failed' || job.state === 'cancelled';

/**
 * Si la instalación en directo falló, al reintentar se descarga primero. Si la consola la aceptó y solo se
 * dejó de saber cómo iba, se vuelve a mirar: empezar otra la repetiría.
 */
const liveFailed = ({ error, liveStarted }: QueueJob) =>
  error?.code === 'INSTALL_FAILED' || (error?.code === 'LIVE_LOST' && !liveStarted);

/** Lo que se estaba haciendo al cerrar la tienda sigue solo, salvo lo que ya no depende de ella. */
function reopen(job: QueueJob): QueueJob {
  if (isFinished(job) || job.state === 'paused') return job;
  const next = { ...job, bytesPerSecond: 0, retries: 0, playable: false };
  if (job.state !== 'installing') return { ...next, state: 'queued' };
  // Si solo faltaba que la consola terminara de copiar, lo ha hecho sin la tienda.
  if (job.playable && !job.live) return { ...next, state: 'completed' };
  if (job.liveStarted) return { ...next, state: 'queued' };
  return {
    ...next,
    state: 'failed',
    error: {
      code: 'INTERRUPTED',
      message: 'La tienda se cerró mientras se instalaba. Si el juego no aparece, reintenta.',
    },
  };
}

function parseJobs(value: unknown): QueueJob[] {
  const { jobs } = asRecord(value);
  if (!Array.isArray(jobs)) return [];
  return (
    (jobs as QueueJob[])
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
      // Lo que no guardaban las versiones anteriores.
      .map((job) => ({
        ...job,
        kind: job.kind ?? 'game',
        label: job.label ?? null,
        needs: job.needs ?? null,
        livePath: job.livePath ?? null,
        live: job.live ?? false,
        liveStarted: job.liveStarted ?? false,
        contentId: job.contentId ?? null,
      }))
      .map(reopen)
  );
}

/** Descarga e instala de uno en uno, en orden. No depende de React ni de la consola. */
export class InstallQueue {
  private readonly deps: QueueDependencies;
  private readonly file: JsonFile<{ jobs: QueueJob[] }>;
  private readonly listeners = new Set<() => void>();
  private jobs: QueueJob[];
  private running: Run | null = null;
  private awake = false;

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

  /** Al abrir la tienda: continúa con lo que quedó pendiente. */
  start(): void {
    void this.pump();
  }

  /** Pone en cola lo elegido de un juego: primero él, luego las actualizaciones y los DLC. */
  add(profileId: string, game: GameDetail, selection?: Selection): void {
    const { game: wanted, addonIds } = selection ?? { game: true, addonIds: [] };
    const chosen = game.addons.filter(({ id }) => addonIds.includes(id));
    // Llegan de la más nueva a la más antigua, y se instalan al revés.
    const updates = chosen.filter(({ kind }) => kind === 'update').reverse();
    const extras = chosen.filter(({ kind }) => kind === 'dlc');
    const jobs = [
      ...(wanted ? [this.create(profileId, game, game, null)] : []),
      ...[...updates, ...extras].map((addon) => this.create(profileId, game, addon, wanted)),
    ].filter(({ id }) => {
      const existing = this.get(id);
      return !existing || isFinished(existing);
    });
    const ids = jobs.map(({ id }) => id);
    this.commit([...this.jobs.filter(({ id }) => !ids.includes(id)), ...jobs]);
    void this.pump();
  }

  private create(
    profileId: string,
    game: GameDetail,
    file: GameDetail | Addon,
    needsGame: boolean | null,
  ): QueueJob {
    const addon = 'kind' in file ? file : null;
    // Los identificadores vienen del servidor: solo caracteres seguros en la ruta.
    const safe = (text: string) => text.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
    return {
      id: `${profileId}:${file.id}`,
      kind: addon?.kind ?? 'game',
      gameId: game.id,
      profileId,
      title: game.title,
      label: addon && addonLabel(addon),
      needs: needsGame ? `${profileId}:${game.id}` : null,
      version: file.version,
      sizeBytes: file.sizeBytes,
      sha256: addon ? null : game.sha256,
      downloadPath: file.downloadPath,
      livePath: file.livePath,
      live:
        file.livePath !== null && this.deps.live() && this.deps.installer.installLive !== undefined,
      liveStarted: false,
      contentId: addon ? null : game.contentId,
      destination: `${PACKAGES_DIR}/${safe(profileId)}-${safe(file.id)}.pkg`,
      state: 'queued',
      receivedBytes: 0,
      bytesPerSecond: 0,
      installFraction: null,
      playable: false,
      retries: 0,
      error: null,
    };
  }

  /** Repite el trabajo y los que no se pudieron hacer por su culpa. */
  retry(id: string): void {
    const again = this.jobs.filter(
      (job) => canRetry(job) && this.running?.id !== job.id && (job.id === id || job.needs === id),
    );
    if (!again.some((job) => job.id === id)) return;
    // Al final de la cola: reintentar no debe adelantar a los que ya esperaban.
    this.commit([
      ...this.jobs.filter((job) => !again.includes(job)),
      ...again.map((job) => ({
        ...job,
        state: 'queued' as const,
        error: null,
        retries: 0,
        installFraction: null,
        ...(liveFailed(job) ? { live: false, liveStarted: false } : {}),
      })),
    ]);
    void this.pump();
  }

  /** Lo descargado se conserva y la cola sigue con lo demás. */
  pause(id: string): void {
    const job = this.get(id);
    if (!job || !canPause(job)) return;
    this.patch(id, { state: 'paused', bytesPerSecond: 0, retries: 0 });
    this.stop(id, 'pause');
  }

  resume(id: string): void {
    if (this.get(id)?.state !== 'paused') return;
    this.patch(id, { state: 'queued' });
    void this.pump();
  }

  /** Devuelve si había algo en marcha que detener. */
  private stop(id: string, reason: 'cancel' | 'pause'): boolean {
    const run = this.running;
    if (run?.id !== id) return false;
    run.stopped = reason;
    run.download?.cancel();
    run.wake?.();
    return true;
  }

  /** La instalación no se puede cancelar: la consola la termina aunque se deje de mirar. */
  cancel(id: string): void {
    const job = this.get(id);
    if (!job || !canCancel(job)) return;
    this.patch(id, { state: 'cancelled', bytesPerSecond: 0, receivedBytes: 0, error: null });
    for (const { id: next, needs, state } of this.jobs) {
      if (needs === id && (state === 'queued' || state === 'paused')) this.cancel(next);
    }
    if (!this.stop(id, 'cancel')) this.removeFiles(job);
    // Lo que no esperaba al juego puede seguir.
    void this.pump();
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

  /** Lo que espera a un juego en pausa no puede empezar todavía. */
  private ready(job: QueueJob): boolean {
    const needed = job.needs === null ? undefined : this.get(job.needs);
    return job.state === 'queued' && (needed === undefined || isFinished(needed));
  }

  private setAwake(awake: boolean): void {
    if (this.awake === awake) return;
    this.awake = awake;
    this.deps.keepAwake(awake);
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    const next = this.jobs.find((job) => this.ready(job));
    this.setAwake(next !== undefined);
    if (!next) return;
    const run: Run = { id: next.id, download: null, stopped: null, wake: null };
    this.running = run;
    const name = next.label === null ? next.title : `${next.title}: ${next.label}`;
    try {
      await this.process(next, run);
      this.deps.notify(name, 'Instalado');
    } catch (error) {
      if (run.stopped === 'cancel') {
        this.removeFiles(next);
      } else if (run.stopped === null) {
        const { code, message } = toAppError(error);
        this.patch(next.id, { state: 'failed', bytesPerSecond: 0, error: { code, message } });
        // Lo que dependía de un juego que falló ya se entiende con el primer aviso.
        if (code !== 'DEPENDENCY') this.deps.notify(name, message);
      }
    }
    this.running = null;
    void this.pump();
  }

  private async process(job: QueueJob, run: Run): Promise<void> {
    const { installer, freeBytes } = this.deps;
    const needed = job.needs === null ? undefined : this.get(job.needs);
    if (needed && canRetry(needed)) {
      throw new AppError('DEPENDENCY', 'Primero hay que instalar el juego. Reinténtalo desde él.');
    }
    const availability = await installer.checkAvailability();
    if (!availability.available) {
      throw new AppError('INSTALLER_UNAVAILABLE', availability.reason);
    }
    this.createPackagesDir();
    const missing = (job.sizeBytes ?? 0) - job.receivedBytes;
    // Lo que la consola ya está instalando por su cuenta tiene su sitio reservado.
    if (!job.liveStarted && freeBytes(PACKAGES_DIR) < missing + SPACE_MARGIN_BYTES) {
      throw new AppError('NO_SPACE', 'No hay espacio suficiente en la consola.');
    }

    if (run.stopped) throw new Error('detenido');
    if (job.live) {
      try {
        return await this.installLive(job);
      } catch (error) {
        const failure = toAppError(error);
        if (failure.code !== 'LIVE_REFUSED') throw failure;
        this.patch(job.id, { live: false, state: 'queued' });
        this.deps.notify(job.title, `${failure.message} Se descargará primero.`);
      }
    }

    await this.download(job, run);
    if (run.stopped) throw new Error('detenido');

    this.patch(job.id, {
      state: 'installing',
      bytesPerSecond: 0,
      installFraction: null,
      playable: false,
    });
    const { status } = await installer.install(
      { path: job.destination, name: job.title },
      ({ fraction, playable = false }) => {
        const persist = this.get(job.id)?.playable !== playable;
        this.patch(job.id, { installFraction: fraction, playable }, persist);
      },
    ).done;
    this.patch(job.id, { state: 'completed', installFraction: 1, playable: false });
    // Con `playable` la consola sigue leyendo el paquete.
    if (status === 'completed') this.removeFiles(job);
  }

  private connect(job: QueueJob) {
    const connection = this.deps.connection(job.profileId);
    if (connection) return connection;
    throw new AppError('NO_PROFILE', 'El servidor de este juego ya no está guardado.');
  }

  /** La consola descarga e instala por su cuenta: la tienda solo mira cómo va. */
  private async installLive(job: QueueJob): Promise<void> {
    const { installer } = this.deps;
    if (!installer.installLive || job.livePath === null) {
      throw new AppError('LIVE_REFUSED', 'Este paquete no se puede instalar mientras se descarga.');
    }
    const { baseUrl } = this.connect(job);
    this.patch(job.id, { state: 'installing', installFraction: null, playable: false });
    await installer.installLive(
      {
        url: baseUrl + job.livePath,
        name: job.title,
        contentId: job.contentId,
        started: job.liveStarted,
      },
      (contentId) => this.patch(job.id, { contentId, liveStarted: true }),
      ({ fraction, playable = false }) => {
        const persist = this.get(job.id)?.playable !== playable;
        this.patch(job.id, { installFraction: fraction, playable }, persist);
      },
    ).done;
    this.patch(job.id, { state: 'completed', installFraction: 1, playable: false });
  }

  private async download(job: QueueJob, run: Run): Promise<void> {
    for (let attempt = 0; ; attempt += 1) {
      if (run.stopped) throw new Error('detenido');
      const connection = this.connect(job);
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
            if (run.stopped) return;
            const before = this.get(job.id);
            const steps = [before?.receivedBytes ?? 0, receivedBytes].map((bytes) =>
              Math.floor(bytes / SAVE_EVERY_BYTES),
            );
            const persist = before?.state !== phase || steps[0] !== steps[1];
            this.patch(job.id, { state: phase, receivedBytes, bytesPerSecond }, persist);
          },
        );
        await run.download.done;
        return;
      } catch (error) {
        const failure = toAppError(error);
        const wait = RETRY_DELAYS_MS[attempt];
        if (run.stopped || !failure.transient || wait === undefined) throw failure;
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
    for (const path of downloadFiles(job.destination)) {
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
