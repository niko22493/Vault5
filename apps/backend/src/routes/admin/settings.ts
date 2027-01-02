import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type Language, LANGUAGES } from '../../i18n.ts';
import { NOTICE_EVENTS, NOTICE_FORMATS } from '../../notifier.ts';
import type { Context } from '../context.ts';

const SCAN_MINUTES = [0, 15, 60, 360, 1440];
const BACKUP_DAYS = [0, 1, 7, 30];

/** Ajustes del servidor y avisos. */
export function settingRoutes(
  admin: FastifyInstance,
  {
    store,
    library,
    storeMedia,
    savesMedia,
    schedule,
    backups,
    notifier,
    savedLanguage,
    applyLanguage,
  }: Context,
): void {
  const settings = () => ({
    scanMinutes: schedule.minutes,
    backupDays: backups.days,
    language: savedLanguage(),
    saveMedia: savesMedia(),
  });
  admin.get('/settings', settings);
  admin.patch('/settings', (request) => {
    const input = z
      .object({
        scanMinutes: z.number().refine((value) => SCAN_MINUTES.includes(value)),
        backupDays: z.number().refine((value) => BACKUP_DAYS.includes(value)),
        language: z.enum(LANGUAGES),
        saveMedia: z.boolean(),
      })
      .partial()
      .strict()
      .parse(request.body);
    if (input.scanMinutes !== undefined) schedule.minutes = input.scanMinutes;
    if (input.backupDays !== undefined) backups.days = input.backupDays;
    if (input.language !== undefined) {
      store.settings.set('language', input.language satisfies Language);
      applyLanguage();
    }
    if (input.saveMedia !== undefined && input.saveMedia !== savesMedia()) {
      store.settings.set('save-media', input.saveMedia ? 'yes' : 'no');
      // Lo ya guardado no se borra al desactivarlo.
      if (input.saveMedia) library.keepMedia({ files: storeMedia, keep: savesMedia });
    }
    return settings();
  });

  const notices = () => {
    const { url, format, events } = notifier.settings;
    // La dirección es como una contraseña: solo se dice a qué servidor va.
    const host = url === null ? null : new URL(url).host;
    return { host, format, events, failure: notifier.failure };
  };
  admin.get('/notifications', notices);
  admin.put('/notifications', (request) => {
    const { url, ...input } = z
      .object({
        /** Sin indicar, se conserva la que hay. */
        url: z
          .url({ protocol: /^https?$/ })
          .max(2000)
          .nullable()
          .optional(),
        format: z.enum(NOTICE_FORMATS),
        events: z.array(z.enum(NOTICE_EVENTS)).max(NOTICE_EVENTS.length),
      })
      .strict()
      .parse(request.body);
    notifier.settings = { ...input, url: url === undefined ? notifier.settings.url : url };
    return notices();
  });
  admin.post('/notifications/test', async (_request, reply) => {
    await notifier.test();
    return reply.code(204).send();
  });
}
