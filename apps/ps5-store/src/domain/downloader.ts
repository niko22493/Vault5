import type { DownloadOptions, DownloadSnapshot, DownloadTask } from '@ps5-react/core';
import { AppError, errorForStatus } from './errors.ts';
import { t } from '../i18n/index.ts';

/** El fichero descargado y los que ps5-react deja a su lado: a medias, reanudación y recibo. */
export const downloadFiles = (destination: string): string[] =>
  ['', '.part', '.resume', '.complete'].map((suffix) => destination + suffix);

export interface DownloadRequest {
  url: string;
  headers: Record<string, string>;
  destination: string;
  expectedBytes: number | null;
  sha256: string | null;
  /** Fichero suelto de un juego: puede ser de cualquier tipo, y no debe dejar nada a su lado. */
  loose?: boolean;
}

export interface DownloadProgress {
  phase: 'downloading' | 'verifying';
  receivedBytes: number;
  bytesPerSecond: number;
}

export interface DownloadHandle {
  /** Rechaza con `AppError`. */
  done: Promise<void>;
  cancel(): void;
}

export interface Downloader {
  start(request: DownloadRequest, onProgress: (progress: DownloadProgress) => void): DownloadHandle;
}

/**
 * TODO(ps5): ps5-react no documenta cómo distinguir la causa de un fallo. Aquí se
 * supone que `status` es el código HTTP y se busca «sha» en el texto. Comprobar
 * en consola; si no acierta, el error se trata como de red y se reintenta.
 */
function classify(snapshot: DownloadSnapshot, error: unknown): AppError {
  const detail = snapshot.error ?? (error instanceof Error ? error.message : String(error));
  if (typeof snapshot.status === 'number' && snapshot.status >= 400) {
    return errorForStatus(snapshot.status);
  }
  if (/sha|hash|digest|checksum/i.test(detail)) {
    return new AppError(
      'CHECKSUM',
      t`El fichero descargado no coincide con el hash del servidor. Verifica el juego en el panel.`,
    );
  }
  if (/space|ENOSPC/i.test(detail)) {
    return new AppError('NO_SPACE', t`La consola se ha quedado sin espacio durante la descarga.`);
  }
  if (/EFBIG|too large/i.test(detail)) {
    return new AppError(
      'NO_SPACE',
      t`El disco no admite ficheros tan grandes. Si está en FAT32, formatéalo en exFAT.`,
    );
  }
  return new AppError('NETWORK', t`Se perdió la conexión con el servidor durante la descarga.`);
}

/** Descargas del sistema: reanudan con el mismo destino y comprueban tamaño y SHA-256. */
export class SystemDownloader implements Downloader {
  private readonly enqueue: (options: DownloadOptions) => DownloadTask;

  constructor(enqueue: (options: DownloadOptions) => DownloadTask) {
    this.enqueue = enqueue;
  }

  start(
    request: DownloadRequest,
    onProgress: (progress: DownloadProgress) => void,
  ): DownloadHandle {
    const task = this.enqueue({
      url: request.url,
      headers: request.headers,
      destination: request.destination,
      resume: true,
      recoverCompleted: !request.loose,
      // Un portal cautivo o un proxy mal configurado devuelven HTML con código 200.
      rejectHtml: !request.loose,
      ...(request.expectedBytes ? { expectedBytes: request.expectedBytes } : {}),
      ...(request.sha256 ? { sha256: request.sha256 } : {}),
    });
    const unsubscribe = task.subscribe((snapshot) =>
      onProgress({
        phase: snapshot.state === 'verifying' ? 'verifying' : 'downloading',
        receivedBytes: snapshot.received,
        bytesPerSecond: snapshot.bytesPerSecond,
      }),
    );
    const done = task.done.then(
      () => unsubscribe(),
      (error: unknown) => {
        unsubscribe();
        throw classify(task.snapshot, error);
      },
    );
    return { done, cancel: () => task.cancel() };
  }
}
