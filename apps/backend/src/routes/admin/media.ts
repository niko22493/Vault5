import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ApiError, notFound } from '../../errors.ts';
import { t } from '../../i18n.ts';
import { consoleImageMime, MAX_IMAGE_BYTES } from '../../pkg-metadata.ts';
import type { Game, ImageData } from '../../store.ts';
import type { Context } from '../context.ts';

const MAX_SCREENSHOTS = 12;

function imageOf(body: unknown): ImageData {
  const mime = Buffer.isBuffer(body) ? consoleImageMime(body) : null;
  if (mime === null) {
    throw new ApiError(
      415,
      'INVALID_IMAGE',
      t`La imagen debe ser PNG o JPEG, de 4 MB y 5 megapíxeles como máximo.`,
    );
  }
  return { mime, data: body as Buffer };
}

/** Carátulas, fondos, capturas y tráilers. */
export function mediaRoutes(
  admin: FastifyInstance,
  { store, storeMedia, toAdminGame, gameOf }: Context,
): void {
  admin.put('/games/:id/cover', { bodyLimit: MAX_IMAGE_BYTES }, (request) => {
    const game = gameOf(request);
    store.media.setCover(game.id, imageOf(request.body), 'user');
    return toAdminGame(store.games.get(game.id) as Game);
  });

  admin.put('/games/:id/backdrop', { bodyLimit: MAX_IMAGE_BYTES }, (request) => {
    const game = gameOf(request);
    const image = imageOf(request.body);
    store.transaction(() => {
      for (const media of store.media.list(game.id)) {
        if (media.kind === 'backdrop') store.media.delete(game.id, media.id);
      }
      store.media.add(game.id, 'backdrop', image, 'user');
    });
    return toAdminGame(store.games.get(game.id) as Game);
  });

  admin.post('/games/:id/screenshots', { bodyLimit: MAX_IMAGE_BYTES }, (request, reply) => {
    const game = gameOf(request);
    const image = imageOf(request.body);
    const count = store.media.list(game.id).filter(({ kind }) => kind === 'screenshot').length;
    if (count >= MAX_SCREENSHOTS) {
      throw new ApiError(
        409,
        'TOO_MANY_IMAGES',
        t`Cada juego admite ${MAX_SCREENSHOTS} capturas. Quita alguna antes de añadir otra.`,
      );
    }
    store.media.add(game.id, 'screenshot', image, 'user');
    return reply.code(201).send(toAdminGame(store.games.get(game.id) as Game));
  });

  admin.delete('/games/:id/media/:mediaId', (request) => {
    const game = gameOf(request);
    const { mediaId } = z.object({ mediaId: z.string() }).parse(request.params);
    if (!store.media.delete(game.id, mediaId)) throw notFound(t`La imagen`);
    return toAdminGame(store.games.get(game.id) as Game);
  });

  admin.delete('/games/:id/trailer', async (request) => {
    const game = gameOf(request);
    store.media.setTrailer(game.id, null);
    await storeMedia.clean(store.media.trailers().map(({ id }) => id));
    return toAdminGame(store.games.get(game.id) as Game);
  });
}
