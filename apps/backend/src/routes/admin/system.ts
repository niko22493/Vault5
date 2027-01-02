import type { FastifyInstance } from 'fastify';
import type { ConsoleJob } from '@vault5/contracts';
import type { ConsoleStatus } from '../../consoles.ts';
import { notFound } from '../../errors.ts';
import { t } from '../../i18n.ts';
import type { Job } from '../../jobs.ts';
import { buildStats } from '../../stats.ts';
import type { Context } from '../context.ts';
import { idOf } from '../schemas.ts';

/** Lo que está pasando: trabajos, sucesos en directo y estadísticas. */
export function systemRoutes(
  admin: FastifyInstance,
  { store, jobs, auth, consoles }: Context,
): void {
  admin.get('/stats', () => buildStats(store));

  admin.get('/jobs', () => jobs.list());
  admin.delete('/jobs/:id', (request, reply) => {
    if (!jobs.cancel(idOf(request))) throw notFound(t`El trabajo`);
    return reply.code(204).send();
  });

  admin.get('/events', (request, reply) => {
    reply.hijack();
    const { raw } = reply;
    raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    });
    // La conexión dura horas: entre tanto se pudo cerrar la sesión o dejar de ser administrador.
    const send = (text: string) => {
      if (raw.writableEnded) return;
      try {
        auth.requireAdmin(request);
      } catch {
        return raw.end();
      }
      raw.write(text);
    };
    const write = (event: string, data: unknown) =>
      send(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    const sendJob = (job: Job) => write('job', job);
    const sendConsole = (status: ConsoleStatus) => write('console', status);
    const sendFinished = (deviceId: string, { title, message }: ConsoleJob) => {
      const device = store.devices.list().find(({ id }) => id === deviceId)?.name ?? '';
      write('finished', { device, title, message });
    };
    raw.write(': conectado\n\n');
    const heartbeat = setInterval(() => send(': sigo aquí\n\n'), 25_000);
    jobs.events.on('job', sendJob);
    consoles.events.on('console', sendConsole);
    consoles.events.on('finished', sendFinished);
    raw.once('close', () => {
      clearInterval(heartbeat);
      jobs.events.off('job', sendJob);
      consoles.events.off('console', sendConsole);
      consoles.events.off('finished', sendFinished);
    });
  });
}
