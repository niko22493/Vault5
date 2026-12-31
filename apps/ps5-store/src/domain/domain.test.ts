import type { Addon, ConsoleJob, GameDetail, InstallRequest } from '@vault5/contracts';
import { NO_FILTERS } from './catalog.ts';
import type { HttpResponse } from '@ps5-react/core';
import { describe, expect, it, vi } from 'vitest';
import { MockInstaller } from '../installer/mock.ts';
import { MONITOR_STATUS, followCopy, installLive } from '../installer/copy-monitor.ts';
import { ApiClient, checkServer, claimLogin, loginConsole } from './api-client.ts';
import { findServers } from './discovery.ts';
import type { DownloadProgress, DownloadRequest } from './downloader.ts';
import { AppError } from './errors.ts';
import { formatBytes, formatDate, formatPercent, formatRemaining } from './format.ts';
import type { TextFiles } from './json-file.ts';
import { ProfileStore } from './profiles.ts';
import { ServerLink } from './server-link.ts';
import { InstallQueue, PACKAGES_DIR, RETRY_DELAYS_MS, type QueueDependencies } from './queue.ts';

function memoryFiles(initial: Record<string, string> = {}) {
  const content = new Map(Object.entries(initial));
  const files: TextFiles = {
    dataDir: '/d',
    exists: (path) => content.has(path),
    readFile: (path) => content.get(path) ?? '',
    writeFile: (path, text) => void content.set(path, text),
    mkdir: () => undefined,
    remove: (path) => void content.delete(path),
    chmod: () => undefined,
  };
  return { files, content };
}

const respond = (status: number, body: unknown) => async (): Promise<HttpResponse> => ({
  status,
  ok: status < 300,
  url: '',
  headers: {},
  text: async () => JSON.stringify(body),
  json: async () => {
    if (body === undefined) throw new SyntaxError('no es JSON');
    return body;
  },
});

describe('conexión con el servidor', () => {
  const health = { status: 'ok', name: 'NAS', version: '1.0.0', apiVersion: 1 };
  const base = 'http://nas.local:8787';

  it('reconoce un servidor compatible', async () => {
    expect(await checkServer(respond(200, health), base)).toEqual(health);
  });

  it.each([
    ['apagado', () => Promise.reject(new Error('refused')), 'NETWORK'],
    ['otra web', respond(200, undefined), 'BAD_RESPONSE'],
    ['otra API', respond(200, { hola: 1 }), 'BAD_RESPONSE'],
    ['con errores', respond(502, {}), 'SERVER'],
    ['más nuevo', respond(200, { ...health, apiVersion: 2 }), 'INCOMPATIBLE'],
  ])('explica el problema: servidor %s', async (_name, request, code) => {
    await expect(checkServer(request, base)).rejects.toMatchObject({ code });
  });

  it('entra con usuario y contraseña, y explica por qué no', async () => {
    const credentials = { username: 'ana', password: 'secreta', deviceName: 'PS5' };
    const access = { token: 't', username: 'ana' };
    expect(await loginConsole(respond(200, access), base, credentials)).toEqual(access);
    for (const [status, code] of [
      [401, 'INVALID_LOGIN'],
      [429, 'INVALID_LOGIN'],
      [404, 'INCOMPATIBLE'],
      [500, 'SERVER'],
    ] as const) {
      const failed = loginConsole(respond(status, {}), base, credentials);
      await expect(failed).rejects.toMatchObject({ code });
    }
    const approved = { status: 'approved', ...access };
    expect(await claimLogin(respond(200, approved), base, 'x')).toEqual(approved);
  });

  it('encuentra servidores por quién responde, no por lo que dice', async () => {
    const text = JSON.stringify({ vault5: 1, name: 'NAS', version: '0.5.0', port: 8787 });
    const reply = { address: '192.168.1.9', port: 8787, text };
    const other = { ...reply, address: '192.168.1.10', text: '{"otra":"cosa"}' };
    const outside = { ...reply, address: '8.8.8.8' };
    expect(await findServers(async () => [reply, reply, other, outside])).toEqual([
      { name: 'NAS', baseUrl: 'http://192.168.1.9:8787' },
    ]);
  });

  it('codifica la búsqueda y envía el token en la cabecera', async () => {
    const page = { items: [], page: 1, pageSize: 30, total: 0, totalPages: 1 };
    const request = vi.fn(respond(200, page));
    await new ApiClient(request, base, 'secreto').games({
      ...NO_FILTERS,
      search: 'ñu & más',
      genre: 'Acción y aventura',
      ids: ['a', 'b'],
      page: 1,
    });
    const [url, options] = request.mock.calls[0] as unknown as [string, { headers: object }];
    expect(url).toContain('q=%C3%B1u%20%26%20m%C3%A1s');
    expect(url).toContain('genre=Acci%C3%B3n%20y%20aventura&ids=a,b');
    expect(url).not.toContain('secreto');
    expect(options.headers).toEqual({ Authorization: 'Bearer secreto' });
  });
});

