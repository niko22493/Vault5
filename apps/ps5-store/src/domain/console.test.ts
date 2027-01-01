import { API_VERSION, type Addon, type ConsoleCheck, type GameDetail } from '@vault5/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient, type HttpRequest } from './api-client.ts';
import { INFO_MS, InfoReader } from './console-info.ts';
import { Diagnostics, type DiagnosticsDependencies } from './diagnostics.ts';
import type { Disk } from './disks.ts';
import { firmwareFor, needsNewer } from './firmware.ts';
import { InstalledGames, type InstalledTitle } from './installed.ts';
import type { TextFiles } from './json-file.ts';
import { LAUNCH_RESULT, takeLaunchFailure } from './launcher.ts';

const GB = 1_000_000_000;
const disk = (root: string, free: number): Disk =>
  ({ root, label: root, total: 1000 * GB, free }) as Disk;
const title: InstalledTitle = {
  ...{ titleId: 'CUSA00001', title: 'Juego', version: '01.00', hasPatch: false, format: 'pkg' },
  ...{ sizeBytes: 5, path: null, canUninstall: true },
};
const installedGames = (list: () => Promise<InstalledTitle[]>) =>
  new InstalledGames({ list, patchVersion: async () => null, uninstall: async () => undefined });

function memoryFiles(readOnly = ''): TextFiles & { contents: Map<string, string> } {
  const contents = new Map<string, string>();
  return {
    contents,
    dataDir: '/datos',
    exists: (path) => contents.has(path),
    readFile: (path) => contents.get(path) ?? '',
    writeFile: (path, text) => {
      if (readOnly && path.startsWith(readOnly)) throw new Error('solo lectura');
      contents.set(path, text);
    },
    mkdir: () => undefined,
    remove: (path) => void contents.delete(path),
    chmod: () => undefined,
  };
}

afterEach(() => vi.useRealTimers());

describe('firmware', () => {
  const addon = (id: string, minFirmware: string | null) => ({ id, minFirmware }) as Addon;
  const game = {
    minFirmware: '9.60',
    addons: [addon('a', '10.40'), addon('b', null)],
  } as GameDetail;

  it('mira solo lo que se ha elegido', () => {
    expect(firmwareFor(game, { game: true, addonIds: [] })).toBe('9.60');
    expect(firmwareFor(game, { game: true, addonIds: ['a', 'b'] })).toBe('10.40');
    expect(firmwareFor(game, { game: false, addonIds: ['b'] })).toBeNull();
  });

  it('solo avisa cuando sabe las dos versiones y la consola se queda corta', () => {
    expect(needsNewer('10.40', '9.60')).toBe(true);
    expect(needsNewer('10.40', '10.40')).toBe(false);
    expect(needsNewer('4.03', '14.23')).toBe(false);
    expect(needsNewer('10.40', null)).toBe(false);
    expect(needsNewer(null, '9.60')).toBe(false);
  });
});

describe('juego que no se abrió', () => {
  it('se dice una sola vez', () => {
    const files = memoryFiles();
    expect(takeLaunchFailure(files)).toBeNull();
    files.contents.set(LAUNCH_RESULT, 'CUSA00001 80940005\n');
    expect(takeLaunchFailure(files)).toContain('CUSA00001 (0x80940005)');
    expect(takeLaunchFailure(files)).toBeNull();
  });
});

describe('InfoReader', () => {
  it('no cuenta nada hasta saber qué hay, ni lo repite si no cambia', async () => {
    vi.useFakeTimers();
    let free = 50 * GB;
    let titles = [title];
    const installed = installedGames(async () => titles);
    const reader = new InfoReader({
      ...{ version: '0.13.0', firmware: '14.23', installed },
      disks: () => [disk('/data', free)],
    });
    expect(reader.read(null)).toBeNull();
    await installed.refresh();
    const first = reader.read(null);
    expect(first?.info).toMatchObject({
      ...{ storeVersion: '0.13.0', firmware: '14.23' },
      disks: [{ root: '/data', free: 50 * GB }],
      titles: [{ titleId: 'CUSA00001', update: false }],
    });
    free = 40 * GB;
    expect(reader.read(first)).toBeNull();
    vi.advanceTimersByTime(INFO_MS);
    const second = reader.read(first);
    expect(second?.info?.disks[0]?.free).toBe(40 * GB);
    vi.advanceTimersByTime(INFO_MS);
    expect(reader.read(second)?.info).toBeNull();
    // Un juego nuevo se cuenta al momento.
    titles = [title, { ...title, titleId: 'CUSA00002' }];
    await installed.refresh();
    expect(reader.read(second)?.info?.titles).toHaveLength(2);
  });
});

describe('Diagnostics', () => {
  const health = (version: string) => ({
    status: 'ok',
    name: 'Casa',
    version,
    apiVersion: API_VERSION,
  });
  function setup(overrides: Partial<DiagnosticsDependencies> = {}, version = '0.13.0') {
    const request = (async (url: string) => {
      const body = url.endsWith('/health') ? health(version) : [];
      return {
        status: 200,
        ok: true,
        text: async () => JSON.stringify(body),
        json: async () => body,
      };
    }) as unknown as HttpRequest;
    const files = memoryFiles('/mnt/usb0');
    const diagnostics = new Diagnostics({
      ...{ version: '0.13.0', model: 'CFI', firmware: '14.23', request, files },
      disks: () => [disk('/data', 500 * GB), disk('/mnt/usb0', 500 * GB), disk('/mnt/ext0', GB)],
      installed: installedGames(async () => [title]),
      loader: () => true,
      mounter: async () => '1.7',
      delay: async () => undefined,
      ...overrides,
    });
    const client = new ApiClient(request, 'http://casa', 't');
    return { diagnostics, client, files };
  }
  const states = (checks: ConsoleCheck[]) =>
    Object.fromEntries(checks.map(({ label, state }) => [label, state]));

  it('dice qué falla en cada sitio y no deja restos en los discos', async () => {
    const { diagnostics, client, files } = setup();
    const seen: ConsoleCheck[] = [];
    const checks = await diagnostics.run(client, (check) => seen.push(check));
    expect(seen).toEqual(checks);
    expect(states(checks)).toEqual({
      ...{ Consola: 'ok', Servidor: 'ok', 'Cargador de payloads': 'ok', 'ShadowMount+': 'ok' },
      ...{ '/data': 'ok', '/mnt/usb0': 'error', '/mnt/ext0': 'warning', 'Juegos instalados': 'ok' },
    });
    expect(files.contents.size).toBe(0);
  });

  it('sigue hasta el final aunque nada responda', async () => {
    const { diagnostics } = setup({
      ...{ firmware: null, loader: () => false, disks: () => [] },
      mounter: () => Promise.reject(new Error('apagado')),
      installed: installedGames(() => Promise.reject(new Error('apagado'))),
    });
    expect(states(await diagnostics.run(null, () => undefined))).toEqual({
      ...{ Consola: 'warning', Servidor: 'warning', 'Cargador de payloads': 'error' },
      ...{ 'ShadowMount+': 'warning', Discos: 'error', 'Juegos instalados': 'warning' },
    });
  });

  it('avisa de un servidor anterior a la tienda', async () => {
    const { diagnostics, client } = setup({}, '0.12.0');
    const checks = await diagnostics.run(client, () => undefined);
    expect(checks[1]).toMatchObject({ state: 'warning' });
    expect(checks[1]?.detail).toContain('0.12.0');
  });
});
