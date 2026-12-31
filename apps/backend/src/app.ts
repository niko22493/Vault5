import { readFile } from 'node:fs/promises';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  API_VERSION,
  GAME_SORTS,
  PLATFORMS,
  type Discover,
  type GameDetail,
  type GameSummary,
  type GenreCount,
  type HealthInfo,
  type Page,
  type PairResult,
  type StoreUpdate,
} from '@vault5/contracts';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Authenticator, PairingCodes } from './auth.ts';
import type { Config } from './config.ts';
import { SecretBox } from './crypto.ts';
import { sendContent, sendGame } from './download.ts';
import { buildDiscover } from './discover.ts';
import { ApiError, describeError, notFound } from './errors.ts';
import { PlayStationInfoProvider, type GameInfoProvider } from './game-info.ts';
import { JobQueue, type Job } from './jobs.ts';
import { Library, defaultProviderFactory, type ProviderFactory } from './library.ts';
import { MAX_IMAGE_BYTES, consoleImageMime } from './pkg-metadata.ts';
import { SOURCE_KINDS, providerFor } from './providers/registry.ts';
import { Store, type Game, type ImageData, type Source } from './store.ts';
import { StoreUpdates } from './store-update.ts';
import { VERSION } from './version.ts';

const IMAGE_LINK_MS = 24 * 60 * 60 * 1000;
const MAX_SCREENSHOTS = 12;
const PANEL_FILES: Record<string, string> = {
  'index.html': 'text/html; charset=utf-8',
  'panel.css': 'text/css; charset=utf-8',
  'panel.js': 'text/javascript; charset=utf-8',
  'inter.ttf': 'font/ttf',
};

const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  text(max)
    .nullable()
    .transform((value) => value || null);

const gameFields = z.object({
  title: text(200).min(1),
  titleId: optionalText(9),
  contentId: optionalText(36),
  version: optionalText(20),
  platform: z.enum(PLATFORMS),
  notes: text(5000),
  description: text(1000),
  genres: z
    .array(text(40).min(1))
    .max(10)
    .transform((names) => [...new Set(names)]),
  developer: optionalText(120),
  year: z.number().int().min(1950).max(2100).nullable(),
  score: z.number().int().min(0).max(100).nullable(),
  sha256: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^([0-9a-f]{64})?$/, 'El SHA-256 tiene 64 caracteres hexadecimales.')
    .nullable()
    .transform((value) => value || null),
});
const gameChanges = gameFields.partial().strict();
const newGame = gameFields.partial().extend({ sourceId: z.string(), path: z.string().min(1) });

