import { describe, expect, it, vi } from 'vitest';
import { ApiClient, checkServer, claimLogin, loginConsole } from './api-client.ts';
import { NO_FILTERS } from './catalog.ts';
import { findServers } from './discovery.ts';
import { diskOf, listDisks } from './disks.ts';
import {
  formatAgo,
  formatBytes,
  formatClock,
  formatDate,
  formatPercent,
  formatRemaining,
} from './format.ts';
import { safeFileName } from './game-files.ts';
import { ProfileStore } from './profiles.ts';
import { SettingsStore } from './settings.ts';
import { game, memoryFiles, respond } from './test-data.ts';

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

  it('junta las partes de una lista de ficheros', async () => {
    const files = [1, 2, 3].map((sizeBytes) => ({ path: `f${sizeBytes}`, sizeBytes }));
    const request = vi.fn(async (url: string) => {
      const from = Number(/from=(\d+)/.exec(url)?.[1]);
      return respond(200, { name: 'x', total: 3, files: files.slice(from, from + 2) })();
    });
    const client = new ApiClient(request, base, 't');
    expect((await client.gameFiles('g')).files).toEqual(files);
    expect(request).toHaveBeenCalledTimes(2);
    const short = new ApiClient(respond(200, { name: 'x', total: 3, files: [] }), base, 't');
    await expect(short.gameFiles('g')).rejects.toMatchObject({ code: 'SERVER' });
  });

  it('sin juegos parecidos, la ficha sigue igual', async () => {
    const similar = (answer: ReturnType<typeof respond>) =>
      new ApiClient(answer, base, 't').similar('g');
    expect((await similar(respond(200, { items: [game('b')] }))).map(({ id }) => id)).toEqual([
      'b',
    ]);
    expect(await similar(respond(404, {}))).toEqual([]);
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

it.each([
  [0, '0:00'],
  [65.9, '1:05'],
  [600, '10:00'],
  [-1, '0:00'],
])('formatClock(%s)', (seconds, text) => {
  expect(formatClock(seconds)).toBe(text);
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

describe('discos', () => {
  const system = (paths: string[]) => ({
    mounts: () => paths.map((path) => ({ path })),
    diskUsage: (path: string) => {
      if (path === '/mnt/ext1') throw new Error('sin acceso');
      return { total: path === '/mnt/usb2' ? 0 : 100, free: 40 };
    },
  });

  it('ofrece el interno y los externos que responden', () => {
    const found = ['/mnt/usb1', '/', '/mnt/usb0', '/mnt/usb0/x', '/mnt/ext1', '/mnt/usb2'];
    expect(listDisks(system(found)).map(({ root, label }) => [root, label])).toEqual([
      ['/data', 'Almacenamiento interno'],
      ['/mnt/usb0', 'Disco USB'],
      ['/mnt/usb1', 'Disco USB 2'],
    ]);
    const blind = {
      ...system([]),
      mounts: () => {
        throw new Error('no');
      },
    };
    expect(listDisks(blind)).toHaveLength(1);
  });

  it('solo reconoce las descargas de la tienda', () => {
    expect(diskOf('/mnt/ext0/vault5/packages/p-a.pkg')).toBe('/mnt/ext0');
    expect(diskOf('/data/vault5/packages/p-a')).toBe('/data');
    for (const path of ['/data/homebrew/x', '/data/vault5/packages/../../x', '/user/app/x']) {
      expect(diskOf(path), path).toBeNull();
    }
  });

  it('los nombres valen en cualquier disco', () => {
    expect(safeFileName('Juego: el "bueno"?.exfat')).toBe('Juego_ el _bueno__.exfat');
    expect(safeFileName('..')).toBe('_');
  });

  it('ignora ajustes que no conoce', () => {
    const saved = { live: 1, maxBytesPerSecond: 3, disk: '/system' };
    const memory = memoryFiles({ '/d/vault5/settings.json': JSON.stringify(saved) });
    const store = new SettingsStore(memory.files);
    expect(store.state).toEqual({
      ...{ live: false, maxBytesPerSecond: 0, disk: '/data' },
      ...{ language: null, sounds: true, vibration: true, relayMedia: false },
      systemNotices: 'none',
    });
    store.change({ maxBytesPerSecond: 5e6, disk: '/mnt/usb0' });
    expect(new SettingsStore(memory.files).state).toMatchObject({ maxBytesPerSecond: 5e6 });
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
    const ago = (minutes: number) => formatAgo(0, minutes * 60_000);
    expect([ago(-5), ago(0), ago(59), ago(61)]).toEqual([
      ...['Ahora mismo', 'Ahora mismo', 'Hace 59 min', 'Hace 1 h'],
    ]);
    expect([ago(24 * 60), ago(50 * 60)]).toEqual(['Hace un día', 'Hace 2 días']);
    expect(formatRemaining(7_500, 1)).toBe('2 h 5 min');
    expect(formatPercent(0.999)).toBe('99 %');
  });
});