describe('ProfileStore', () => {
  it('guarda varios servidores y separa los tokens', () => {
    const { files, content } = memoryFiles();
    const store = new ProfileStore(files);
    const home = store.save('Casa', 'http://192.168.1.2:8787', 'token-casa');
    const remote = store.save('Fuera', 'https://vault.example.com', 'token-fuera');
    expect(store.active).toEqual(remote);
    expect(content.get('/d/vault5/servers.json')).not.toContain('token-');

    const reloaded = new ProfileStore(files);
    reloaded.activate(home.id);
    expect(reloaded.tokenOf(home.id)).toBe('token-casa');
    reloaded.remove(home.id);
    expect(reloaded.active).toEqual(remote);
    expect(content.get('/d/vault5/credentials.json')).not.toContain('token-casa');
  });

  it('volver a emparejar la misma dirección no la duplica', () => {
    const store = new ProfileStore(memoryFiles().files);
    const first = store.save('Casa', 'http://nas:8787', 'viejo');
    store.save('Casa nueva', 'http://nas:8787', 'nuevo');
    expect(store.state.profiles).toHaveLength(1);
    expect(store.tokenOf(first.id)).toBe('nuevo');
  });

  it('arranca con ficheros dañados o manipulados', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = memoryFiles({ '/d/vault5/servers.json': '{"profiles": [' });
    expect(new ProfileStore(broken.files).state).toEqual({ activeId: null, profiles: [] });
    const unsafe = memoryFiles({
      '/d/vault5/servers.json': JSON.stringify({
        profiles: [{ id: 'a', name: 'x', baseUrl: 'http://publico.example.com' }],
      }),
    });
    expect(new ProfileStore(unsafe.files).state.profiles).toEqual([]);
    error.mockRestore();
  });
});

const game = (id: string, changes: Partial<GameDetail> = {}): GameDetail => ({
  id,
  title: `Juego ${id}`,
  titleId: null,
  contentId: null,
  version: null,
  newestVersion: null,
  platform: 'ps4',
  format: 'pkg',
  sizeBytes: 100,
  coverPath: null,
  coverRatio: null,
  backdropPath: null,
  description: '',
  genres: [],
  year: null,
  score: null,
  developer: null,
  screenshots: [],
  integrity: 'unverified',
  addedAt: '2026-01-01',
  notes: '',
  fileName: 'x.pkg',
  sha256: null,
  downloadPath: `/api/v1/games/${id}/download`,
  livePath: `/api/v1/live/1/f/${id}.pkg`,
  addons: [],
  ...changes,
});
const addon = (id: string, kind: Addon['kind'], version: string | null = null): Addon => ({
  id,
  kind,
  title: `Extra ${id}`,
  version,
  sizeBytes: 10,
  downloadPath: `/api/v1/addons/${id}/download`,
  livePath: `/api/v1/live/1/f/${id}.pkg`,
});

