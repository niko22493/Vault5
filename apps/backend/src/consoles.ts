import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { ConsoleJob, ConsoleJobState, InstallRequest } from '@vault5/contracts';
import { ApiError } from './errors.ts';
import { t } from './i18n.ts';

/** La tienda informa cada pocos segundos mientras está abierta. */
const TIMEOUT_MS = 20_000;
const MAX_PENDING = 50;

export interface ConsoleStatus {
  deviceId: string;
  connected: boolean;
  jobs: ConsoleJob[];
  /** Instalaciones que la consola todavía no ha recogido. */
  pending: number;
  /** Cambia cuando la consola cuenta algo nuevo de sí misma. */
  revision: number;
}

interface Connection {
  jobs: ConsoleJob[];
  pending: InstallRequest[];
  timer: NodeJS.Timeout;
}

/**
 * Consolas con la tienda abierta. El servidor no puede llamar a la consola, así que ella pregunta:
 * en cada consulta cuenta lo que está haciendo y recoge lo que se le ha mandado instalar. Vive en
 * memoria porque deja de tener sentido en cuanto se cierra la tienda.
 */
export class ConsoleHub {
  readonly events = new EventEmitter<{
    console: [ConsoleStatus];
    /** Una descarga o instalación que acaba de terminar, bien o mal. */
    finished: [deviceId: string, job: ConsoleJob];
  }>();
  private readonly connections = new Map<string, Connection>();
  /**
   * Cómo estaba cada trabajo la última vez que se supo, también tras cerrar la tienda: así lo que
   * termina mientras tanto se nota, y lo que ya estaba hecho no se cuenta otra vez.
   */
  private readonly known = new Map<string, Map<string, ConsoleJobState>>();
  private readonly revisions = new Map<string, number>();

  constructor() {
    this.events.setMaxListeners(0);
  }

  get ids(): string[] {
    return [...this.connections.keys()];
  }

  /** `received` confirma lo recogido antes: si se pierde una respuesta, se vuelve a enviar. */
  sync(deviceId: string, jobs: ConsoleJob[], received: string[]): InstallRequest[] {
    const known = this.connections.get(deviceId);
    clearTimeout(known?.timer);
    const pending = (known?.pending ?? []).filter(({ id }) => !received.includes(id));
    const timer = setTimeout(() => this.disconnect(deviceId), TIMEOUT_MS);
    timer.unref();
    this.connections.set(deviceId, { jobs, pending, timer });
    this.noteFinished(deviceId, jobs);
    const changed =
      !known ||
      known.pending.length !== pending.length ||
      JSON.stringify(known.jobs) !== JSON.stringify(jobs);
    if (changed) this.emit(deviceId);
    return pending;
  }

  install(deviceId: string, request: Omit<InstallRequest, 'id'>): void {
    const connection = this.connections.get(deviceId);
    if (!connection) {
      throw new ApiError(
        409,
        'CONSOLE_OFFLINE',
        t`La consola no está conectada. Abre Vault5 en ella y vuelve a probar.`,
      );
    }
    if (connection.pending.length >= MAX_PENDING) {
      throw new ApiError(
        429,
        'RATE_LIMITED',
        t`La consola tiene demasiadas peticiones pendientes.`,
      );
    }
    connection.pending.push({ id: randomUUID(), ...request });
    this.emit(deviceId);
  }

  /** Ha cambiado lo que se guarda de ella. */
  touch(deviceId: string): void {
    this.revisions.set(deviceId, (this.revisions.get(deviceId) ?? 0) + 1);
    this.emit(deviceId);
  }

  status(deviceId: string): ConsoleStatus {
    const connection = this.connections.get(deviceId);
    return {
      deviceId,
      connected: connection !== undefined,
      jobs: connection?.jobs ?? [],
      pending: connection?.pending.length ?? 0,
      revision: this.revisions.get(deviceId) ?? 0,
    };
  }

  /** Al quitarle el acceso. */
  forget(deviceId: string): void {
    this.disconnect(deviceId);
    this.known.delete(deviceId);
    this.revisions.delete(deviceId);
  }

  private noteFinished(deviceId: string, jobs: ConsoleJob[]): void {
    const before = this.known.get(deviceId);
    this.known.set(deviceId, new Map(jobs.map(({ id, state }) => [id, state])));
    // La primera vez no se sabe cuándo terminó cada cosa.
    if (!before) return;
    for (const job of jobs) {
      const finished = job.state === 'completed' || job.state === 'failed';
      if (finished && before.get(job.id) !== job.state) this.events.emit('finished', deviceId, job);
    }
  }

  private disconnect(deviceId: string): void {
    const connection = this.connections.get(deviceId);
    if (!connection) return;
    clearTimeout(connection.timer);
    this.connections.delete(deviceId);
    this.emit(deviceId);
  }

  close(): void {
    for (const { timer } of this.connections.values()) clearTimeout(timer);
    this.connections.clear();
  }

  private emit(deviceId: string): void {
    this.events.emit('console', this.status(deviceId));
  }
}
