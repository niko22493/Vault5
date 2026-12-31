import type { Addon, ConsoleJob, GameDetail, InstallRequest } from '@vault5/contracts';
import { NO_FILTERS } from './catalog.ts';
import type { HttpResponse } from '@ps5-react/core';
import { describe, expect, it, vi } from 'vitest';
import { MockInstaller } from '../installer/mock.ts';
import { MONITOR_STATUS, followCopy } from '../installer/copy-monitor.ts';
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
  platform: 'ps4',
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
});

describe('InstallQueue', () => {
  function setup(outcomes: (AppError | 'ok' | 'hang')[] = [], overrides = {}) {
    const memory = memoryFiles();
    const installer = new MockInstaller(0);
    const started: DownloadRequest[] = [];
    const delays: number[] = [];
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
      ...overrides,
    };
    const queue = new InstallQueue(deps);
    const states = () => queue.snapshot.map((job) => job.state);
    return { queue, deps, installer, started, delays, states, ...memory };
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

  it('tras reiniciar marca lo interrumpido y no guarda credenciales', async () => {
    const { queue, deps, states, content } = setup(['hang']);
    queue.add('p', game('a'));
    await vi.waitFor(() => expect(states()).toEqual(['downloading']));
    expect(content.get('/d/vault5/queue.json')).not.toContain('Bearer');
    const restarted = new InstallQueue(deps);
    expect(restarted.snapshot[0]).toMatchObject({
      state: 'failed',
      error: { code: 'INTERRUPTED' },
    });
    restarted.retry('p:a');
    await vi.waitFor(() => expect(restarted.snapshot[0]?.state).toBe('completed'));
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
    const jobs = queue.snapshot.map(({ kind, label, needs, playable, ...job }) => {
      void [kind, label, needs, playable];
      return { ...job, state: 'completed' };
    });
    deps.files.writeFile('/d/vault5/queue.json', JSON.stringify({ jobs }));
    expect(new InstallQueue(deps).snapshot[0]).toMatchObject({ kind: 'game', needs: null });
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
  function follow(lines: string[], answer: string | null = 'ready\n') {
    const { files, content } = memoryFiles({ [MONITOR_STATUS]: 'resto de otra vez' });
    const seen: (number | null)[] = [];
    const result = followCopy(
      {
        files,
        launch: () => answer,
        delay: async () => {
          const line = lines.shift();
          if (line !== undefined) content.set(MONITOR_STATUS, line);
        },
      },
      'EP0001-CUSA00001_00-VAULT5TESTGAME01',
      ({ fraction }) => seen.push(fraction),
    );
    return { result, seen };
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
