import type { FastifyInstance } from 'fastify';
import type { Context } from '../context.ts';
import { activityRoutes } from './activity.ts';
import { addonRoutes } from './addons.ts';
import { backupRoutes } from './backups.ts';
import { collectionRoutes } from './collections.ts';
import { deviceRoutes } from './devices.ts';
import { gameRoutes } from './games.ts';
import { mediaRoutes } from './media.ts';
import { settingRoutes } from './settings.ts';
import { sourceRoutes } from './sources.ts';
import { systemRoutes } from './system.ts';
import { userRoutes } from './users.ts';

/** Solo para administradores. */
export function adminRoutes(admin: FastifyInstance, context: Context): void {
  admin.addHook('onRequest', async (request) => void context.auth.requireAdmin(request));
  for (const routes of [
    sourceRoutes,
    gameRoutes,
    addonRoutes,
    mediaRoutes,
    collectionRoutes,
    settingRoutes,
    backupRoutes,
    deviceRoutes,
    userRoutes,
    activityRoutes,
    systemRoutes,
  ]) {
    routes(admin, context);
  }
}
