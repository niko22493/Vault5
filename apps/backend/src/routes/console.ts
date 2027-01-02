import { posix } from 'node:path';
import {
  CHECK_STATES,
  compareVersions,
  CONSOLE_JOB_STATES,
  type Discover,
  GAME_FORMATS,
  type GameDetail,
  type GameFiles,
  type GameSummary,
  type GenreCount,
  type InstallRequest,
  type Page,
  type StoreUpdate,
} from '@vault5/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { buildDiscover } from '../discover.ts';
import { sendContent, sendFolderFile, sendPackage } from '../download.ts';
import { ApiError, notFound } from '../errors.ts';
import { currentLanguage, t } from '../i18n.ts';
import { similarGames } from '../similar.ts';
import { notesIn } from '../store-update.ts';
import type { Game } from '../store.ts';
import type { Context } from './context.ts';
import { text, toGameQuery } from './schemas.ts';

/** Lo que cabe en una respuesta que la consola acepte. */
const FILES_PER_PAGE = 5000;
const MAX_SIMILAR = 12;
/** Los que caben en la dirección con la que la consola los pide. */
const MAX_FAVORITES = 100;
const amount = z.number().min(0);
const consoleInfo = z.object({
  storeVersion: z.string().max(20),
  firmware: z.string().max(20).nullable(),
  disks: z.array(z.object({ root: z.string().max(40), total: amount, free: amount })).max(20),
  titles: z
    .array(
      z.object({
        titleId: z.string().max(9),
        title: z.string().max(200).nullable(),
        version: z.string().max(20).nullable(),
        sizeBytes: amount.nullable(),
        format: z.enum(GAME_FORMATS),
        update: z.boolean(),
      }),
    )
    .max(2000),
});
const consoleReport = z.object({
  checks: z
    .array(
      z.object({
        label: z.string().max(100),
        state: z.enum(CHECK_STATES),
        detail: z.string().max(500),
      }),
    )
    .max(30),
});

/** Lo que cuenta la consola solo se muestra en el panel, pero no por eso puede ser enorme. */
const consoleSync = z.object({
  jobs: z
    .array(
      z.object({
        id: z.string().max(200),
        gameId: z.string().max(100),
        title: z.string().max(200),
        state: z.enum(CONSOLE_JOB_STATES),
        fraction: z.number().min(0).max(1).nullable(),
        message: z.string().max(500),
      }),
    )
    .max(100),
  received: z.array(z.string().max(100)).max(100),
  /** Solo cuando ha cambiado. */
  info: consoleInfo.optional(),
});