const catalogQuery = z.object({
  q: text(100).default(''),
  platform: z.enum(PLATFORMS).optional(),
  genre: text(40).optional(),
  /** Separados por comas: así pide la consola sus favoritos. */
  ids: z
    .string()
    .max(5000)
    .transform((value) => value.split(',').filter(Boolean))
    .optional(),
  sort: z.enum(GAME_SORTS).default('title'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});

const toGameQuery = (input: unknown) => {
  const { q, platform, genre, ids, ...query } = catalogQuery.parse(input);
  return {
    ...query,
    search: q,
    platform: platform ?? null,
    genre: genre || null,
    ids: ids ?? null,
  };
};

const sourceInput = z.object({
  name: text(80).min(1),
  kind: z.enum(SOURCE_KINDS),
  config: z.record(z.string(), z.unknown()),
});

export interface App {
  server: FastifyInstance;
  store: Store;
  jobs: JobQueue;
}

export interface AppOptions {
  config: Config;
  databaseFile: string;
  /** Las pruebas lo sustituyen para simular orígenes. */
  createProvider?: ProviderFactory;
  infoProvider?: GameInfoProvider;
  /** Con qué se consulta GitHub. */
  updatesFetch?: typeof fetch;
}

export function createApp(options: AppOptions): App {
  const { config, databaseFile, createProvider, infoProvider, updatesFetch } = options;
  const box = new SecretBox(config.secretKey);
  const store = new Store(databaseFile, box);
  const jobs = new JobQueue();
  const library = new Library(
    store,
    jobs,
    createProvider ?? defaultProviderFactory(config.libraryDir),
    {
      provider: config.gameInfo === 'off' ? null : (infoProvider ?? new PlayStationInfoProvider()),
      automatic: config.gameInfo === 'auto',
      ...(infoProvider ? { pauseMs: 0 } : {}),
    },
  );
  const auth = new Authenticator(config.adminToken, store);
  const pairing = new PairingCodes();
  const updates = config.storeUpdates ? new StoreUpdates(config.dataDir, updatesFetch) : null;

  const server = Fastify({
    trustProxy: config.trustProxy,
    // Las conexiones SSE del panel no terminan solas; sin esto, el apagado se quedaría esperando.
    forceCloseConnections: true,
    logger: {
      level: config.logLevel,
      redact: ['req.headers.authorization'],
      serializers: {
        // Sin la query: las carátulas llevan ahí su firma.
        req: (request) => ({
          method: request.method,
          path: request.url.split('?')[0],
          ip: request.ip,
        }),
      },
    },
  });
  server.addContentTypeParser(/^image\//, { parseAs: 'buffer' }, (_request, body, done) =>
    done(null, body),
  );
  server.addHook('onClose', async () => {
    await Promise.all([jobs.close(), updates?.close()]);
    store.close();
  });

  server.setErrorHandler((error, request, reply) => {
    const known = describeError(error);
    if (known) {
      if (known.status >= 500) request.log.warn({ err: error }, 'Fallo en un origen');
      return reply.code(known.status).type('application/json').send(known.body);
    }
    request.log.error({ err: error }, 'Error interno');
    return reply
      .code(500)
      .type('application/json')
      .send({ error: { code: 'INTERNAL', message: 'Error interno del servidor.' } });
  });
  server.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'La ruta no existe.' } }),
  );

  server.addHook('onRequest', async (request, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    const { origin } = request.headers;
    if (origin === undefined || !config.corsOrigins.includes(origin)) return;
    reply.headers({
      'access-control-allow-origin': origin,
      vary: 'Origin',
      'access-control-expose-headers': 'Content-Range, ETag, Accept-Ranges',
    });
    if (request.method === 'OPTIONS') {
      return reply
        .code(204)
        .headers({
          'access-control-allow-methods': 'GET, HEAD, POST',
          'access-control-allow-headers': 'Authorization, Content-Type, Range, If-Range',
          'access-control-max-age': '600',
        })
        .send();
    }
  });
  // Fastify solo ejecuta los hooks de rutas existentes; el preflight necesita una.
  server.options('/*', (_request, reply) => reply.code(204).send());

  // --- Presentación ---

  /** `version` cambia con la imagen: así una dirección siempre devuelve lo mismo. */
  const imagePayload = (game: Game, version: string, expires: number) =>
    `${game.id}|${version}|${expires}`;

  function signedPath(game: Game, path: string, version: string): string {
    // Redondeado para que la dirección no cambie en cada consulta y la caché sirva de algo.
    const expires = (Math.floor(Date.now() / IMAGE_LINK_MS) + 2) * IMAGE_LINK_MS;
    const signature = box.sign(imagePayload(game, version, expires));
    return `/api/v1/games/${game.id}/${path}?exp=${expires}&sig=${signature}`;
  }

  const coverPath = (game: Game) =>
    game.coverUpdatedAt === null ? null : signedPath(game, 'cover', String(game.coverUpdatedAt));
  const mediaPath = (game: Game, mediaId: string) => signedPath(game, `media/${mediaId}`, mediaId);

  const toSummary = (game: Game): GameSummary => ({
    id: game.id,
    title: game.title,
    titleId: game.titleId,
    contentId: game.contentId,
    version: game.version,
    platform: game.platform,
    sizeBytes: game.sizeBytes,
    coverPath: coverPath(game),
    backdropPath: game.backdropId === null ? null : mediaPath(game, game.backdropId),
    description: game.description,
    genres: game.genres,
    year: game.year,
    score: game.score,
    integrity: game.integrity,
    addedAt: game.addedAt,
  });

  const toDetail = (game: Game): GameDetail => ({
    ...toSummary(game),
    developer: game.developer,
    screenshots: store
      .listMedia(game.id)
      .filter(({ kind }) => kind === 'screenshot')
      .map(({ id }) => mediaPath(game, id)),
    notes: game.notes,
    fileName: posix.basename(game.path),
    sha256: game.sha256,
    downloadPath: `/api/v1/games/${game.id}/download`,
  });

  const toAdminGame = (game: Game) => ({
    ...toDetail(game),
    sourceId: game.sourceId,
    path: game.path,
    media: store
      .listMedia(game.id)
      .map(({ id, kind }) => ({ id, kind, path: mediaPath(game, id) })),
  });

  const toAdminSource = (source: Source) => {
    const { secretKeys } = providerFor(source.kind);
    const entries = Object.entries(source.config);
    return {
      id: source.id,
      name: source.name,
      kind: source.kind,
      createdAt: source.createdAt,
      config: Object.fromEntries(entries.filter(([key]) => !secretKeys.includes(key))),
      storedSecrets: entries.filter(([key]) => secretKeys.includes(key)).map(([key]) => key),
    };
  };

  const idOf = (request: { params: unknown }) =>
    z.object({ id: z.string() }).parse(request.params).id;

  function gameOf(request: { params: unknown }): Game {
    const game = store.getGame(idOf(request));
    if (!game) throw notFound('El juego');
    return game;
  }

  function sourceOf(request: { params: unknown }): Source {
    const source = store.getSource(idOf(request));
    if (!source) throw notFound('El origen');
    return source;
  }

  function imageOf(body: unknown): ImageData {
    const mime = Buffer.isBuffer(body) ? consoleImageMime(body) : null;
    if (mime === null) {
      throw new ApiError(
        415,
        'INVALID_IMAGE',
        'La imagen debe ser PNG o JPEG, de 4 MB y 5 megapíxeles como máximo.',
      );
    }
    return { mime, data: body as Buffer };
  }

  // --- Rutas abiertas ---

  server.get('/api/v1/health', (): HealthInfo => ({
    status: 'ok',
    name: config.serverName,
    version: VERSION,
    apiVersion: API_VERSION,
  }));

  server.post('/api/v1/pair', (request): PairResult => {
    auth.limiter.assertAllowed(request.ip);
    const { code, deviceName } = z
      .object({ code: text(20), deviceName: text(60).min(1) })
      .parse(request.body);
    if (!pairing.consume(code)) {
      auth.limiter.fail(request.ip);
      throw new ApiError(401, 'INVALID_CODE', 'El código no es válido o ha caducado.');
    }
    return { token: store.createDevice(deviceName), deviceName };
  });

  // La firma sustituye al token porque <Image> no puede enviar cabeceras en la consola.
  function sendImage(
    request: FastifyRequest,
    reply: FastifyReply,
    version: (game: Game) => string,
    read: (game: Game) => { mime: string; data: Buffer } | null,
  ) {
    const game = store.getGame(idOf(request));
    const { exp, sig } = z.object({ exp: z.coerce.number(), sig: z.string() }).parse(request.query);
    if (!game || exp < Date.now() || !box.verify(imagePayload(game, version(game), exp), sig)) {
      throw new ApiError(403, 'INVALID_LINK', 'El enlace de la imagen ha caducado.');
    }
    const image = read(game);
    if (!image) throw notFound('La imagen');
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
      (game) => store.getCover(game.id),
    ),
  );
  server.get('/api/v1/games/:id/media/:mediaId', (request, reply) => {
    const { mediaId } = z.object({ mediaId: z.string() }).parse(request.params);
    return sendImage(
      request,
      reply,
      () => mediaId,
      (game) => store.getMedia(game.id, mediaId),
    );
  });

  server.get('/', (_request, reply) => reply.redirect('/admin/'));
  server.get('/admin', (_request, reply) => reply.redirect('/admin/'));
  server.get('/admin/*', async (request, reply) => {
    const { '*': file } = z.object({ '*': z.string() }).parse(request.params);
    const name = file || 'index.html';
    const type = Object.hasOwn(PANEL_FILES, name) ? PANEL_FILES[name] : undefined;
    if (type === undefined) throw notFound('La página');
    const path = fileURLToPath(new URL(`../panel/${name}`, import.meta.url));
    return reply
      .type(type)
      .headers({
        'cache-control': 'no-cache',
        'content-security-policy':
          "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        'referrer-policy': 'no-referrer',
      })
      .send(await readFile(path));
  });

  // --- Rutas de la consola ---

  server.register(async (api) => {
    api.addHook('onRequest', async (request) => auth.require(request, 'console'));

    api.get('/api/v1/games', (request): Page<GameSummary> => {
      const page = store.listGames(toGameQuery(request.query));
      return { ...page, items: page.items.map(toSummary) };
    });

    api.get('/api/v1/genres', (): GenreCount[] => store.listGenres());

    api.get('/api/v1/discover', (): Discover => {
      const { featured, rows } = buildDiscover(store, new Date());
      return {
        featured: featured.map(toSummary),
        rows: rows.map((row) => ({ ...row, items: row.items.map(toSummary) })),
      };
    });

    api.get('/api/v1/games/:id', (request): GameDetail => toDetail(gameOf(request)));

    // HEAD va declarado: el que genera Fastify pone `Content-Length: 0` si no hay cuerpo.
    api.route({
      method: ['GET', 'HEAD'],
      url: '/api/v1/games/:id/download',
      handler: (request, reply) => sendGame(library, gameOf(request), request, reply),
    });

    api.get('/api/v1/store/update', async (request): Promise<{ update: StoreUpdate | null }> => {
      const { current, refresh } = z
        .object({ current: text(20).default(''), refresh: z.stringbool().default(false) })
        .parse(request.query);
      const latest = updates && (await updates.check(refresh));
      if (!updates || !latest) return { update: null };
      // Se adelanta la descarga de GitHub para que la consola no tenga que esperarla.
      if (latest.version !== current) {
        updates.prepare(latest).catch((error: unknown) => {
          request.log.warn({ err: error }, 'No se pudo preparar la actualización de la tienda');
        });
      }
      const { version, notes, sizeBytes, sha256 } = latest;
      const downloadPath = `/api/v1/store/package/${version}`;
      return { update: { version, notes, sizeBytes, sha256, downloadPath } };
    });

    api.route({
      method: ['GET', 'HEAD'],
      url: '/api/v1/store/package/:version',
      handler: async (request, reply) => {
        const { version } = z.object({ version: z.string() }).parse(request.params);
        if (!updates) throw notFound('La actualización');
        const { release, read } = await updates.open(version);
        return sendContent(
          {
            fileName: `Vault5-PS5-v${release.version}.pkg`,
            size: release.sizeBytes,
            rangeable: true,
            etag: `"${release.sha256}"`,
            open: read,
          },
          request,
          reply,
        );
      },
    });
  });

  // --- Administración ---

  server.register(
    async (admin) => {
      admin.addHook('onRequest', async (request) => auth.require(request, 'admin'));

      admin.get('/sources', () => store.listSources().map(toAdminSource));

      admin.post('/sources', (request, reply) => {
        const input = sourceInput.parse(request.body);
        const parsed = providerFor(input.kind).schema.parse(input.config);
        const source = store.createSource(
          input.name,
          input.kind,
          parsed as Record<string, unknown>,
        );
        return reply.code(201).send(toAdminSource(source));
      });

      admin.patch('/sources/:id', (request) => {
        const source = sourceOf(request);
        const input = sourceInput.omit({ kind: true }).partial().strict().parse(request.body);
        // Un secreto omitido conserva su valor: el panel no lo conoce y no puede reenviarlo.
        const config = providerFor(source.kind).schema.parse({ ...source.config, ...input.config });
        const updated = {
          ...source,
          name: input.name ?? source.name,
          config: config as Record<string, unknown>,
        };
        store.updateSource(updated);
        library.invalidate();
        return toAdminSource(updated);
      });

      admin.delete('/sources/:id', (request, reply) => {
        if (!store.deleteSource(idOf(request))) throw notFound('El origen');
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
            'Un origen HTTP no se puede escanear. Añade cada juego indicando su ruta.',
          );
        }
        return reply.code(202).send(library.scan(source));
      });

      admin.get('/games', (request) => {
        const page = store.listGames(toGameQuery(request.query));
        return { ...page, items: page.items.map(toAdminGame) };
      });

      admin.post('/games', async (request, reply) => {
        const { sourceId, path, ...overrides } = newGame.parse(request.body);
        const source = store.getSource(sourceId);
        if (!source) throw notFound('El origen');
        const given = Object.fromEntries(
          Object.entries(overrides).filter(([, value]) => value !== null && value !== undefined),
        );
        return reply.code(201).send(toAdminGame(await library.importGame(source, path, given)));
      });

      admin.patch('/games/:id', (request) => {
        const game = gameOf(request);
        const changes = gameChanges.parse(request.body);
        // Un hash de referencia distinto invalida la verificación anterior.
        const rehash = changes.sha256 !== undefined && changes.sha256 !== game.sha256;
        const updated = store.updateGame(game.id, {
          ...changes,
          ...(rehash ? { integrity: 'unverified' as const } : {}),
        });
        return toAdminGame(updated as Game);
      });

      admin.delete('/games/:id', (request, reply) => {
        if (!store.deleteGame(idOf(request))) throw notFound('El juego');
        library.invalidate();
        return reply.code(204).send();
      });

      admin.post('/games/:id/verify', (request, reply) =>
        reply.code(202).send(library.verify(gameOf(request))),
      );

      admin.put('/games/:id/cover', { bodyLimit: MAX_IMAGE_BYTES }, (request) => {
        const game = gameOf(request);
        store.setCover(game.id, imageOf(request.body), 'user');
        return toAdminGame(store.getGame(game.id) as Game);
      });

      admin.put('/games/:id/backdrop', { bodyLimit: MAX_IMAGE_BYTES }, (request) => {
        const game = gameOf(request);
        const image = imageOf(request.body);
        store.transaction(() => {
          for (const media of store.listMedia(game.id)) {
            if (media.kind === 'backdrop') store.deleteMedia(game.id, media.id);
          }
          store.addMedia(game.id, 'backdrop', image, 'user');
        });
        return toAdminGame(store.getGame(game.id) as Game);
      });

      admin.post('/games/:id/screenshots', { bodyLimit: MAX_IMAGE_BYTES }, (request, reply) => {
        const game = gameOf(request);
        const image = imageOf(request.body);
        const count = store.listMedia(game.id).filter(({ kind }) => kind === 'screenshot').length;
        if (count >= MAX_SCREENSHOTS) {
          throw new ApiError(
            409,
            'TOO_MANY_IMAGES',
            `Cada juego admite ${MAX_SCREENSHOTS} capturas. Quita alguna antes de añadir otra.`,
          );
        }
        store.addMedia(game.id, 'screenshot', image, 'user');
        return reply.code(201).send(toAdminGame(store.getGame(game.id) as Game));
      });

      admin.delete('/games/:id/media/:mediaId', (request) => {
        const game = gameOf(request);
        const { mediaId } = z.object({ mediaId: z.string() }).parse(request.params);
        if (!store.deleteMedia(game.id, mediaId)) throw notFound('La imagen');
        return toAdminGame(store.getGame(game.id) as Game);
      });

      admin.post('/games/:id/info', (request, reply) => {
        const { query } = z.object({ query: text(200).optional() }).parse(request.body ?? {});
        return reply.code(202).send(library.findInfo(gameOf(request), query || null));
      });

      admin.get('/info', () => ({
        mode: config.gameInfo,
        pending: store.gamesWithoutInfo(false).length,
        missing: store.gamesWithoutInfo(true).length,
      }));
      admin.post('/info', (request, reply) => {
        const { retry } = z.object({ retry: z.boolean().default(false) }).parse(request.body ?? {});
        return reply.code(202).send(library.findMissingInfo(retry));
      });

      admin.get('/genres', () => store.listGenres());

      admin.get('/devices', () => store.listDevices());
      admin.post('/pairing-codes', (_request, reply) => reply.code(201).send(pairing.create()));
      admin.delete('/devices/:id', (request, reply) => {
        if (!store.deleteDevice(idOf(request))) throw notFound('La consola');
        return reply.code(204).send();
      });

      admin.get('/jobs', () => jobs.list());
      admin.delete('/jobs/:id', (request, reply) => {
        if (!jobs.cancel(idOf(request))) throw notFound('El trabajo');
        return reply.code(204).send();
      });

      admin.get('/events', (_request, reply) => {
        reply.hijack();
        const { raw } = reply;
        raw.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-store',
          'x-accel-buffering': 'no',
        });
        const send = (job: Job) => raw.write(`event: job\ndata: ${JSON.stringify(job)}\n\n`);
        raw.write(': conectado\n\n');
        const heartbeat = setInterval(() => raw.write(': sigo aquí\n\n'), 25_000);
        jobs.events.on('job', send);
        raw.once('close', () => {
          clearInterval(heartbeat);
          jobs.events.off('job', send);
        });
      });
    },
    { prefix: '/api/v1/admin' },
  );

  return { server, store, jobs };
}
