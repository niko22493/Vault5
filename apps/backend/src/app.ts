import { dirname, join, posix } from 'node:path';
import type { Readable } from 'node:stream';
import {
  ADDON_KINDS,
  API_VERSION,
  CHECK_STATES,
  CONSOLE_JOB_STATES,
  GAME_FORMATS,
  GAME_SORTS,
  PLATFORMS,
  type Addon,
  type ConsoleAccess,
  type Discover,
  type GameDetail,
  type GameFiles,
  type GameSummary,
  type GenreCount,
  type HealthInfo,
  type InstallRequest,
  type LoginRequest,
  type LoginRequestState,
  type Page,
  type StoreUpdate,
  compareVersions,
} from '@vault5/contracts';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Authenticator, LoginRequests, ensureAdmin } from './auth.ts';
import { Backups, MAX_UPLOAD_BYTES } from './backups.ts';
import { password, username, type Config } from './config.ts';
import { ConsoleHub, type ConsoleStatus } from './consoles.ts';
import { SecretBox, hashPassword } from './crypto.ts';
import { sendContent, sendFolderFile, sendLivePackage, sendPackage } from './download.ts';
import { buildDiscover } from './discover.ts';
import { ApiError, describeError, notFound } from './errors.ts';
import { PlayStationInfoProvider, type GameInfoProvider } from './game-info.ts';
import { JobQueue, type Job } from './jobs.ts';
import { Library, defaultProviderFactory, type ProviderFactory } from './library.ts';
import { sendPanelFile } from './panel.ts';
import { MAX_IMAGE_BYTES, consoleImageMime } from './pkg-metadata.ts';
import { SOURCE_KINDS, providerFor } from './providers/registry.ts';
import {
  Store,
  newestVersion,
  viewerOf,
  type Collection,
  type Game,
  type ImageData,
  type MediaRef,
  type PackageFile,
  type Source,
  type StoredAddon,
  type StoredImage,
  type User,
  type Viewer,
} from './store.ts';
import { ScanSchedule } from './scan-schedule.ts';
import { similarGames } from './similar.ts';
import { StoreMedia, redirectToStore } from './store-media.ts';
import { StoreUpdates, notesIn } from './store-update.ts';
import { VERSION } from './version.ts';
import {
  LANGUAGES,
  currentLanguage,
  inLanguage,
  requestLanguage,
  setDefaultLanguage,
  t,
  type Language,
} from './i18n.ts';
import { NOTICE_EVENTS, NOTICE_FORMATS, Notifier } from './notifier.ts';
import { buildStats } from './stats.ts';

const IMAGE_LINK_MS = 24 * 60 * 60 * 1000;
/** Una instalación grande puede durar horas, y la cola de la consola guarda la dirección. */
const LIVE_LINK_MS = 7 * 24 * 60 * 60 * 1000;
const SCAN_MINUTES = [0, 15, 60, 360, 1440];
const BACKUP_DAYS = [0, 1, 7, 30];
/** Lo que cabe en una respuesta que la consola acepte. */
const FILES_PER_PAGE = 5000;
const MAX_SCREENSHOTS = 12;
const MAX_SIMILAR = 12;
/** Los que caben en la dirección con la que la consola los pide. */
const MAX_FAVORITES = 100;
const text = (max: number) => z.string().trim().max(max);
const optionalText = (max: number) =>
  text(max)
    .nullable()
    .transform((value) => value || null);

const sha256 = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^([0-9a-f]{64})?$/, {
    error: () => t`El SHA-256 tiene 64 caracteres hexadecimales.`,
  })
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
  minAge: z.number().int().min(0).max(18).nullable(),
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

/** Separados por comas. */
const idList = z
  .string()
  .max(5000)
  .transform((value) => value.split(',').filter(Boolean))
  .optional();