describe('InstallQueue', () => {
  function setup(outcomes: (AppError | 'ok' | 'hang')[] = [], overrides = {}) {
    const memory = memoryFiles();
    const installer = new MockInstaller(0);
    const started: DownloadRequest[] = [];
    const delays: number[] = [];
    const notices: string[] = [];
    const awake: boolean[] = [];
    const deps: QueueDependencies = {
      files: memory.files,
      installer,
      downloader: {
        start(request, onProgress: (progress: DownloadProgress) => void) {
          started.push(request);
          const outcome = outcomes.shift() ?? 'ok';
          onProgress({ phase: 'downloading', receivedBytes: 40, bytesPerSecond: 10 });
          if (outcome === 'hang') {
            let cancel = () => {};
            const done = new Promise<void>((_resolve, reject) => {
              cancel = () => reject(new AppError('NETWORK', 'cancelada'));
            });
            return { done, cancel: () => cancel() };
          }
          memory.content.set(request.destination, 'paquete');
          const done = outcome === 'ok' ? Promise.resolve() : Promise.reject(outcome);
          return { done, cancel: () => undefined };
        },
      },
      connection: () => ({ baseUrl: 'http://nas:8787', headers: { Authorization: 'Bearer t' } }),
      freeBytes: () => 1e12,
      delay: async (ms) => void delays.push(ms),
      live: () => false,
      keepAwake: (enabled) => void awake.push(enabled),
      notify: (title, message) => void notices.push(`${title}: ${message}`),
      ...overrides,
    };
    const queue = new InstallQueue(deps);
    const states = () => queue.snapshot.map((job) => job.state);
    return { queue, deps, installer, started, delays, notices, awake, states, ...memory };
  }
  const network = () => new AppError('NETWORK', 'sin red');

  it('procesa en orden y borra el paquete al terminar', async () => {
    const { queue, started, states, content } = setup();
    queue.add('p', game('a'));
    queue.add('p', game('b'));
    queue.add('p', game('a'));
    await vi.waitFor(() => expect(states()).toEqual(['completed', 'completed']));
    expect(started.map(({ url }) => url)).toEqual([
      'http://nas:8787/api/v1/games/a/download',
      'http://nas:8787/api/v1/games/b/download',
    ]);
    expect([...content.keys()].filter((path) => path.startsWith(PACKAGES_DIR))).toEqual([]);
  });

  it('conserva el paquete si la consola aún lo está copiando', async () => {
    const { queue, installer, states, content } = setup();
    installer.mode = 'playable';
    queue.add('p', game('a'));
    await vi.waitFor(() => expect(states()).toEqual(['completed']));
    expect(content.has(`${PACKAGES_DIR}/p-a.pkg`)).toBe(true);
  });

  it('reintenta los cortes de red con esperas crecientes', async () => {
    const { queue, delays, states } = setup([network(), network(), 'ok']);
    queue.add('p', game('a'));
    await vi.waitFor(() => expect(states()).toEqual(['completed']));
    expect(delays).toEqual(RETRY_DELAYS_MS.slice(0, 2));
  });

  it('se rinde tras agotar los reintentos y permite repetir a mano', async () => {
    const { queue, started, states } = setup([network(), network(), network(), network(), 'ok']);
    queue.add('p', game('a'));
    await vi.waitFor(() => expect(states()).toEqual(['failed']));
    expect(queue.snapshot[0]?.error?.code).toBe('NETWORK');
    expect(started).toHaveLength(4);
    queue.retry('p:a');
    await vi.waitFor(() => expect(states()).toEqual(['completed']));
    expect(new Set(started.map(({ destination }) => destination)).size).toBe(1);
  });

  it.each(['AUTH', 'CHECKSUM', 'NOT_FOUND'] as const)('no insiste con %s', async (code) => {
    const { queue, started, states } = setup([new AppError(code, 'x')]);
    queue.add('p', game('a'));
    await vi.waitFor(() => expect(states()).toEqual(['failed']));
    expect(started).toHaveLength(1);
  });

  it('cancela la descarga en curso, limpia y sigue con la siguiente', async () => {
    const { queue, states, content } = setup(['hang', 'ok']);
    queue.add('p', game('a'));
    queue.add('p', game('b'));
    await vi.waitFor(() => expect(states()).toEqual(['downloading', 'queued']));
    content.set(`${PACKAGES_DIR}/p-a.pkg.part`, 'a medias');
    queue.cancel('p:a');
    await vi.waitFor(() => expect(states()).toEqual(['cancelled', 'completed']));
    expect(content.has(`${PACKAGES_DIR}/p-a.pkg.part`)).toBe(false);
  });

  it('cancelar durante la espera de un reintento no bloquea la cola', async () => {
    const { queue, states } = setup([network(), 'ok'], { delay: () => new Promise(() => {}) });
    queue.add('p', game('a'));
    queue.add('p', game('b'));
    await vi.waitFor(() => expect(states()).toEqual(['waiting', 'queued']));
    queue.cancel('p:a');
    await vi.waitFor(() => expect(states()).toEqual(['cancelled', 'completed']));
  });

  it('comprueba instalador, espacio y servidor antes de descargar', async () => {
    const unavailable = setup();
    unavailable.installer.mode = 'unavailable';
    const full = setup([], { freeBytes: () => 1000 });
    const orphan = setup([], { connection: () => null });
    for (const [{ queue, started }, code] of [
      [unavailable, 'INSTALLER_UNAVAILABLE'],
      [full, 'NO_SPACE'],
      [orphan, 'NO_PROFILE'],
    ] as const) {
      queue.add('p', game('a'));
      await vi.waitFor(() => expect(queue.snapshot[0]?.error?.code).toBe(code));
      expect(started).toHaveLength(0);
    }
  });

  it('informa de un fallo de instalación', async () => {
    const { queue, installer, states } = setup();
    installer.mode = 'fail';
    queue.add('p', game('a'));
    await vi.waitFor(() => expect(states()).toEqual(['failed']));
    expect(queue.snapshot[0]?.error?.code).toBe('INSTALL_FAILED');
  });

  it('al volver a abrirse continúa sola, y no guarda credenciales', async () => {
    const { queue, deps, states, content } = setup(['hang']);
    queue.add('p', game('a'));
    await vi.waitFor(() => expect(states()).toEqual(['downloading']));
    expect(content.get('/d/vault5/queue.json')).not.toContain('Bearer');
    const reopened = new InstallQueue(deps);
    expect(reopened.snapshot[0]?.state).toBe('queued');
    reopened.start();
    await vi.waitFor(() => expect(reopened.snapshot[0]?.state).toBe('completed'));
  });

  it('al volver a abrirse no repite una instalación a medias ni quita una pausa', async () => {
    const { queue, deps, content } = setup(['hang']);
    queue.add('p', game('a'));
    const [job] = queue.snapshot;
    const reopen = (changes: object) => {
      const jobs = [{ ...job, state: 'installing', ...changes }];
      content.set('/d/vault5/queue.json', JSON.stringify({ jobs }));
      return new InstallQueue(deps).snapshot[0];
    };
    expect(reopen({})).toMatchObject({ state: 'failed', error: { code: 'INTERRUPTED' } });
    expect(reopen({ playable: true })?.state).toBe('completed');
    expect(reopen({ state: 'paused' })?.state).toBe('paused');
    // Esta la sigue haciendo la consola: solo hay que volver a mirarla.
    expect(reopen({ live: true, liveStarted: true })?.state).toBe('queued');
  });

  it('en pausa conserva lo descargado y deja paso a los demás', async () => {
    const { queue, states, content } = setup(['hang', 'ok', 'ok', 'ok']);
    const part = `${PACKAGES_DIR}/p-a.pkg.part`;
    queue.add('p', game('a', { addons: [addon('d', 'dlc')] }), { game: true, addonIds: ['d'] });
    queue.add('p', game('b'));
    await vi.waitFor(() => expect(states()).toEqual(['downloading', 'queued', 'queued']));
    content.set(part, 'a medias');
    queue.pause('p:a');
    // El DLC espera a su juego; el otro juego, no.
    await vi.waitFor(() => expect(states()).toEqual(['paused', 'queued', 'completed']));
    expect(queue.snapshot[0]?.receivedBytes).toBe(40);
    expect(content.has(part)).toBe(true);
    queue.resume('p:a');
    await vi.waitFor(() => expect(new Set(states())).toEqual(new Set(['completed'])));
  });

  it('cancelar algo en pausa borra lo descargado', async () => {
    const { queue, states, content } = setup(['hang']);
    queue.add('p', game('a'));
    await vi.waitFor(() => expect(states()).toEqual(['downloading']));
    content.set(`${PACKAGES_DIR}/p-a.pkg.part`, 'a medias');
    queue.pause('p:a');
    queue.cancel('p:a');
    await vi.waitFor(() =>
      expect([...content.keys()].filter((path) => path.startsWith(PACKAGES_DIR))).toEqual([]),
    );
    expect(states()).toEqual(['cancelled']);
  });

  it('evita el reposo mientras trabaja y avisa al acabar', async () => {
    const { queue, awake, notices, states } = setup([
      'ok',
      new AppError('CHECKSUM', 'No coincide'),
    ]);
    queue.add('p', game('a'));
    queue.add('p', game('b'));
    await vi.waitFor(() => expect(states()).toEqual(['completed', 'failed']));
    await vi.waitFor(() => expect(awake).toEqual([true, false]));
    expect(notices).toEqual(['Juego a: Instalado', 'Juego b: No coincide']);
  });

  describe('instalar mientras se descarga', () => {
    const live = { live: () => true };

    it('no descarga nada en la tienda', async () => {
      const { queue, installer, started, states } = setup([], live);
      const install = vi.spyOn(installer, 'installLive');
      queue.add('p', game('a', { contentId: 'ID' }));
      await vi.waitFor(() => expect(states()).toEqual(['completed']));
      expect(started).toEqual([]);
      expect(install.mock.calls[0]?.[0]).toEqual({
        url: 'http://nas:8787/api/v1/live/1/f/a.pkg',
        name: 'Juego a',
        contentId: 'ID',
        started: false,
      });
    });

    it('si la consola no lo admite, descarga primero', async () => {
      const { queue, installer, started, notices, states } = setup([], live);
      installer.mode = 'classic';
      queue.add('p', game('a'));
      await vi.waitFor(() => expect(states()).toEqual(['completed']));
      expect(started).toHaveLength(1);
      expect(notices[0]).toContain('Se descargará primero');
    });

    it('si falla a mitad, al reintentar descarga primero', async () => {
      const { queue, installer, started, states } = setup([], live);
      installer.mode = 'fail';
      queue.add('p', game('a'));
      await vi.waitFor(() => expect(states()).toEqual(['failed']));
      installer.mode = 'ok';
      queue.retry('p:a');
      await vi.waitFor(() => expect(states()).toEqual(['completed']));
      expect(started).toHaveLength(1);
    });

    it('si deja de saber cómo va, al reintentar vuelve a mirarla', async () => {
      const { queue, installer, started, states } = setup([], live);
      installer.mode = 'lost';
      queue.add('p', game('a'));
      await vi.waitFor(() => expect(states()).toEqual(['failed']));
      installer.mode = 'ok';
      const install = vi.spyOn(installer, 'installLive');
      queue.retry('p:a');
      await vi.waitFor(() => expect(states()).toEqual(['completed']));
      expect(install.mock.calls[0]?.[0].started).toBe(true);
      expect(started).toEqual([]);
    });

    it('al reabrirse sigue la que hace la consola, aunque ya no quede espacio', async () => {
      const { queue, deps, installer, started, content } = setup([], live);
      queue.add('p', game('a', { sizeBytes: 90e9 }));
      const jobs = [{ ...queue.snapshot[0], state: 'installing', live: true, liveStarted: true }];
      content.set('/d/vault5/queue.json', JSON.stringify({ jobs }));
      const install = vi.spyOn(installer, 'installLive');
      install.mockClear();
      const reopened = new InstallQueue({ ...deps, freeBytes: () => 0 });
      reopened.start();
      await vi.waitFor(() => expect(reopened.snapshot[0]?.state).toBe('completed'));
      expect(install.mock.lastCall?.[0].started).toBe(true);
      expect(started).toEqual([]);
    });

    it('un servidor anterior no lo ofrece', async () => {
      const { queue, started, states } = setup([], live);
      queue.add('p', game('a', { livePath: null }));
      await vi.waitFor(() => expect(states()).toEqual(['completed']));
      expect(started).toHaveLength(1);
    });
  });

  const complete = game('a', {
    addons: [addon('u2', 'update', '2.0'), addon('u1', 'update', '1.0'), addon('d', 'dlc')],
  });

  it('instala el juego antes que sus actualizaciones y sus DLC', async () => {
    const { queue, states } = setup();
    queue.add('p', complete, { game: true, addonIds: ['d', 'u2', 'u1'] });
    expect(queue.snapshot.map(({ label }) => label)).toEqual([
      null,
      'Actualización 1.0',
      'Actualización 2.0',
      'Extra d',
    ]);
    await vi.waitFor(() => expect(new Set(states())).toEqual(new Set(['completed'])));
    queue.add('p', complete, { game: false, addonIds: ['d'] });
    expect(queue.snapshot.at(-1)).toMatchObject({ id: 'p:d', gameId: 'a', needs: null });
  });

  it('sin el juego no instala lo que depende de él, y al reintentar va todo', async () => {
    const { queue, started, states } = setup([new AppError('CHECKSUM', 'x')]);
    queue.add('p', complete, { game: true, addonIds: ['u2', 'd'] });
    await vi.waitFor(() => expect(states()).toEqual(['failed', 'failed', 'failed']));
    expect(queue.snapshot[1]?.error?.code).toBe('DEPENDENCY');
    expect(started).toHaveLength(1);
    queue.retry('p:a');
    await vi.waitFor(() => expect(states()).toEqual(['completed', 'completed', 'completed']));
  });

  it('cancelar el juego cancela lo que lo esperaba', async () => {
    const { queue, states } = setup(['hang']);
    queue.add('p', complete, { game: true, addonIds: ['d'] });
    await vi.waitFor(() => expect(states()).toEqual(['downloading', 'queued']));
    queue.cancel('p:a');
    await vi.waitFor(() => expect(states()).toEqual(['cancelled', 'cancelled']));
  });

  it('entiende la cola guardada por una versión anterior', () => {
    const { queue, deps } = setup(['hang']);
    queue.add('p', game('a'));
    const jobs = queue.snapshot.map(({ kind, label, needs, playable, live, livePath, ...job }) => {
      void [kind, label, needs, playable, live, livePath];
      return { ...job, state: 'completed' };
    });
    deps.files.writeFile('/d/vault5/queue.json', JSON.stringify({ jobs }));
    expect(new InstallQueue(deps).snapshot[0]).toMatchObject({
      ...{ kind: 'game', needs: null },
      ...{ live: false, livePath: null },
    });
  });

  it('atiende lo que se pide desde el panel una sola vez y cuenta cómo va', async () => {
    const { queue, states } = setup();
    const request: InstallRequest = { id: 'r', gameId: 'a', game: true, addonIds: ['d'] };
    let waiting = [request];
    const reports: ConsoleJob[][] = [];
    const client = {
      game: async () => complete,
      sync: async (jobs: ConsoleJob[], received: string[]) => {
        reports.push(jobs);
        waiting = waiting.filter(({ id }) => !received.includes(id));
        return waiting;
      },
    } as unknown as ApiClient;
    const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 1));
    const link = new ServerLink(queue, tick);
    const notices: string[] = [];
    link.subscribe(() => link.notice && notices.push(link.notice.text));
    const stop = link.connect(client, 'p');
    await vi.waitFor(() => expect(reports.at(-1)?.map(({ state }) => state)).toHaveLength(2));
    await vi.waitFor(() => expect(states()).toEqual(['completed', 'completed']));
    await vi.waitFor(() => expect(reports.at(-1)?.[1]?.state).toBe('completed'));
    stop();
    expect(reports.at(-1)?.[1]?.title).toBe('Juego a: Extra d');
    expect(waiting).toEqual([]);
    expect(notices).toEqual(['Instalación pedida desde el panel: Juego a']);
  });

  it('deja de preguntar a un servidor que no sabe instalar desde el panel', async () => {
    const { queue } = setup();
    const sync = vi.fn(() => Promise.reject(new AppError('NOT_FOUND', 'x')));
    new ServerLink(queue, async () => undefined).connect({ sync } as unknown as ApiClient, 'p');
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('no acepta rutas de destino manipuladas ni identificadores peligrosos', async () => {
    const { queue, deps, states } = setup();
    queue.add('p', game('../../etc/x'));
    await vi.waitFor(() => expect(states()).toEqual(['completed']));
    expect(queue.snapshot[0]?.destination).toBe(`${PACKAGES_DIR}/p-______etc_x.pkg`);
    const jobs = queue.snapshot.map((job) => ({ ...job, destination: '/data/otra/cosa.pkg' }));
    deps.files.writeFile('/d/vault5/queue.json', JSON.stringify({ jobs }));
    expect(new InstallQueue(deps).snapshot).toEqual([]);
  });
});

