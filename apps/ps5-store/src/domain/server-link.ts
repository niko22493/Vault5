import type { ConsoleJob, InstallRequest } from '@vault5/contracts';
import type { ApiClient } from './api-client.ts';
import type { InfoReader, InfoReading } from './console-info.ts';
import { toAppError } from './errors.ts';
import { jobFraction, jobName, jobText } from './job-text.ts';
import { isFinished } from './queue-job.ts';
import type { InstallQueue } from './queue.ts';
import { t } from '../i18n/index.ts';

export const IDLE_MS = 5000;
export const BUSY_MS = 2000;
export const RETRY_MS = 15_000;
const NOTICE_MS = 7000;
/** Límite del servidor. */
const MAX_JOBS = 100;

/** Aviso breve de algo que no ha pedido quien tiene el mando. */
export interface ServerNotice {
  id: string;
  text: string;
}

/**
 * Mantiene al día el panel del servidor: le cuenta cómo van las descargas y qué hay en la consola, y
 * pone en cola lo que se pida desde allí. Pregunta la consola porque el servidor no puede abrir una conexión hacia ella.
 */
export class ServerLink {
  private readonly queue: InstallQueue;
  private readonly delay: (ms: number) => Promise<void>;
  private readonly info: Pick<InfoReader, 'read'>;
  private readonly listeners = new Set<() => void>();
  private current: ServerNotice | null = null;

  constructor(
    queue: InstallQueue,
    delay: (ms: number) => Promise<void>,
    info: Pick<InfoReader, 'read'>,
  ) {
    this.queue = queue;
    this.delay = delay;
    this.info = info;
  }

  get notice(): ServerNotice | null {
    return this.current;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Devuelve la función que lo detiene. */
  connect(client: ApiClient, profileId: string): () => void {
    const connection = { open: true };
    void this.run(client, profileId, connection);
    return () => {
      connection.open = false;
    };
  }

  private async run(
    client: ApiClient,
    profileId: string,
    connection: { open: boolean },
  ): Promise<void> {
    /** Atendidas, pero el servidor aún no sabe que han llegado. */
    let received: string[] = [];
    let last: InfoReading | null = null;
    while (connection.open) {
      let wait: number;
      try {
        const reading = this.info.read(last);
        const installs = await client.sync(this.report(profileId), received, reading?.info);
        last = reading ?? last;
        received = [];
        for (const install of installs) {
          if (!connection.open) return;
          await this.start(client, profileId, install);
          received.push(install.id);
        }
        const active = this.queue.snapshot.some(
          (job) => !isFinished(job) && job.state !== 'paused',
        );
        const busy = received.length > 0 || active;
        wait = busy ? BUSY_MS : IDLE_MS;
      } catch (error) {
        const { code } = toAppError(error);
        // Un servidor anterior a la 0.5, o uno que ya no reconoce esta consola: insistir no sirve.
        if (code === 'NOT_FOUND' || code === 'AUTH') return;
        wait = RETRY_MS;
      }
      await this.delay(wait);
    }
  }

  private report(profileId: string): ConsoleJob[] {
    return this.queue.snapshot
      .filter((job) => job.profileId === profileId)
      .slice(-MAX_JOBS)
      .map((job) => {
        const fraction = jobFraction(job);
        return {
          id: job.id,
          gameId: job.gameId,
          title: jobName(job).slice(0, 200),
          // El panel no conoce la pausa, y un servidor anterior la rechazaría. El texto sí lo dice.
          state: job.state === 'paused' ? 'queued' : job.state,
          fraction: fraction === null ? null : Math.min(1, Math.max(0, fraction)),
          message: jobText(job).slice(0, 500),
        };
      });
  }

  private async start(client: ApiClient, profileId: string, install: InstallRequest) {
    try {
      const game = await client.game(install.gameId);
      this.queue.add(profileId, game, install);
      this.show({ id: install.id, text: t`Instalación pedida desde el panel: ${game.title}` });
    } catch (error) {
      const failure = toAppError(error);
      if (failure.transient) throw failure;
      this.show({ id: install.id, text: t`No se pudo instalar lo pedido. ${failure.message}` });
    }
  }

  show(notice: ServerNotice | null): void {
    this.current = notice;
    for (const listener of this.listeners) listener();
    if (!notice) return;
    void this.delay(NOTICE_MS).then(() => {
      if (this.current === notice) this.show(null);
    });
  }
}