const catalogQuery = z.object({
  q: text(100).default(''),
  platform: z.enum(PLATFORMS).optional(),
  genre: text(40).optional(),
  /** Así pide la consola sus favoritos. */
  ids: idList,
  /** Y así, lo que tiene instalado. */
  titleIds: idList,
  sort: z.enum(GAME_SORTS).default('title'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});

const toGameQuery = (input: unknown, missing: boolean, viewer: Viewer) => {
  const { q, platform, genre, ids, titleIds, ...query } = catalogQuery.parse(input);
  return {
    ...query,
    search: q,
    platform: platform ?? null,
    genre: genre || null,
    ids: ids ?? null,
    titleIds: titleIds ?? null,
    missing,
    viewer,
  };
};

const credentials = z.object({ username: text(40), password: z.string().max(200) });
const deviceName = text(60).min(1);
const role = z.enum(['admin', 'user']);

const idArray = z.array(z.string().max(100)).max(20_000);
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
const permissions = z
  .object({ maxAge: z.number().int().min(3).max(18).nullable(), hiddenGames: idArray })
  .partial();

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

/** Un hash de referencia distinto invalida la verificación anterior. */
const withRehash = <T extends { sha256?: string | null | undefined }>(
  file: { sha256: string | null },
  changes: T,
) =>
  changes.sha256 === undefined || changes.sha256 === file.sha256
    ? changes
    : { ...changes, integrity: 'unverified' as const };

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

const sourceInput = z.object({
  name: text(80).min(1),
  kind: z.enum(SOURCE_KINDS),
  config: z.record(z.string(), z.unknown()),
});

export interface App {
  server: FastifyInstance;
  store: Store;
  jobs: JobQueue;
  schedule: ScanSchedule;
  /** null si están desactivadas. */
  updates: StoreUpdates | null;
  backups: Backups;
  notifier: Notifier;
}

export interface AppOptions {
  config: Config;
  databaseFile: string;
  /** Las pruebas lo sustituyen para simular orígenes. */
  createProvider?: ProviderFactory;
  infoProvider?: GameInfoProvider;
  /** Con qué se consulta GitHub. */
  updatesFetch?: typeof fetch;
  /** Con qué se descargan las imágenes y los tráilers de PlayStation Store. */
  mediaFetch?: typeof fetch;
  /** Las pruebas lo bajan para no esperar por cada contraseña. */
  passwordCost?: number;
  /** Y estas, para no esperar entre un intento y otro. */
  noticeRetries?: number[];
}

export function createApp(options: AppOptions): App {
  const { config, databaseFile, createProvider, infoProvider, updatesFetch } = options;
  const box = new SecretBox(config.secretKey);
  const store = new Store(databaseFile, box);
  /** null hasta que alguien lo elige o entra en el panel. */
  const savedLanguage = () =>
    LANGUAGES.find((item) => item === store.settings.get('language')) ?? null;
  const applyLanguage = () => setDefaultLanguage(savedLanguage() ?? 'es');
  applyLanguage();
  const notifier = new Notifier(store, box, options.noticeRetries);
  const jobs = new JobQueue();
  const storeMedia = new StoreMedia(dirname(databaseFile), options.mediaFetch);
  const savesMedia = () => store.settings.get('save-media') === 'yes';
  const media = { files: storeMedia, keep: savesMedia };
  const library = new Library(
    store,
    jobs,
    createProvider ?? defaultProviderFactory(config.libraryDir),
    {
      provider:
        config.gameInfo === 'off'
          ? null
          : (infoProvider ?? new PlayStationInfoProvider(fetch, config.gameInfoLanguage)),
      automatic: config.gameInfo === 'auto',
      media,
      ...(infoProvider ? { pauseMs: 0 } : {}),
    },
    (titles) => notifier.newGames(titles),
  );
  const hash = (value: string) => hashPassword(value, options.passwordCost);
  try {
    ensureAdmin(store, box, config, hash);
  } catch (error) {
    store.close();
    throw error;
  }
  void storeMedia.clean(store.media.trailers().map(({ id }) => id));
  const schedule = new ScanSchedule(store, library, (error) =>
    server.log.error({ err: error }, 'No se pudo lanzar el escaneo programado'),
  );
  const auth = new Authenticator(store);
  const loginRequests = new LoginRequests();
  const consoles = new ConsoleHub();
  consoles.events.on('finished', (deviceId, job) => {
    const device = store.devices.list().find(({ id }) => id === deviceId)?.name ?? '';
    if (job.state === 'failed') return notifier.failed(job.title, device, job.message);
    // El de la consola es «perfil:fichero»: las actualizaciones y los DLC no cuentan como el juego.
    if (job.id.endsWith(`:${job.gameId}`)) store.games.countInstall(job.gameId);
    notifier.installed(job.title, device);
  });
  const backups = new Backups(store, join(dirname(databaseFile), 'backups'), () => {
    // La contraseña de la configuración sigue mandando si cambió después de hacer la copia.
    ensureAdmin(store, box, config, hash);
    library.invalidate();
    applyLanguage();
    const known = new Set(store.devices.list().map(({ id }) => id));
    for (const id of consoles.ids) if (!known.has(id)) consoles.forget(id);
  });
  const updates = config.storeUpdates ? new StoreUpdates(config.dataDir, updatesFetch) : null;

  const server = Fastify({
    trustProxy: config.trustProxy,
    // Las conexiones SSE del panel no terminan solas; sin esto, el apagado se quedaría esperando.
    forceCloseConnections: true,
    logger: {
      level: config.logLevel,
      redact: ['req.headers.authorization'],
      serializers: {
        // Sin la query ni la firma: con ellas se podría descargar.
        req: (request) => ({
          method: request.method,
          path: request.url.split('?')[0]?.replace(/^(\/api\/v1\/live)\/\d+\/[^/]+\/[^/]+/, '$1'),
          range: request.headers?.range,
          ip: request.ip,
        }),
      },
    },
  });
  server.addContentTypeParser(/^image\//, { parseAs: 'buffer' }, (_request, body, done) =>
    done(null, body),
  );
  server.addHook('onClose', async () => {
    consoles.close();
    schedule.close();
    await Promise.all([jobs.close(), updates?.close(), backups.close(), notifier.close()]);
    await storeMedia.close();
    store.close();
  });

  // Primero, para que cualquier respuesta salga en el idioma de quien pregunta. Al leer el cuerpo se
  // pierde, así que se repite después.
  for (const hook of ['onRequest', 'preValidation'] as const) {
    server.addHook(hook, (request: FastifyRequest, _reply: FastifyReply, done: () => void) =>
      inLanguage(requestLanguage(request.headers['accept-language']), done),
    );
  }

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
      .send({ error: { code: 'INTERNAL', message: t`Error interno del servidor.` } });
  });
  server.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: t`La ruta no existe.` } }),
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
          'access-control-allow-headers':
            'Authorization, Content-Type, Range, If-Range, Accept-Language',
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

  const livePayload = (id: string, deviceId: string, expires: number) =>
    `live|${deviceId}|${id}|${expires}`;

  /**
   * El instalador añade sus propios parámetros a la dirección, así que la firma va en la ruta. Es de una
   * consola: deja de servir al quitarla. Sin consola (null) no hay dirección.
   */
  function livePath(
    file: PackageFile & { sizeBytes: number | null },
    deviceId: string | null,
  ): string | null {
    if (deviceId === null || file.sizeBytes === null || file.format !== 'pkg') return null;
    const expires = (Math.floor(Date.now() / LIVE_LINK_MS) + 2) * LIVE_LINK_MS;
    const signature = box.sign(livePayload(file.id, deviceId, expires));
    return `/api/v1/live/${expires}/${deviceId}/${signature}/${file.id}.pkg`;
  }

  const toSummary = (game: Game, addons: readonly StoredAddon[]): GameSummary => ({
    id: game.id,
    title: game.title,
    titleId: game.titleId,
    contentId: game.contentId,
    version: game.version,
    newestVersion: newestVersion(game, addons),
    platform: game.platform,
    format: game.format,
    sizeBytes: game.sizeBytes,
    coverPath: coverPath(game),
    coverRatio: game.coverRatio,
    backdropPath: game.backdropId === null ? null : mediaPath(game, game.backdropId),
    description: game.description,
    genres: game.genres,
    year: game.year,
    score: game.score,
    integrity: game.integrity,
    addedAt: game.addedAt,
  });

  const idsOf = (games: readonly Game[]) => games.map(({ id }) => id);

  function toSummaries(games: readonly Game[]): GameSummary[] {
    const addons = store.addons.of(idsOf(games));
    return games.map((game) => toSummary(game, addons.get(game.id) ?? []));
  }

  /** `deviceId` es la consola que pregunta, o null si es el panel. */
  const toDetail = (
    game: Game,
    deviceId: string | null,
    addons: readonly StoredAddon[],
    media: readonly MediaRef[],
  ): GameDetail => ({
    ...toSummary(game, addons),
    developer: game.developer,
    screenshots: media
      .filter(({ kind }) => kind === 'screenshot')
      .map(({ id }) => mediaPath(game, id)),
    trailerPath: game.trailerId && signedPath(game, 'trailer', game.trailerId),
    minFirmware: game.minFirmware,
    notes: game.notes,
    fileName: posix.basename(game.path),
    sha256: game.sha256,
    downloadPath: `/api/v1/games/${game.id}/download`,
    livePath: livePath(game, deviceId),
    addons: addons.filter(({ missing }) => !missing).map((addon) => toAddon(addon, deviceId)),
  });

  const toAddon = (addon: StoredAddon, deviceId: string | null): Addon => ({
    id: addon.id,
    kind: addon.kind,
    title: addon.title,
    version: addon.version,
    sizeBytes: addon.sizeBytes,
    sha256: addon.sha256,
    integrity: addon.integrity,
    minFirmware: addon.minFirmware,
    downloadPath: `/api/v1/addons/${addon.id}/download`,
    livePath: livePath(addon, deviceId),
  });

  const toAdminAddon = (addon: StoredAddon) => ({
    ...toAddon(addon, null),
    gameId: addon.gameId,
    titleId: addon.titleId,
    path: addon.path,
    missing: addon.missing,
  });

  function toAdminGames(games: readonly Game[]) {
    const allAddons = store.addons.of(idsOf(games));
    const allMedia = store.media.of(idsOf(games));
    return games.map((game) => {
      const addons = allAddons.get(game.id) ?? [];
      const media = allMedia.get(game.id) ?? [];
      return {
        ...toDetail(game, null, addons, media),
        sourceId: game.sourceId,
        path: game.path,
        minAge: game.minAge,
        missing: game.missing,
        addons: addons.map(toAdminAddon),
        media: media.map(({ id, kind }) => ({ id, kind, path: mediaPath(game, id) })),
      };
    });
  }
  const toAdminGame = (game: Game) => toAdminGames([game])[0];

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

  const idOf = (request: { params: unknown }) =>
    z.object({ id: z.string() }).parse(request.params).id;

  function gameOf(request: { params: unknown }): Game {
    const game = store.games.get(idOf(request));
    if (!game) throw notFound(t`El juego`);
    return game;
  }

  function addonOf(request: { params: unknown }): StoredAddon {
    const addon = store.addons.get(idOf(request));
    if (!addon) throw notFound(t`El paquete`);
    return addon;
  }

  const viewer = (request: FastifyRequest): Viewer => viewerOf(auth.identify(request).user);

  /** Como `gameOf`, para la consola: lo que una cuenta no puede ver, para ella no existe. */
  function visibleGame(request: FastifyRequest): Game {
    const game = gameOf(request);
    if (!store.games.canSee(viewer(request), game.id)) throw notFound(t`El juego`);
    return game;
  }

  const canDownload = (who: Viewer, file: Game | StoredAddon): boolean => {
    const gameId = 'gameId' in file ? file.gameId : file.id;
    return who === null || (gameId !== null && store.games.canSee(who, gameId));
  };

  function sourceOf(request: { params: unknown }): Source {
    const source = store.sources.get(idOf(request));
    if (!source) throw notFound(t`El origen`);
    return source;
  }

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

  // --- Rutas abiertas ---

  server.get('/api/v1/health', (): HealthInfo => ({
    status: 'ok',
    name: config.serverName,
    version: VERSION,
    apiVersion: API_VERSION,
  }));

  const grantAccess = (user: User, name: string): ConsoleAccess => ({
    token: store.devices.create(name, user.id),
    username: user.username,
  });

  // Sesión del panel. La consola no la usa: su acceso no caduca y no da permisos de administrador.
  server.post('/api/v1/login', async (request) => {
    const input = credentials.parse(request.body);
    const user = await auth.login(request.ip, input.username, input.password);
    return { token: auth.startSession(user), username: user.username, role: user.role };
  });
  server.get('/api/v1/session', (request) => {
    const { user } = auth.requireSession(request);
    return { username: user.username, role: user.role };
  });
  server.delete('/api/v1/session', (request, reply) => {
    store.users.deleteSession(auth.requireSession(request).token);
    return reply.code(204).send();
  });

  server.post('/api/v1/console/login', async (request): Promise<ConsoleAccess> => {
    const input = credentials.extend({ deviceName }).parse(request.body);
    const user = await auth.login(request.ip, input.username, input.password);
    return grantAccess(user, input.deviceName);
  });
  server.post('/api/v1/console/login-requests', (request, reply) => {
    const input = z.object({ deviceName }).parse(request.body);
    const created: LoginRequest = loginRequests.create(request.ip, input.deviceName);
    return reply.code(201).send(created);
  });
  // El secreto va en el cuerpo para que no acabe en ningún registro de direcciones.
  server.post('/api/v1/console/login-requests/claim', (request): LoginRequestState => {
    const { id } = z.object({ id: z.string().max(100) }).parse(request.body);
    // Entre la aprobación y la entrega se pudo borrar la cuenta.
    return loginRequests.claim(id, (user, name) => {
      if (!store.users.get(user.id))
        throw new ApiError(401, 'UNAUTHORIZED', t`La cuenta ya no existe.`);
      return grantAccess(user, name);
    });
  });

  // La página que abre el QR. Cualquier cuenta puede conectar sus propias consolas.
  const pendingLogin = (request: FastifyRequest) => {
    const { user } = auth.requireSession(request);
    const attempts = `codigo:${user.id}`;
    auth.limiter.assertAllowed(attempts);
    const { code } = z.object({ code: z.string().max(20) }).parse(request.params);
    const pending = loginRequests.find(code);
    if (!pending) {
      auth.limiter.fail(attempts);
      throw new ApiError(404, 'INVALID_CODE', t`El código no es válido o ha caducado.`);
    }
    return { user, pending };
  };
  server.get('/api/v1/login-requests/:code', (request) => ({
    deviceName: pendingLogin(request).pending.deviceName,
  }));
  server.post('/api/v1/login-requests/:code', (request, reply) => {
    const { user, pending } = pendingLogin(request);
    const { approve } = z.object({ approve: z.boolean() }).parse(request.body);
    pending.answer = approve ? user : false;
    return reply.code(204).send();
  });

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

  server.get('/', (_request, reply) => reply.redirect('/admin/'));
  server.get('/admin', (_request, reply) => reply.redirect('/admin/'));
  server.get('/admin/*', (request, reply) => {
    const { '*': name } = z.object({ '*': z.string() }).parse(request.params);
    return sendPanelFile(name || 'index.html', request, reply);
  });

  // --- Rutas de la consola ---

  server.register(async (api) => {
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
  });

  // --- Administración ---

  server.register(
    async (admin) => {
      admin.addHook('onRequest', async (request) => void auth.requireAdmin(request));

      admin.get('/sources', () => store.sources.list().map(toAdminSource));

      admin.post('/sources', (request, reply) => {
        const input = sourceInput.parse(request.body);
        const parsed = providerFor(input.kind).schema.parse(input.config);
        const source = store.sources.create(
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

      admin.get('/games', (request) => {
        const page = store.games.list(toGameQuery(request.query, true, null));
        return { ...page, items: toAdminGames(page.items) };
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
        const input = z
          .object({ gameId: z.string(), kind: z.enum(ADDON_KINDS) })
          .parse(request.body);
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

      admin.post('/games/:id/verify', (request, reply) =>
        reply.code(202).send(library.verify(gameOf(request))),
      );
      admin.post('/addons/:id/verify', (request, reply) =>
        reply.code(202).send(library.verify(addonOf(request))),
      );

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

      admin.post('/games/:id/info', (request, reply) => {
        const { query } = z.object({ query: text(200).optional() }).parse(request.body ?? {});
        return reply.code(202).send(library.findInfo(gameOf(request), query || null));
      });

      admin.get('/info', () => ({
        mode: config.gameInfo,
        pending: store.games.withoutInfo(false).length,
        missing: store.games.withoutInfo(true).length,
      }));
      admin.post('/info', (request, reply) => {
        const { retry } = z.object({ retry: z.boolean().default(false) }).parse(request.body ?? {});
        return reply.code(202).send(library.findMissingInfo(retry));
      });

      // Lo que el último escaneo no encontró. Las consolas dejan de verlo, pero la ficha se conserva
      // hasta que se quite: el disco puede estar desconectado solo un rato.
      admin.get('/missing', () => store.files.missingTitles());
      admin.delete('/missing', (_request, reply) => {
        store.transaction(() => store.files.deleteMissing());
        library.invalidate();
        return reply.code(204).send();
      });

      admin.get('/stats', () => buildStats(store));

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
          if (input.saveMedia) library.keepMedia(media);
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

      admin.get('/genres', () => store.games.genres(null));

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

      // --- Copias de seguridad ---

      const nameOf = (request: FastifyRequest) =>
        z.object({ name: z.string().max(100) }).parse(request.params).name;
      // Se escribe en el disco según llega: no cabe en memoria.
      admin.addContentTypeParser('application/octet-stream', (_request, payload, done) =>
        done(null, payload),
      );
      admin.get('/backups', () => backups.list());
      admin.post('/backups', async (_request, reply) =>
        reply.code(201).send(await backups.create('manual')),
      );
      admin.post('/backups/upload', { bodyLimit: MAX_UPLOAD_BYTES }, async (request, reply) => {
        const { body } = request;
        if (!body || typeof (body as Readable).pipe !== 'function') {
          throw new ApiError(400, 'INVALID_BACKUP', t`Falta el fichero de la copia.`);
        }
        return reply.code(201).send(await backups.upload(body as Readable));
      });
      admin.get('/backups/:name', async (request, reply) => {
        const { backup, stream } = await backups.open(nameOf(request));
        return reply
          .type('application/octet-stream')
          .headers({
            'content-length': backup.sizeBytes,
            'content-disposition': `attachment; filename="${backup.name}"`,
            'cache-control': 'no-store',
          })
          .send(stream);
      });
      admin.delete('/backups/:name', async (request, reply) => {
        await backups.remove(nameOf(request));
        return reply.code(204).send();
      });
      admin.post('/backups/:name/restore', async (request, reply) => {
        await backups.restore(nameOf(request), () => jobs.busy);
        return reply.code(204).send();
      });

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
        const addons = store.addons
          .list(game.id)
          .filter((addon) => input.addonIds.includes(addon.id));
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

      const toAdminUser = (user: User) => ({
        ...user,
        hiddenGames: store.users.hiddenGames(user.id),
      });
      const setPermissions = (id: string, input: z.infer<typeof permissions>) => {
        if (input.maxAge !== undefined) store.users.update(id, { maxAge: input.maxAge });
        if (input.hiddenGames) store.users.setHiddenGames(id, input.hiddenGames);
        return toAdminUser(store.users.get(id) as User);
      };
      admin.get('/users', () => store.users.list().map(toAdminUser));
      admin.post('/users', (request, reply) => {
        const input = permissions.extend({ username, password, role }).strict().parse(request.body);
        if (store.users.find(input.username)) {
          throw new ApiError(409, 'USER_EXISTS', t`Ya hay una cuenta con ese nombre.`);
        }
        const user = store.users.create(input.username, hash(input.password), input.role);
        return reply.code(201).send(setPermissions(user.id, input));
      });
      const userOf = (request: { params: unknown }): User => {
        const user = store.users.get(idOf(request));
        if (!user) throw notFound(t`La cuenta`);
        return user;
      };
      const keepOneAdmin = (user: User) => {
        if (user.role === 'admin' && store.users.countAdmins() < 2) {
          throw new ApiError(409, 'LAST_ADMIN', t`Tiene que quedar al menos un administrador.`);
        }
      };
      admin.patch('/users/:id', (request) => {
        const user = userOf(request);
        const input = permissions
          .extend({ password: password.optional(), role: role.optional() })
          .strict()
          .parse(request.body);
        if (input.role === 'user') keepOneAdmin(user);
        store.users.update(user.id, {
          ...(input.role ? { role: input.role } : {}),
          ...(input.password ? { passwordHash: hash(input.password) } : {}),
        });
        return setPermissions(user.id, input);
      });
      admin.delete('/users/:id', (request, reply) => {
        const user = userOf(request);
        keepOneAdmin(user);
        const before = store.devices.list();
        store.users.delete(user.id);
        const left = new Set(store.devices.list().map((device) => device.id));
        for (const device of before) if (!left.has(device.id)) consoles.forget(device.id);
        return reply.code(204).send();
      });

      admin.get('/jobs', () => jobs.list());
      admin.delete('/jobs/:id', (request, reply) => {
        if (!jobs.cancel(idOf(request))) throw notFound(t`El trabajo`);
        return reply.code(204).send();
      });

      admin.get('/events', (request, reply) => {
        reply.hijack();
        const { raw } = reply;
        raw.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-store',
          'x-accel-buffering': 'no',
        });
        // La conexión dura horas: entre tanto se pudo cerrar la sesión o dejar de ser administrador.
        const send = (text: string) => {
          if (raw.writableEnded) return;
          try {
            auth.requireAdmin(request);
          } catch {
            return raw.end();
          }
          raw.write(text);
        };
        const write = (event: string, data: unknown) =>
          send(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        const sendJob = (job: Job) => write('job', job);
        const sendConsole = (status: ConsoleStatus) => write('console', status);
        raw.write(': conectado\n\n');
        const heartbeat = setInterval(() => send(': sigo aquí\n\n'), 25_000);
        jobs.events.on('job', sendJob);
        consoles.events.on('console', sendConsole);
        raw.once('close', () => {
          clearInterval(heartbeat);
          jobs.events.off('job', sendJob);
          consoles.events.off('console', sendConsole);
        });
      });
    },
    { prefix: '/api/v1/admin' },
  );

  return { server, store, jobs, schedule, backups, notifier, updates };
}
