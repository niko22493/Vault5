import { PLATFORMS } from '@vault5/contracts';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { editGames, MAX_GENRES } from '../../bulk-edit.ts';
import { notFound } from '../../errors.ts';
import { t } from '../../i18n.ts';
import type { Game } from '../../store.ts';
import type { Context } from '../context.ts';
import { idArray, idOf, optionalText, sha256, text, toGameQuery, withRehash } from '../schemas.ts';

const genres = z
  .array(text(40).min(1))
  .max(MAX_GENRES)
  .transform((names) => [...new Set(names)]);
const minAge = z.number().int().min(0).max(18).nullable();

const gameFields = z.object({
  title: text(200).min(1),
  titleId: optionalText(9),
  contentId: optionalText(36),
  version: optionalText(20),
  platform: z.enum(PLATFORMS),
  notes: text(5000),
  description: text(1000),
  genres,
  developer: optionalText(120),
  year: z.number().int().min(1950).max(2100).nullable(),
  score: z.number().int().min(0).max(100).nullable(),
  minAge,
  minFirmware: z
    .string()
    .trim()
    .regex(/^(\d{1,2}\.\d{2})?$/, {
      error: () => t`El firmware se escribe como 10.40.`,
    })
    .nullable()
    .transform((value) => value || null),
  sha256,
});
const gameChanges = gameFields.partial().strict();
const newGame = gameFields.partial().extend({ sourceId: z.string(), path: z.string().min(1) });
const bulkChanges = z
  .object({
    ids: idArray.min(1),
    minAge: minAge.optional(),
    addGenres: genres.default([]),
    removeGenres: z.array(text(40)).max(1000).default([]),
    addTo: idArray.default([]),
    removeFrom: idArray.default([]),
    hideFrom: idArray.default([]),
    showTo: idArray.default([]),
  })
  .strict();

/** Los juegos y sus fichas. */
export function gameRoutes(
  admin: FastifyInstance,
  { config, store, library, info, toAdminGames, toAdminGame, gameOf }: Context,
): void {
  admin.get('/games', (request) => {
    const page = store.games.list(toGameQuery(request.query, true, null));
    return { ...page, items: toAdminGames(page.items) };
  });

  // Para elegir de una vez todos los de una búsqueda, estén o no en la página que se ve.
  admin.get('/games/ids', (request) => ({
    ids: store.games.ids(toGameQuery(request.query, true, null)),
  }));

  admin.patch('/games', (request) => {
    const { ids, ...changes } = bulkChanges.parse(request.body);
    return { changed: editGames(store, ids, changes) };
  });

  admin.post('/games', async (request, reply) => {
    const { sourceId, path, ...overrides } = newGame.parse(request.body);
    const source = store.sources.get(sourceId);
    if (!source) throw notFound(t`El origen`);
    const given = Object.fromEntries(
      Object.entries(overrides).filter(([, value]) => value !== null && value !== undefined),
    );
    return reply.code(201).send(toAdminGame(await library.importGame(source, path, given)));
  });

  admin.patch('/games/:id', (request) => {
    const game = gameOf(request);
    const changes = withRehash(game, gameChanges.parse(request.body));
    return toAdminGame(store.games.update(game.id, changes) as Game);
  });

  admin.delete('/games/:id', (request, reply) => {
    if (!store.games.delete(idOf(request))) throw notFound(t`El juego`);
    library.invalidate();
    return reply.code(204).send();
  });

  admin.post('/games/:id/verify', (request, reply) =>
    reply.code(202).send(library.verify(gameOf(request))),
  );

  admin.post('/games/:id/info', (request, reply) => {
    const { query } = z.object({ query: text(200).optional() }).parse(request.body ?? {});
    return reply.code(202).send(info.find(gameOf(request), query || null));
  });

  admin.get('/info', () => ({
    mode: config.gameInfo,
    pending: store.games.withoutInfo(false).length,
    missing: store.games.withoutInfo(true).length,
  }));
  admin.post('/info', (request, reply) => {
    const { retry } = z.object({ retry: z.boolean().default(false) }).parse(request.body ?? {});
    return reply.code(202).send(info.findMissing(retry));
  });

  // Lo que el último escaneo no encontró. Las consolas dejan de verlo, pero la ficha se conserva
  // hasta que se quite: el disco puede estar desconectado solo un rato.
  admin.get('/missing', () => store.files.missingTitles());
  admin.delete('/missing', (_request, reply) => {
    store.transaction(() => store.files.deleteMissing());
    library.invalidate();
    return reply.code(204).send();
  });

  admin.get('/genres', () => store.games.genres(null));
}
