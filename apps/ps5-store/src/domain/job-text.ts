import { formatBytes, formatPercent, formatRemaining } from './format.ts';
import { RETRY_DELAYS_MS, type QueueJob } from './queue.ts';

export const jobName = ({ title, label }: QueueJob): string =>
  label === null ? title : `${title}: ${label}`;

/** Está trabajando, aunque no se sepa cuánto le falta. */
export const isBusy = ({ state }: QueueJob): boolean =>
  ['downloading', 'verifying', 'installing'].includes(state);

/** Avance de la fase actual, o null si no se conoce. */
export function jobFraction(job: QueueJob): number | null {
  switch (job.state) {
    case 'downloading':
    case 'waiting':
    case 'paused':
      return job.sizeBytes ? job.receivedBytes / job.sizeBytes : null;
    case 'installing':
      return job.installFraction;
    default:
      return null;
  }
}

/** Una frase que dice qué está pasando con el juego. */
export function jobText(job: QueueJob): string {
  const fraction = jobFraction(job);
  switch (job.state) {
    case 'queued':
      return 'En cola';
    case 'paused':
      return job.receivedBytes === 0
        ? 'En pausa'
        : `En pausa: ${formatBytes(job.receivedBytes)} de ${formatBytes(job.sizeBytes)}`;
    case 'downloading': {
      const total = job.sizeBytes ?? 0;
      const remaining = formatRemaining(total - job.receivedBytes, job.bytesPerSecond);
      const progress = `${formatBytes(job.receivedBytes)} de ${formatBytes(job.sizeBytes)}`;
      if (remaining === null) return `Descargando: ${progress}`;
      return `Descargando: ${progress} a ${formatBytes(job.bytesPerSecond)}/s, queda ${remaining}`;
    }
    case 'waiting':
      return `Sin conexión. Reintento automático ${job.retries + 1} de ${RETRY_DELAYS_MS.length}`;
    case 'verifying':
      return 'Comprobando que la descarga está completa';
    case 'installing':
      if (job.format !== 'pkg') return 'Esperando a que ShadowMount+ lo añada a la consola';
      if (job.playable) {
        return `Ya puedes jugar. La consola termina de copiar: ${formatPercent(fraction ?? 0)}`;
      }
      if (job.live) {
        return fraction === null
          ? 'Esperando a que la consola empiece'
          : `Descargando e instalando: ${formatPercent(fraction)}`;
      }
      return fraction === null ? 'Instalando' : `Instalando: ${formatPercent(fraction)}`;
    case 'completed':
      return 'Instalado';
    case 'cancelled':
      return 'Cancelado';
    case 'failed':
      return job.error?.message ?? 'No se pudo completar';
  }
}