/** El catálogo, las descargas y lo que la consola cuenta de sí misma. */
export function consoleRoutes(
  api: FastifyInstance,
  {
    store,
    library,
    auth,
    consoles,
    updates,
    toSummaries,
    toDetail,
    addonOf,
    viewer,
    visibleGame,
    canDownload,
  }: Context,
): void {
  api.addHook('onRequest', async (request) => void auth.identify(request));

  api.get('/api/v1/games', (request): Page<GameSummary> => {
    const page = store.games.list(toGameQuery(request.query, false, viewer(request)));
    return { ...page, items: toSummaries(page.items) };
  });

  api.get('/api/v1/genres', (request): GenreCount[] => store.games.genres(viewer(request)));

  api.get('/api/v1/discover', (request): Discover => {
    const principal = auth.identify(request);
    const newsSince =
      principal.kind === 'console' ? store.devices.newsSince(principal.deviceId) : null;
    const { featured, rows } = buildDiscover(store, new Date(), viewer(request), newsSince);
    // Un juego suele salir en varias filas.
    const games = new Map(
      [...featured, ...rows.flatMap(({ items }) => items)].map((game) => [game.id, game]),
    );
    const ready = new Map(toSummaries([...games.values()]).map((game) => [game.id, game]));
    const summaries = (items: Game[]) => items.flatMap(({ id }) => ready.get(id) ?? []);
    return {
      featured: summaries(featured),
      rows: rows.map((row) => ({ ...row, items: summaries(row.items) })),
    };
  });

  api.get('/api/v1/games/:id', (request): GameDetail => {
    const principal = auth.identify(request);
    const deviceId = principal.kind === 'console' ? principal.deviceId : null;
    const game = visibleGame(request);
    return toDetail(game, deviceId, store.addons.list(game.id), store.media.list(game.id));
  });

  api.get('/api/v1/games/:id/similar', (request): { items: GameSummary[] } => ({
    items: toSummaries(similarGames(store, visibleGame(request), MAX_SIMILAR, viewer(request))),
  }));

  // Los juegos que no son un paquete se copian fichero a fichero.
  api.get('/api/v1/games/:id/files', async (request): Promise<GameFiles> => {
    const game = visibleGame(request);
    const { from } = z
      .object({ from: z.coerce.number().int().min(0).default(0) })
      .parse(request.query);
    const files = await library.listFiles(game);
    return {
      name: posix.basename(game.path),
      total: files.length,
      files: files.slice(from, from + FILES_PER_PAGE),
    };
  });
  api.route({
    method: ['GET', 'HEAD'],
    url: '/api/v1/games/:id/files/*',
    // Una carpeta puede tener miles.
    logLevel: 'warn',
    handler: async (request, reply) => {
      const game = visibleGame(request);
      const { '*': path } = z.object({ '*': z.string() }).parse(request.params);
      // Solo se sirve lo que está en la lista: así la ruta no puede salir de la carpeta.
      const file = (await library.listFiles(game)).find((item) => item.path === path);
      if (!file) throw notFound(t`El fichero`);
      return game.format === 'folder'
        ? sendFolderFile(library, game, file, request, reply)
        : sendPackage(library, game, request, reply);
    },
  });

  // HEAD va declarado: el que genera Fastify pone `Content-Length: 0` si no hay cuerpo.
  api.route({
    method: ['GET', 'HEAD'],
    url: '/api/v1/games/:id/download',
    handler: (request, reply) => {
      const game = visibleGame(request);
      if (game.format !== 'pkg') {
        throw new ApiError(
          409,
          'NOT_A_PACKAGE',
          t`Este juego no es un paquete. Actualiza la tienda de la consola para instalarlo.`,
        );
      }
      return sendPackage(library, game, request, reply);
    },
  });
  api.route({
    method: ['GET', 'HEAD'],
    url: '/api/v1/addons/:id/download',
    handler: (request, reply) => {
      const addon = addonOf(request);
      if (!canDownload(viewer(request), addon)) throw notFound(t`El paquete`);
      return sendPackage(library, addon, request, reply);
    },
  });

  const consoleOf = (request: FastifyRequest): string => {
    const principal = auth.identify(request);
    if (principal.kind === 'console') return principal.deviceId;
    throw new ApiError(403, 'FORBIDDEN', t`Esta ruta es solo para la consola.`);
  };

  // Van con la cuenta y no con la consola: así son los mismos en todas.
  api.post('/api/v1/favorites', (request): { ids: string[] } => {
    const { user } = auth.identify(request);
    if (!user) throw notFound(t`La cuenta`);
    const ids = z.array(z.string().max(100)).max(MAX_FAVORITES).default([]);
    store.users.changeFavorites(user.id, z.object({ add: ids, remove: ids }).parse(request.body));
    return { ids: store.users.favorites(user.id, MAX_FAVORITES) };
  });

  api.post('/api/v1/console/report', (request, reply) => {
    const deviceId = consoleOf(request);
    store.devices.setReport(deviceId, consoleReport.parse(request.body).checks);
    consoles.touch(deviceId);
    return reply.code(204).send();
  });

  // Se repite cada pocos segundos: sin esto llenaría el registro.
  api.post(
    '/api/v1/console/sync',
    { logLevel: 'warn' },
    (request): { installs: InstallRequest[] } => {
      const deviceId = consoleOf(request);
      const { jobs: reported, received, info } = consoleSync.parse(request.body);
      const installs = consoles.sync(deviceId, reported, received);
      if (info) {
        store.devices.setInfo(deviceId, info);
        consoles.touch(deviceId);
      }
      return { installs };
    },
  );

  api.get('/api/v1/store/update', async (request): Promise<{ update: StoreUpdate | null }> => {
    const { current, refresh } = z
      .object({ current: text(20).default(''), refresh: z.stringbool().default(false) })
      .parse(request.query);
    if (!updates) return { update: null };
    const { release: latest, failure } = await updates.check(refresh);
    // Si ya se conoce una más nueva, da igual que GitHub falle ahora.
    if (failure && (!latest || compareVersions(current, latest.version) >= 0)) throw failure;
    if (!latest) return { update: null };
    // Se adelanta la descarga de GitHub para que la consola no tenga que esperarla.
    if (latest.version !== current) {
      updates.prepare(latest).catch((error: unknown) => {
        request.log.warn({ err: error }, 'No se pudo preparar la actualización de la tienda');
      });
    }
    const { version, notes, sizeBytes, sha256 } = latest;
    const downloadPath = `/api/v1/store/package/${version}`;
    return {
      update: {
        ...{ version, sizeBytes, sha256, downloadPath },
        notes: notesIn(notes, currentLanguage()),
      },
    };
  });

  api.route({
    method: ['GET', 'HEAD'],
    url: '/api/v1/store/package/:version',
    handler: async (request, reply) => {
      const { version } = z.object({ version: z.string() }).parse(request.params);
      if (!updates) throw notFound(t`La actualización`);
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
}
