import { GAME_SORTS, PLATFORMS } from '@vault5/contracts';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ApiError, notFound } from '../../errors.ts';
import { t } from '../../i18n.ts';
import type { Collection } from '../../store.ts';
import type { Context } from '../context.ts';
import { idArray, idOf, text } from '../schemas.ts';

const year = z.number().int().min(1950).max(2100).nullable().default(null);
const collectionRules = z
  .object({
    platform: z.enum(PLATFORMS).nullable().default(null),
    genres: z.array(text(40).min(1)).max(20).default([]),
    minScore: z.number().int().min(1).max(100).nullable().default(null),
    fromYear: year,
    toYear: year,
    maxAge: z.number().int().min(3).max(18).nullable().default(null),
    addedDays: z.number().int().min(1).max(3650).nullable().default(null),
    sort: z.enum(GAME_SORTS).default('title'),
  })
  .strict()
  .refine(
    ({ sort: _sort, genres, ...rest }) => {
      return genres.length > 0 || Object.values(rest).some((value) => value !== null);
    },
    { error: () => t`Elige al menos una regla.` },
  );
const collectionChanges = z
  .object({ name: text(60).min(1), gameIds: idArray, rules: collectionRules.nullable() })
  .partial()
  .strict()
  .refine(({ gameIds, rules }) => !gameIds || !rules, {
    error: () => t`Una colección automática no tiene juegos elegidos a mano.`,
  });

/** Colecciones. */
export function collectionRoutes(admin: FastifyInstance, { store }: Context): void {
  const collectionOf = (id: string): Collection => {
    const collection = store.collections.list().find((item) => item.id === id);
    if (!collection) throw notFound(t`La colección`);
    return collection;
  };
  const changesOf = ({ name, gameIds, rules }: z.infer<typeof collectionChanges>) => ({
    ...(name === undefined ? {} : { name }),
    ...(gameIds === undefined ? {} : { gameIds }),
    ...(rules === undefined ? {} : { rules }),
  });
  admin.get('/collections', () => store.collections.list());
  admin.post('/collections', (request, reply) => {
    const changes = collectionChanges.parse(request.body);
    const id = store.collections.create(text(60).min(1).parse(changes.name));
    store.collections.update(id, changesOf(changes));
    return reply.code(201).send(collectionOf(id));
  });
  admin.patch('/collections/:id', (request) => {
    const { id, rules } = collectionOf(idOf(request));
    const changes = collectionChanges.parse(request.body);
    if (rules && changes.gameIds && changes.rules === undefined) {
      throw new ApiError(
        409,
        'AUTOMATIC_COLLECTION',
        t`Una colección automática no tiene juegos elegidos a mano.`,
      );
    }
    store.collections.update(id, changesOf(changes));
    return collectionOf(id);
  });
  // Para ver qué juegos cumplen unas reglas antes de guardarlas.
  admin.post('/collections/preview', (request) => {
    const rules = collectionRules.parse(request.body);
    const { total, items } = store.games.list({
      ...{ search: '', platform: null, genre: null, ids: null, titleIds: null, missing: false },
      ...{ viewer: null, rules, sort: rules.sort, page: 1, pageSize: 5 },
    });
    return { total, titles: items.map(({ title }) => title) };
  });
  admin.put('/collections', (request) => {
    const { ids } = z.object({ ids: idArray }).strict().parse(request.body);
    store.collections.sort(ids);
    return store.collections.list();
  });
  admin.delete('/collections/:id', (request, reply) => {
    store.collections.delete(collectionOf(idOf(request)).id);
    return reply.code(204).send();
  });
}
