import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ApiError, notFound } from '../../errors.ts';
import { t } from '../../i18n.ts';
import { providerFor, SOURCE_KINDS } from '../../providers/registry.ts';
import type { Source } from '../../store.ts';
import type { Context } from '../context.ts';
import { idOf, text } from '../schemas.ts';

const sourceInput = z.object({
  name: text(80).min(1),
  kind: z.enum(SOURCE_KINDS),
  config: z.record(z.string(), z.unknown()),
});

const toAdminSource = (source: Source) => {
  const { secretKeys } = providerFor(source.kind);
  const entries = Object.entries(source.config);
  return {
    id: source.id,
    name: source.name,
    kind: source.kind,
    createdAt: source.createdAt,
    scannedAt: source.scannedAt,
    locked: source.locked,
    config: Object.fromEntries(entries.filter(([key]) => !secretKeys.includes(key))),
    storedSecrets: entries.filter(([key]) => secretKeys.includes(key)).map(([key]) => key),
  };
};

/** Orígenes: dónde están los juegos. */
export function sourceRoutes(admin: FastifyInstance, { store, library, sourceOf }: Context): void {
  admin.get('/sources', () => store.sources.list().map(toAdminSource));

  admin.post('/sources', (request, reply) => {
    const input = sourceInput.parse(request.body);
    const parsed = providerFor(input.kind).schema.parse(input.config);
    const source = store.sources.create(input.name, input.kind, parsed as Record<string, unknown>);
    return reply.code(201).send(toAdminSource(source));
  });

  admin.patch('/sources/:id', (request) => {
    const source = sourceOf(request);
    const input = sourceInput.omit({ kind: true }).partial().strict().parse(request.body);
    // Un secreto omitido conserva su valor: el panel no lo conoce y no puede reenviarlo.
    const { schema, secretKeys } = providerFor(source.kind);
    const config = schema.parse({ ...source.config, ...input.config });
    const given = secretKeys.some((key) => input.config?.[key] !== undefined);
    const updated = {
      ...source,
      locked: source.locked && !given,
      name: input.name ?? source.name,
      config: config as Record<string, unknown>,
    };
    store.sources.update(updated);
    library.invalidate();
    return toAdminSource(updated);
  });

  admin.delete('/sources/:id', (request, reply) => {
    if (!store.sources.delete(idOf(request))) throw notFound(t`El origen`);
    library.invalidate();
    return reply.code(204).send();
  });

  admin.post('/sources/:id/test', async (request) => ({
    message: await library.provider(sourceOf(request)).check(),
  }));

  admin.get('/sources/:id/browse', (request) => {
    const { path } = z.object({ path: z.string().default('') }).parse(request.query);
    return library.provider(sourceOf(request)).list(path);
  });

  admin.post('/sources/:id/scan', (request, reply) => {
    const source = sourceOf(request);
    if (source.kind === 'http') {
      throw new ApiError(
        400,
        'SOURCE_UNSUPPORTED',
        t`Un origen HTTP no se puede escanear. Añade cada juego indicando su ruta.`,
      );
    }
    return reply.code(202).send(library.scan(source));
  });
}