describe('seguimiento de la copia', () => {
  const ID = 'EP0001-CUSA00001_00-VAULT5TESTGAME01';
  /** Una consola que anota cada línea en una consulta distinta. */
  function monitor(lines: string[], answer: string | null) {
    const { files, content } = memoryFiles({ [MONITOR_STATUS]: 'resto de otra vez' });
    const requests: string[] = [];
    const launch = (request: string) => {
      requests.push(request);
      return answer;
    };
    const delay = async () => {
      const line = lines.shift();
      if (line !== undefined) content.set(MONITOR_STATUS, line);
    };
    return { deps: { files, launch, delay }, requests };
  }
  function follow(lines: string[], answer: string | null = 'ready\n') {
    const { deps } = monitor(
      lines.map((line) => `${line} ${ID}`),
      answer,
    );
    const seen: (number | null)[] = [];
    return { result: followCopy(deps, ID, ({ fraction }) => seen.push(fraction)), seen };
  }

  it('llega hasta el final', async () => {
    const { result, seen } = follow(['1 0 0 copying', '2 50 100 copying', '3 100 100 done']);
    expect(await result).toBe('completed');
    expect(seen).toEqual([null, 0.5, 1]);
  });

  it('ante la duda conserva el paquete', async () => {
    expect(await follow([], null).result).toBe('playable');
    expect(await follow(['1 5 100 copying']).result).toBe('playable');
    expect(await follow(['1 5 100 lost']).result).toBe('playable');
    await expect(follow(['1 5 100 failed']).result).rejects.toMatchObject({
      code: 'INSTALL_FAILED',
    });
  });
});

