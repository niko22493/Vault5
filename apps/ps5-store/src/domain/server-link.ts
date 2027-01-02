import type { ConsoleJob, InstallRequest } from '@vault5/contracts';
import type { ApiClient } from './api-client.ts';
import type { InfoReader, InfoReading } from './console-info.ts';
import { toAppError } from './errors.ts';
import { jobFraction, jobName, jobText } from './job-text.ts';
import type { NoticeInput } from './notices.ts';
import { isFinished } from './queue-job.ts';
import type { InstallQueue } from './queue.ts';
import { t } from '../i18n/index.ts';

export const IDLE_MS = 5000;
export const BUSY_MS = 2000;
export const RETRY_MS = 15_000;
/** Cuántas veces seguidas tiene que fallar para avisar: cerca de un minuto. */
export const LOST_AFTER = 4;
/** Límite del servidor. */
const MAX_JOBS = 100;

/**
 * Mantiene al día el panel del servidor: le cuenta cómo van las descargas y qué hay en la consola, y
 * pone en cola lo que se pida desde allí. Pregunta la consola porque el servidor no puede abrir una conexión hacia ella.
 */
export class ServerLink {
  private readonly queue: InstallQueue;
  private readonly delay: (ms: number) => Promise<void>;
  private readonly info: Pick<InfoReader, 'read'>;
  private readonly announce: (notice: NoticeInput) => void;

  constructor(
    queue: InstallQueue,
    delay: (ms: number) => Promise<void>,
    info: Pick<InfoReader, 'read'>,
    announce: (notice: NoticeInput) => void,
  ) {
    this.queue = queue;
    this.delay = delay;
    this.info = info;
    this.announce = announce;
  }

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
    /** Fallos seguidos; null hasta que responda por primera vez: si no, ya se ve en la pantalla. */
    let failures: number | null = null;
    while (connection.open) {
      let wait: number;
      try {
        const reading = this.info.read(last);
        const installs = await client.sync(this.report(profileId), received, reading?.info);
        if (failures !== null && failures >= LOST_AFTER && connection.open) this.announceBack();
        failures = 0;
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
        if (failures !== null) failures += 1;
        if (failures === LOST_AFTER && connection.open) this.announceLost();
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
      const { id: gameId, titleId, title } = game;
      const text = t`Instalación pedida desde el panel`;
      this.announce({ kind: 'download', title, text, gameId, titleId });
    } catch (error) {
      const failure = toAppError(error);
      if (failure.transient) throw failure;
      this.announce({
        kind: 'failed',
        title: t`No se pudo instalar lo pedido`,
        text: failure.message,
      });
    }
  }

  private announceLost(): void {
    this.announce({
      kind: 'offline',
      title: t`El servidor no responde`,
      text: t`La tienda sigue intentándolo.`,
      key: 'server',
    });
  }

  private announceBack(): void {
    this.announce({
      kind: 'online',
      title: t`Conexión recuperada`,
      text: t`El servidor vuelve a responder.`,
      key: 'server',
    });
  }
}
