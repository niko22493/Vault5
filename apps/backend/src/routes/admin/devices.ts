import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ApiError, notFound } from '../../errors.ts';
import { t } from '../../i18n.ts';
import { viewerOf } from '../../store.ts';
import type { Context } from '../context.ts';
import { idOf } from '../schemas.ts';

/** Consolas, y lo que se les manda instalar. */
export function deviceRoutes(admin: FastifyInstance, { store, consoles }: Context): void {
  admin.get('/devices', () =>
    store.devices.list().map(({ info, ...device }) => {
      const games = store.games.idsByTitleId(info?.titles.map(({ titleId }) => titleId) ?? []);
      return {
        ...device,
        ...consoles.status(device.id),
        info: info && {
          ...info,
          titles: info.titles.map((title) => ({
            ...title,
            gameId: games.get(title.titleId) ?? null,
          })),
        },
      };
    }),
  );
  admin.delete('/devices/:id', (request, reply) => {
    const id = idOf(request);
    if (!store.devices.delete(id)) throw notFound(t`La consola`);
    consoles.forget(id);
    return reply.code(204).send();
  });
  admin.post('/devices/:id/installs', (request, reply) => {
    const id = idOf(request);
    const input = z
      .object({
        gameId: z.string(),
        game: z.boolean(),
        addonIds: z.array(z.string()).max(200),
      })
      .parse(request.body);
    const device = store.devices.list().find((item) => item.id === id);
    if (!device) throw notFound(t`La consola`);
    const game = store.games.get(input.gameId);
    if (!game) throw notFound(t`El juego`);
    const owner = device.username === null ? null : store.users.find(device.username);
    if (!store.games.canSee(viewerOf(owner), game.id)) {
      throw new ApiError(
        409,
        'NOT_ALLOWED',
        t`La cuenta de ${device.username ?? ''} no puede ver este juego. Cámbialo en Cuentas.`,
      );
    }
    const addons = store.addons.list(game.id).filter((addon) => input.addonIds.includes(addon.id));
    const addonIds = addons.map((addon) => addon.id);
    if (!input.game && addonIds.length === 0) {
      throw new ApiError(400, 'INVALID_INPUT', t`Elige al menos un paquete.`);
    }
    const files = [...(input.game ? [game] : []), ...addons];
    if (files.some(({ missing }) => missing)) {
      throw new ApiError(
        409,
        'MISSING_FILE',
        t`El fichero ya no está en su origen. Escanéalo si lo has vuelto a poner.`,
      );
    }
    if (files.some(({ integrity }) => integrity === 'mismatch')) {
      throw new ApiError(
        409,
        'DAMAGED_FILE',
        t`El fichero no coincide con su hash de referencia. Revísalo antes de instalarlo.`,
      );
    }
    consoles.install(id, { gameId: game.id, game: input.game, addonIds });
    return reply.code(202).send();
  });
}