describe('instalación en directo', () => {
  const ID = 'EP0001-CUSA00001_00-VAULT5TESTGAME01';
  function live(lines: string[], { answer = 'ready\n' as string | null, started = false } = {}) {
    const { files, content } = memoryFiles();
    const events: unknown[] = [];
    const deps = {
      files,
      launch: (request: string) => {
        events.push(request);
        return answer;
      },
      delay: async () => {
        const line = lines.shift();
        if (line !== undefined) content.set(MONITOR_STATUS, line);
      },
    };
    const request = { url: 'http://nas/a.pkg', name: 'Uno\nDos', contentId: ID, started };
    const result = installLive(
      deps,
      request,
      (contentId) => events.push(contentId),
      ({ fraction, playable }) => events.push([fraction, playable]),
    );
    return { result, events };
  }

  it('empieza, dice cuándo se puede jugar y termina', async () => {
    const { result, events } = live([
      '0 0 0 starting -',
      `0 0 0 copying ${ID}`,
      `1 40 100 copying ${ID}`,
      `2 60 100 playable ${ID}`,
      `3 100 100 done ${ID}`,
    ]);
    expect(await result).toBe('completed');
    expect(events).toEqual([
      `VLI1\nhttp://nas/a.pkg\nUno Dos\n${ID}\n`,
      ID,
      [null, false],
      [0.4, false],
      [0.6, true],
      [1, true],
    ]);
  });

  it('distingue lo que no empezó de lo que se perdió de vista', async () => {
    const code = (options: Parameters<typeof live>[1], ...lines: string[]) =>
      live(lines, options).result.catch((error: AppError) => error.code);
    expect(await code({}, '0 0 0 refused 80b2116f')).toBe('LIVE_REFUSED');
    expect(await code({ answer: null })).toBe('LIVE_REFUSED');
    expect(await code({ answer: 'busy' })).toBe('LIVE_REFUSED');
    expect(await code({}, `1 5 100 copying ${ID}`)).toBe('LIVE_LOST');
    expect(await code({}, `1 5 100 failed ${ID}`)).toBe('INSTALL_FAILED');
    await expect(live(['0 0 0 refused 80b2116f']).result).rejects.toThrow('0x80B2116F');
  });

  it('al reabrir la tienda sigue la que ya estaba en marcha', async () => {
    const { result, events } = live([`90 100 100 done ${ID}`], { answer: 'busy', started: true });
    expect(await result).toBe('completed');
    expect(events).toEqual([`VIM1\n${ID}\n`, [1, true]]);
    const other = live(['9 1 100 copying OTRO'], { answer: 'busy', started: true });
    await expect(other.result).rejects.toMatchObject({ code: 'LIVE_LOST' });
  });
});

describe('formatos', () => {
  it('tamaños, fechas y tiempos', () => {
    expect(formatBytes(null)).toBe('Desconocido');
    expect(formatBytes(999)).toBe('999 B');
    expect(formatBytes(42_350_000_000)).toBe('42,4 GB');
    expect(formatBytes(5_000_000_000)).toBe('5 GB');
    expect(formatDate('2026-03-07T10:00:00Z')).toBe('7 mar 2026');
    expect(formatDate('basura')).toBe('Desconocida');
    expect(formatRemaining(1000, 0)).toBeNull();
    expect(formatRemaining(7_500, 1)).toBe('2 h 5 min');
    expect(formatPercent(0.999)).toBe('99 %');
  });
});
