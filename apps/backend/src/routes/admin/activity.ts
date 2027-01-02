import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Context } from '../context.ts';

const activityQuery = z.object({
  result: z.enum(['all', 'failed']).default('all'),
  device: z.string().max(100).optional(),
  user: z.string().max(40).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

/** Historial de instalaciones en las consolas. */
export function activityRoutes(admin: FastifyInstance, { store }: Context): void {
  admin.get('/activity', (request) => {
    const { result, device, user, ...page } = activityQuery.parse(request.query);
    return {
      ...store.activity.list({
        ...page,
        failed: result === 'failed',
        deviceId: device || null,
        username: user || null,
      }),
      ...store.activity.people(),
    };
  });
  admin.delete('/activity', (_request, reply) => {
    store.activity.clear();
    return reply.code(204).send();
  });
}
