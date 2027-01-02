import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendLivePackage } from '../download.ts';
import { ApiError, notFound } from '../errors.ts';
import { t } from '../i18n.ts';
import { redirectToStore } from '../store-media.ts';
import { type Game, type StoredImage, viewerOf } from '../store.ts';
import type { Context } from './context.ts';
import { imagePayload, livePayload } from './links.ts';
import { idOf } from './schemas.ts';

/** Imágenes, tráilers e instalaciones en directo: van firmadas, porque quien las pide no puede enviar el token. */
export function signedRoutes(
  server: FastifyInstance,
  { box, store, library, storeMedia, canDownload }: Context,
): void {
  // La firma sustituye al token porque <Image> no puede enviar cabeceras en la consola.
  function signedGame(request: FastifyRequest, version: (game: Game) => string | null) {
    const game = store.games.get(idOf(request));
    const { exp, sig, via } = z
      .object({
        exp: z.coerce.number(),
        sig: z.string(),
        /** La consola pide que lo de PlayStation Store pase por aquí cuando no llega a ella. */
        via: z.string().optional(),
      })
      .parse(request.query);
    const signed = game && version(game);
    if (!game || !signed || exp < Date.now()) return null;
    if (!box.verify(imagePayload(game, signed, exp), sig)) return null;
    return { game, relay: via === 'server' };
  }

  async function sendImage(
    request: FastifyRequest,
    reply: FastifyReply,
    version: (game: Game) => string,
    read: (game: Game) => StoredImage | null,
  ) {
    const found = signedGame(request, version);
    if (!found) throw new ApiError(403, 'INVALID_LINK', t`El enlace de la imagen ha caducado.`);
    const stored = read(found.game);
    const url = stored?.data.length === 0 ? stored.url : null;
    if (url !== null && !found.relay) return redirectToStore(url, reply);
    const image = url === null ? stored : await storeMedia.image(url);
    if (!image) throw notFound(t`La imagen`);
    return reply
      .type(image.mime)
      .header('cache-control', 'private, max-age=86400, immutable')
      .send(image.data);
  }

  server.get('/api/v1/games/:id/cover', (request, reply) =>
    sendImage(
      request,
      reply,
      (game) => String(game.coverUpdatedAt),
      (game) => store.media.getCover(game.id),
    ),
  );
  server.get('/api/v1/games/:id/media/:mediaId', (request, reply) => {
    const { mediaId } = z.object({ mediaId: z.string() }).parse(request.params);
    return sendImage(
      request,
      reply,
      () => mediaId,
      (game) => store.media.get(game.id, mediaId),
    );
  });

  server.route({
    method: ['GET', 'HEAD'],
    url: '/api/v1/games/:id/trailer',
    handler: async (request, reply) => {
      const found = signedGame(request, (game) => game.trailerId);
      const trailer = found && store.media.getTrailer(found.game.id);
      if (!trailer) {
        throw new ApiError(403, 'INVALID_LINK', t`El enlace del tráiler ha caducado.`);
      }
      return storeMedia.sendTrailer(trailer, found.relay, request, reply);
    },
  });

  // Para el instalador de la consola, que tampoco puede enviar el token.
  server.route({
    method: ['GET', 'HEAD'],
    url: '/api/v1/live/:exp/:device/:sig/:file',
    handler: (request, reply) => {
      const params = z
        .object({
          exp: z.coerce.number(),
          device: z.string(),
          sig: z.string(),
          file: z.string(),
        })
        .parse(request.params);
      const { exp, sig, file } = params;
      // También pregunta por ficheros que podrían acompañar al paquete, como un «.crc».
      const id = /^([\w-]+)\.pkg$/.exec(file)?.[1];
      if (id === undefined) throw notFound(t`El fichero`);
      const valid = exp >= Date.now() && box.verify(livePayload(id, params.device, exp), sig);
      // Se pudo quitar la consola, o cambiar lo que puede ver su cuenta, después de darle la dirección.
      const device = valid ? store.devices.get(params.device) : null;
      if (!device) {
        throw new ApiError(403, 'INVALID_LINK', t`El enlace del paquete ha caducado.`);
      }
      const found = store.games.get(id) ?? store.addons.get(id);
      if (found?.format !== 'pkg' || !canDownload(viewerOf(device.user), found)) {
        throw notFound(t`El paquete`);
      }
      return sendLivePackage(library, found, request, reply);
    },
  });
}
