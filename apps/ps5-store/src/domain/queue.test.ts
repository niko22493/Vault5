import type { ConsoleJob, InstallRequest } from '@vault5/contracts';
import { describe, expect, it, vi } from 'vitest';
import { MockInstaller } from '../installer/mock.ts';
import type { ApiClient } from './api-client.ts';
import type { DownloadProgress, DownloadRequest } from './downloader.ts';
import { AppError } from './errors.ts';
import type { NoticeInput } from './notices.ts';
import { canAdvance } from './queue-job.ts';
import { InstallQueue, type QueueDependencies, RETRY_DELAYS_MS } from './queue.ts';
import { LOST_AFTER, ServerLink } from './server-link.ts';
import { addon, game, memoryFiles, PACKAGES_DIR } from './test-data.ts';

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
      mounter: {
        checkAvailability: async () => ({ available: true }),
        mount: async () => {},
        version: async () => '1.7',
      },
      gameFiles: async () => ({ name: 'juego', total: 0, files: [] }),
      disk: () => '/data',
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
          const bytes = request.loose ? (request.expectedBytes ?? 0) : 7;
          if (outcome === 'ok') memory.content.set(request.destination, 'x'.repeat(bytes));
          const done = outcome === 'ok' ? Promise.resolve() : Promise.reject(outcome);
          return { done, cancel: () => undefined };
        },
      },
      connection: () => ({ baseUrl: 'http://nas:8787', headers: { Authorization: 'Bearer t' } }),
      freeBytes: () => 1e12,
      delay: async (ms) => void delays.push(ms),
      live: () => false,
      keepAwake: (enabled) => void awake.push(enabled),
      announce: ({ title, text }) => void notices.push(`${title}: ${text}`),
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

  it('deja adelantar a lo que espera, con sus extras y sin tocar lo que está en marcha', async () => {
    const { queue, states } = setup(['hang']);
    queue.add('p', game('a'));
    queue.add('p', game('b'));
    queue.add('p', game('c', { addons: [addon('d', 'dlc')] }), { game: true, addonIds: ['d'] });
    await vi.waitFor(() => expect(states()[0]).toBe('downloading'));
    const ids = () => queue.snapshot.map(({ id }) => id);
    expect(['p:a', 'p:b', 'p:c', 'p:d'].map((id) => canAdvance(queue.snapshot, id))).toEqual([
      false,
      false,
      true,
      false,
    ]);
    queue.advance('p:c');
    expect(ids()).toEqual(['p:a', 'p:c', 'p:d', 'p:b']);
    queue.advance('p:c');
    expect(ids()[0]).toBe('p:a');
    queue.pause('p:a');
    await vi.waitFor(() => expect(states()).toContain('completed'));
    expect(queue.snapshot.find(({ state }) => state === 'completed')?.id).toBe('p:c');
  });

  it('quita de la lista lo instalado de un juego que se desinstala', async () => {
    const { queue, states } = setup();
    queue.add('p', game('a', { titleId: 'CUSA00001' }));
    queue.add('p', game('b', { titleId: 'CUSA00002' }));
    await vi.waitFor(() => expect(states()).toEqual(['completed', 'completed']));
    queue.forget('CUSA00001');
    expect(queue.snapshot.map(({ id }) => id)).toEqual(['p:b']);
  });

  it('guarda en el disco elegido, y si se desconecta se puede cambiar', async () => {
    let connected = false;
    let chosen = '/mnt/usb0';
    const free = (root: string) => (root === '/data' || connected ? 1e12 : null);
    const { queue, started, states } = setup([], { disk: () => chosen, freeBytes: free });
    queue.add('p', game('a'));
    await vi.waitFor(() => expect(queue.snapshot[0]?.error?.code).toBe('NO_DISK'));
    queue.retry('p:a');
    await vi.waitFor(() => expect(states()).toEqual(['failed']));
    chosen = '/data';
    queue.retry('p:a');
    await vi.waitFor(() => expect(states()).toEqual(['completed']));
    connected = true;
    chosen = '/mnt/usb0';
    queue.add('p', game('b'));
    await vi.waitFor(() => expect(states()).toEqual(['completed', 'completed']));
    expect(started.map(({ destination }) => destination)).toEqual([
      '/data/vault5/packages/p-a.pkg',
      '/mnt/usb0/vault5/packages/p-b.pkg',
    ]);
  });

  describe('juegos que no son un paquete', () => {
    const files = [
      { path: 'eboot.bin', sizeBytes: 6 },
      { path: 'sce_sys/param.json', sizeBytes: 3 },
      { path: 'data/mundo 1#.dat', sizeBytes: 5 },
      { path: 'data/vacio', sizeBytes: 0 },
    ];
    const folder = game('a', { format: 'folder', titleId: 'PPSA00001', livePath: null });
    const staging = '/data/vault5/packages/p-a';
    const target = '/data/homebrew/PPSA00001-app';
    const loose = (outcomes: (AppError | 'ok' | 'hang')[] = [], overrides = {}) => {
      const mounted: string[] = [];
      const result = setup(outcomes, {
        gameFiles: async () => ({ name: 'PPSA00001-app', total: files.length, files }),
        mounter: {
          checkAvailability: async () => ({ available: true }),
          mount: async ({ path }: { path: string }) => void mounted.push(path),
        },
        ...overrides,
      });
      const paths = () => [...result.content.keys()].filter((path) => !path.startsWith('/d/'));
      return { ...result, mounted, paths };
    };

    it('descarga cada fichero, lo deja donde se monta y espera a que aparezca', async () => {
      const { queue, started, mounted, states, paths } = loose();
      queue.add('p', folder);
      await vi.waitFor(() => expect(states()).toEqual(['completed']));
      expect(paths().sort()).toEqual(files.map(({ path }) => `${target}/${path}`).sort());
      expect(mounted).toEqual([target]);
      const urls = started.map(({ url }) => url);
      expect(urls).toHaveLength(3);
      expect(urls).toContain('http://nas:8787/api/v1/games/a/files/data/mundo%201%23.dat');
      expect(started.every((request) => request.loose)).toBe(true);
      expect(queue.snapshot[0]?.receivedBytes).toBe(14);
    });

    it('una imagen queda como un solo fichero', async () => {
      const image = { path: 'Juego [CUSA1].ffpkg', sizeBytes: 9 };
      const { queue, started, states, paths } = loose([], {
        gameFiles: async () => ({ name: image.path, total: 1, files: [image] }),
      });
      queue.add('p', game('a', { format: 'image', sha256: 'abc', livePath: null }));
      await vi.waitFor(() => expect(states()).toEqual(['completed']));
      await vi.waitFor(() => expect(paths()).toEqual(['/data/homebrew/Juego [CUSA1].ffpkg']));
      expect(started[0]?.sha256).toBe('abc');
    });

    it('tras un corte solo descarga lo que falta', async () => {
      const { queue, started, states } = loose(['ok', network(), 'ok']);
      queue.add('p', folder);
      await vi.waitFor(() => expect(states()).toEqual(['completed']));
      const eboot = started.filter(({ url }) => url.endsWith('eboot.bin'));
      expect(eboot).toHaveLength(1);
      expect(started.filter(({ url }) => url.endsWith('param.json'))).toHaveLength(2);
    });

    it('se puede pausar, y cancelar borra lo descargado', async () => {
      const { queue, states, paths, started } = loose(['ok', 'hang', 'hang']);
      queue.add('p', folder);
      await vi.waitFor(() => expect(started).toHaveLength(3));
      queue.pause('p:a');
      await vi.waitFor(() => expect(paths()).toContain(`${staging}/eboot.bin`));
      expect(states()).toEqual(['paused']);
      queue.cancel('p:a');
      await vi.waitFor(() => expect(paths()).toEqual([]));
    });

    it('cancelar mientras comprueba la consola no lo vuelve a montar', async () => {
      let answer = (_value: { available: true }) => {};
      const checks = [
        Promise.resolve({ available: true as const }),
        new Promise<{ available: true }>((resolve) => (answer = resolve)),
      ];
      const mounted: string[] = [];
      const { queue, states } = loose([], {
        mounter: {
          checkAvailability: () => checks.shift(),
          mount: async ({ path }: { path: string }) => {
            mounted.push(path);
            throw new AppError('INSTALL_FAILED', 'no aparece');
          },
        },
      });
      queue.add('p', folder);
      await vi.waitFor(() => expect(states()).toEqual(['failed']));
      // Ya está descargado en su sitio: al reintentar solo falta montarlo.
      queue.retry('p:a');
      await vi.waitFor(() => expect(checks).toHaveLength(0));
      queue.cancel('p:a');
      answer({ available: true });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(states()).toEqual(['cancelled']);
      expect(mounted).toHaveLength(1);
    });

    it('sin ShadowMount+ no descarga nada', async () => {
      const reason = 'Hace falta ShadowMount+';
      const { queue, started } = loose([], {
        mounter: { checkAvailability: async () => ({ available: false, reason }) },
      });
      queue.add('p', folder);
      await vi.waitFor(() => expect(queue.snapshot[0]?.error?.message).toBe(reason));
      expect(started).toEqual([]);
    });

    it('no pisa lo que ya hubiera', async () => {
      const { queue, content, started, paths } = loose();
      content.set(`${target}/mio`, 'x');
      queue.add('p', folder);
      await vi.waitFor(() => expect(queue.snapshot[0]?.error?.code).toBe('ALREADY_THERE'));
      expect(started).toEqual([]);
      expect(paths()).toEqual([`${target}/mio`]);
    });

    it('si no aparece, el juego se queda y reintentar solo vuelve a buscarlo', async () => {
      const mount = vi
        .fn(async () => {})
        .mockRejectedValueOnce(new AppError('NOT_MOUNTED', 'no aparece'));
      const { queue, deps, started, states, paths } = loose([], {
        mounter: { checkAvailability: async () => ({ available: true }), mount },
      });
      queue.add('p', folder);
      await vi.waitFor(() => expect(states()).toEqual(['failed']));
      expect(paths()).toHaveLength(4);
      // También si la tienda se cierra mientras espera.
      const reopened = new InstallQueue(deps);
      reopened.retry('p:a');
      await vi.waitFor(() => expect(reopened.snapshot[0]?.state).toBe('completed'));
      expect(started).toHaveLength(3);
      expect(mount).toHaveBeenCalledTimes(2);
    });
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
    const notices: NoticeInput[] = [];
    const link = new ServerLink(queue, tick, { read: () => null }, (notice) => {
      notices.push(notice);
    });
    const stop = link.connect(client, 'p');
    await vi.waitFor(() => expect(reports.at(-1)?.map(({ state }) => state)).toHaveLength(2));
    await vi.waitFor(() => expect(states()).toEqual(['completed', 'completed']));
    await vi.waitFor(() => expect(reports.at(-1)?.[1]?.state).toBe('completed'));
    stop();
    expect(reports.at(-1)?.[1]?.title).toBe('Juego a: Extra d');
    expect(waiting).toEqual([]);
    expect(notices).toMatchObject([{ kind: 'download', title: 'Juego a', gameId: 'a' }]);
  });

  it('avisa de que el servidor no responde solo si dura, y de que ha vuelto', async () => {
    const { queue } = setup();
    const answers = [true, false, true, ...Array<boolean>(LOST_AFTER + 2).fill(false), true];
    const sync = vi.fn(() => {
      const answer = answers.shift();
      // Al acabar se queda esperando, para que no dé más vueltas.
      if (answer === undefined) return new Promise(() => undefined);
      return answer ? Promise.resolve([]) : Promise.reject(new AppError('NETWORK', 'x'));
    });
    const kinds: string[] = [];
    const link = new ServerLink(
      queue,
      async () => undefined,
      { read: () => null },
      (notice) => {
        kinds.push(notice.kind);
      },
    );
    link.connect({ sync } as unknown as ApiClient, 'p');
    await vi.waitFor(() => expect(answers).toEqual([]));
    await vi.waitFor(() => expect(kinds).toEqual(['offline', 'online']));
  });

  it('deja de preguntar a un servidor que no sabe instalar desde el panel', async () => {
    const { queue } = setup();
    const sync = vi.fn(() => Promise.reject(new AppError('NOT_FOUND', 'x')));
    const link = new ServerLink(
      queue,
      async () => undefined,
      { read: () => null },
      () => undefined,
    );
    link.connect({ sync } as unknown as ApiClient, 'p');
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
