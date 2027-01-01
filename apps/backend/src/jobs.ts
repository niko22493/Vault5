import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { t } from './i18n.ts';

export type JobState = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface Job {
  id: string;
  kind: 'scan' | 'verify' | 'info';
  label: string;
  state: JobState;
  /** De 0 a 1, o null si no se conoce el total. */
  progress: number | null;
  message: string;
  createdAt: string;
  finishedAt: string | null;
}

export interface JobContext {
  signal: AbortSignal;
  report(progress: number | null, message: string): void;
}

const HISTORY = 50;
const EMIT_INTERVAL_MS = 250;

/**
 * Cola en memoria, de uno en uno: los discos de un NAS rinden peor con lecturas
 * grandes en paralelo. Si el servidor se reinicia, los trabajos se vuelven a lanzar.
 */
export class JobQueue {
  readonly events = new EventEmitter<{ job: [Job] }>();
  private readonly jobs: Job[] = [];
  private readonly controllers = new Map<string, AbortController>();
  private tail: Promise<void> = Promise.resolve();

  constructor() {
    this.events.setMaxListeners(0);
  }

  list(): Job[] {
    return [...this.jobs];
  }

  /** Si queda alguno en espera o en marcha. */
  get busy(): boolean {
    return this.jobs.some(({ finishedAt }) => finishedAt === null);
  }

  /** Con `replace`, el anterior igual ya terminado desaparece del historial. */
  add(
    kind: Job['kind'],
    label: string,
    work: (context: JobContext) => Promise<string>,
    { replace = false } = {},
  ): Job {
    if (replace) {
      const same = (job: Job) =>
        job.kind === kind && job.label === label && job.finishedAt !== null;
      const index = this.jobs.findIndex(same);
      if (index >= 0) this.jobs.splice(index, 1);
    }
    const job: Job = {
      id: randomUUID(),
      kind,
      label,
      state: 'queued',
      progress: null,
      message: t`En espera`,
      createdAt: new Date().toISOString(),
      finishedAt: null,
    };
    const controller = new AbortController();
    this.controllers.set(job.id, controller);
    this.jobs.unshift(job);
    this.trim();
    this.emit(job);
    this.tail = this.tail.then(() => this.execute(job, controller.signal, work));
    return job;
  }

  cancel(id: string): boolean {
    const controller = this.controllers.get(id);
    if (!controller) return false;
    controller.abort();
    // El que está en marcha termina por su cuenta; el que espera se quita ya, sin aguardar su turno.
    const waiting = this.jobs.find((job) => job.id === id && job.state === 'queued');
    if (waiting) this.finish(waiting, 'cancelled', t`Cancelado`);
    return true;
  }

  /** Cancela lo pendiente y espera a que termine lo que esté en marcha. */
  async close(): Promise<void> {
    for (const controller of this.controllers.values()) controller.abort();
    await this.tail;
  }

  private async execute(
    job: Job,
    signal: AbortSignal,
    work: (context: JobContext) => Promise<string>,
  ): Promise<void> {
    if (job.finishedAt !== null) return;
    let lastEmit = 0;
    try {
      signal.throwIfAborted();
      job.state = 'running';
      job.message = t`En marcha`;
      this.emit(job);
      const message = await work({
        signal,
        report: (progress, message) => {
          job.progress = progress;
          job.message = message;
          if (Date.now() - lastEmit < EMIT_INTERVAL_MS) return;
          lastEmit = Date.now();
          this.emit(job);
        },
      });
      job.progress = 1;
      this.finish(job, 'completed', message);
    } catch (error) {
      if (signal.aborted) this.finish(job, 'cancelled', t`Cancelado`);
      else this.finish(job, 'failed', error instanceof Error ? error.message : String(error));
    }
  }

  private finish(job: Job, state: JobState, message: string): void {
    job.state = state;
    job.message = message;
    job.finishedAt = new Date().toISOString();
    this.controllers.delete(job.id);
    this.emit(job);
  }

  private emit(job: Job): void {
    this.events.emit('job', { ...job });
  }

  private trim(): void {
    while (this.jobs.length > HISTORY) {
      const index = this.jobs.findLastIndex((job) => job.finishedAt !== null);
      if (index < 0) return;
      this.jobs.splice(index, 1);
    }
  }
}
