import type { Addon, AddonKind, GameFormat } from '@vault5/contracts';
import { t } from '../i18n/index.ts';
import { diskOf } from './disks.ts';
import type { AppErrorCode } from './errors.ts';
import { asRecord } from './json-file.ts';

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

/** El juego, una actualización o un DLC. */
export interface QueueJob {
  id: string;
  kind: 'game' | AddonKind;
  gameId: string;
  profileId: string;
  /** Los que no son un paquete se descargan fichero a fichero y los monta ShadowMount+. */
  format: GameFormat;
  /** El del juego, para saber qué quitar de la lista cuando se desinstala. */
  titleId: string | null;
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
  /** Dónde se descarga: un fichero, o una carpeta si no es un paquete. */
  destination: string;
  /** Dónde queda el juego que no es un paquete, cuando ya se ha descargado entero. */
  installPath: string | null;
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

export const addonLabel = ({ kind, title, version }: Addon): string =>
  kind === 'dlc' ? title : version === null ? t`Actualización` : t`Actualización ${version}`;

const FINISHED: JobState[] = ['completed', 'failed', 'cancelled'];

export const isFinished = (job: QueueJob) => FINISHED.includes(job.state);

export const canCancel = (job: QueueJob) => !isFinished(job) && job.state !== 'installing';

export const canPause = (job: QueueJob) => canCancel(job) && job.state !== 'paused';

export const canRetry = (job: QueueJob) => job.state === 'failed' || job.state === 'cancelled';

/** Lo pendiente, en grupos que se mueven juntos: un juego y lo que se instala después de él. */
export function pendingGroups(jobs: QueueJob[]): QueueJob[][] {
  const groups: QueueJob[][] = [];
  for (const job of jobs.filter((item) => !isFinished(item))) {
    const group = groups.find(([head]) => head?.id === job.needs);
    if (group) group.push(job);
    else groups.push([job]);
  }
  return groups;
}

/** Posición de un trabajo que puede adelantar al anterior, o -1. Al que ya está en marcha, no. */
export function advanceable(groups: QueueJob[][], id: string): number {
  const index = groups.findIndex(([head]) => head?.id === id);
  const waits = ({ state }: QueueJob) => state === 'queued' || state === 'paused';
  return groups[index]?.every(waits) && groups[index - 1]?.every(waits) ? index : -1;
}

export const canAdvance = (jobs: QueueJob[], id: string): boolean =>
  advanceable(pendingGroups(jobs), id) !== -1;

/**
 * Si la instalación en directo falló, al reintentar se descarga primero. Si la consola la aceptó y solo se
 * dejó de saber cómo iba, se vuelve a mirar: empezar otra la repetiría.
 */
export const liveFailed = ({ error, liveStarted }: QueueJob) =>
  error?.code === 'INSTALL_FAILED' || (error?.code === 'LIVE_LOST' && !liveStarted);

/** Lo que se estaba haciendo al cerrar la tienda sigue solo, salvo lo que ya no depende de ella. */
function reopen(job: QueueJob): QueueJob {
  if (isFinished(job) || job.state === 'paused') return job;
  const next = { ...job, bytesPerSecond: 0, retries: 0, playable: false };
  // Un juego que no es un paquete ya está en su sitio: solo hay que volver a buscarlo.
  if (job.state !== 'installing' || job.format !== 'pkg') return { ...next, state: 'queued' };
  // Si solo faltaba que la consola terminara de copiar, lo ha hecho sin la tienda.
  if (job.playable && !job.live) return { ...next, state: 'completed' };
  if (job.liveStarted) return { ...next, state: 'queued' };
  return {
    ...next,
    state: 'failed',
    error: {
      code: 'INTERRUPTED',
      message: t`La tienda se cerró mientras se instalaba. Si el juego no aparece, reintenta.`,
    },
  };
}

export function parseJobs(value: unknown): QueueJob[] {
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
          diskOf(job.destination) !== null,
      )
      // Lo que no guardaban las versiones anteriores.
      .map((job) => ({
        ...job,
        kind: job.kind ?? 'game',
        format: job.format ?? 'pkg',
        titleId: job.titleId ?? null,
        installPath: job.installPath ?? null,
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
/**
 * Las descargas de un juego. Devuelve la misma lista mientras ninguna cambie, así que sirve para
 * comparar en React: el avance de otro juego no cuenta.
 */
export function jobsOfGame(
  queue: { readonly snapshot: QueueJob[] },
  gameId: string,
  profileId: string,
): () => QueueJob[] {
  let last: QueueJob[] = [];
  return () => {
    const jobs = queue.snapshot.filter(
      (job) => job.gameId === gameId && job.profileId === profileId,
    );
    if (jobs.length !== last.length || jobs.some((job, index) => job !== last[index])) last = jobs;
    return last;
  };
}
