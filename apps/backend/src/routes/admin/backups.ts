import type { Readable } from 'node:stream';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { MAX_UPLOAD_BYTES } from '../../backups.ts';
import { ApiError } from '../../errors.ts';
import { t } from '../../i18n.ts';
import type { Context } from '../context.ts';

/** Copias de seguridad. */
export function backupRoutes(admin: FastifyInstance, { jobs, backups }: Context): void {
  const nameOf = (request: FastifyRequest) =>
    z.object({ name: z.string().max(100) }).parse(request.params).name;
  // Se escribe en el disco según llega: no cabe en memoria.
  admin.addContentTypeParser('application/octet-stream', (_request, payload, done) =>
    done(null, payload),
  );
  admin.get('/backups', () => backups.list());
  admin.post('/backups', async (_request, reply) =>
    reply.code(201).send(await backups.create('manual')),
  );
  admin.post('/backups/upload', { bodyLimit: MAX_UPLOAD_BYTES }, async (request, reply) => {
    const { body } = request;
    if (!body || typeof (body as Readable).pipe !== 'function') {
      throw new ApiError(400, 'INVALID_BACKUP', t`Falta el fichero de la copia.`);
    }
    return reply.code(201).send(await backups.upload(body as Readable));
  });
  admin.get('/backups/:name', async (request, reply) => {
    const { backup, stream } = await backups.open(nameOf(request));
    return reply
      .type('application/octet-stream')
      .headers({
        'content-length': backup.sizeBytes,
        'content-disposition': `attachment; filename="${backup.name}"`,
        'cache-control': 'no-store',
      })
      .send(stream);
  });
  admin.delete('/backups/:name', async (request, reply) => {
    await backups.remove(nameOf(request));
    return reply.code(204).send();
  });
  admin.post('/backups/:name/restore', async (request, reply) => {
    await backups.restore(nameOf(request), () => jobs.busy);
    return reply.code(204).send();
  });
}
