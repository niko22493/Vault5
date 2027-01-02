import { ADDON_KINDS } from '@vault5/contracts';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { notFound } from '../../errors.ts';
import { t } from '../../i18n.ts';
import type { StoredAddon } from '../../store.ts';
import type { Context } from '../context.ts';
import { optionalText, sha256, text, withRehash } from '../schemas.ts';

const addonChanges = z
  .object({
    gameId: z.string().nullable(),
    kind: z.enum(ADDON_KINDS),
    title: text(200).min(1),
    version: optionalText(20),
    sha256,
  })
  .partial()
  .strict();

/** Actualizaciones y DLC. */
export function addonRoutes(
  admin: FastifyInstance,
  { store, library, toAdminAddon, gameOf, addonOf }: Context,
): void {
  admin.get('/addons', () => store.addons.list(null).map(toAdminAddon));

  admin.post('/games/:id/addons', async (request, reply) => {
    const game = gameOf(request);
    const input = z
      .object({
        sourceId: z.string(),
        path: z.string().min(1),
        kind: z.enum(ADDON_KINDS).nullable().default(null),
      })
      .parse(request.body);
    const source = store.sources.get(input.sourceId);
    if (!source) throw notFound(t`El origen`);
    const addon = await library.importAddon(source, input.path, game, input.kind);
    return reply.code(201).send(toAdminAddon(addon));
  });

  admin.post('/games/:id/convert', (request) => {
    const game = gameOf(request);
    const input = z.object({ gameId: z.string(), kind: z.enum(ADDON_KINDS) }).parse(request.body);
    const target = store.games.get(input.gameId);
    if (!target) throw notFound(t`El juego`);
    return toAdminAddon(library.convertToAddon(game, target, input.kind));
  });

  admin.patch('/addons/:id', (request) => {
    const addon = addonOf(request);
    const changes = withRehash(addon, addonChanges.parse(request.body));
    if (changes.gameId && !store.games.get(changes.gameId)) throw notFound(t`El juego`);
    return toAdminAddon(store.addons.update(addon.id, changes) as StoredAddon);
  });

  admin.delete('/addons/:id', (request, reply) => {
    store.addons.delete(addonOf(request).id);
    library.invalidate();
    return reply.code(204).send();
  });

  admin.post('/addons/:id/verify', (request, reply) =>
    reply.code(202).send(library.verify(addonOf(request))),
  );
}
