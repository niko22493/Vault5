import { dirname, join } from 'node:path';
import { API_VERSION, type HealthInfo } from '@vault5/contracts';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Authenticator, ensureAdmin, LoginRequests } from './auth.ts';
import { Backups } from './backups.ts';
import type { Config } from './config.ts';
import { ConsoleHub } from './consoles.ts';
import { hashPassword, SecretBox } from './crypto.ts';
import { describeError } from './errors.ts';
import { type GameInfoProvider, PlayStationInfoProvider } from './game-info.ts';
import { InfoFinder } from './info-finder.ts';
import { inLanguage, LANGUAGES, requestLanguage, setDefaultLanguage, t } from './i18n.ts';
import { JobQueue } from './jobs.ts';
import { defaultProviderFactory, Library, type ProviderFactory } from './library.ts';
import { Notifier } from './notifier.ts';
import { sendPanelFile } from './panel.ts';
import { accessRoutes } from './routes/access.ts';
import { adminRoutes } from './routes/admin/index.ts';
import { consoleRoutes } from './routes/console.ts';
import { createContext } from './routes/context.ts';
import { signedRoutes } from './routes/signed.ts';
import { ScanSchedule } from './scan-schedule.ts';
import { StoreMedia } from './store-media.ts';
import { StoreUpdates } from './store-update.ts';
import { Store } from './store.ts';
import { VERSION } from './version.ts';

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
  const info = new InfoFinder(store, jobs, {
    provider:
      config.gameInfo === 'off'
        ? null
        : (infoProvider ?? new PlayStationInfoProvider(fetch, config.gameInfoLanguage)),
    automatic: config.gameInfo === 'auto',
    media: { files: storeMedia, keep: savesMedia },
    ...(infoProvider ? { pauseMs: 0 } : {}),
  });
  const library = new Library(
    store,
    jobs,
    createProvider ?? defaultProviderFactory(config.libraryDir),
    info,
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
    const known = store.devices.list().find(({ id }) => id === deviceId);
    const device = known?.name ?? '';
    const failure = job.state === 'failed' ? job.message : null;
    store.activity.add({
      ...{ deviceId, device, username: known?.username ?? null },
      ...{ gameId: job.gameId, title: job.title, failure },
    });
    if (failure !== null) return notifier.failed(job.title, device, failure);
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

  const context = createContext({
    config,
    box,
    store,
    library,
    info,
    jobs,
    auth,
    loginRequests,
    consoles,
    storeMedia,
    savesMedia,
    schedule,
    backups,
    notifier,
    updates,
    hash,
    savedLanguage,
    applyLanguage,
  });

  server.get('/api/v1/health', (): HealthInfo => ({
    status: 'ok',
    name: config.serverName,
    version: VERSION,
    apiVersion: API_VERSION,
  }));
  accessRoutes(server, context);
  signedRoutes(server, context);
  server.get('/', (_request, reply) => reply.redirect('/admin/'));
  server.get('/admin', (_request, reply) => reply.redirect('/admin/'));
  server.get('/admin/*', (request, reply) => {
    const { '*': name } = z.object({ '*': z.string() }).parse(request.params);
    return sendPanelFile(name || 'index.html', request, reply);
  });
  server.register(async (api) => consoleRoutes(api, context));
  server.register(async (admin) => adminRoutes(admin, context), { prefix: '/api/v1/admin' });

  return { server, store, jobs, schedule, backups, notifier, updates };
}
