import type { StoreUpdate } from '@vault5/contracts';
import type { HttpResponse } from '@ps5-react/core';
import { describe, expect, it, vi } from 'vitest';
import { ApiClient } from './api-client.ts';
import type { DownloadRequest } from './downloader.ts';
import { AppError } from './errors.ts';
import type { TextFiles } from './json-file.ts';
import {
  StoreUpdater,
  UPDATE_PACKAGE,
  UPDATE_RESULT,
  type UpdaterDependencies,
} from './updater.ts';

const STATE = '/d/vault5/update.json';
const update: StoreUpdate = {
  version: '0.5.0',
  notes: ['Novedad'],
  sizeBytes: 100,
  sha256: 'a'.repeat(64),
  downloadPath: '/api/v1/store/package/0.5.0',
};

function setup(
  options: {
    files?: Record<string, string>;
    outcomes?: (AppError | 'ok' | 'hang')[];
    status?: number;
    offered?: StoreUpdate | null;
    deps?: Partial<UpdaterDependencies>;
  } = {},
) {
  const content = new Map(Object.entries(options.files ?? {}));
  const files: TextFiles = {
    dataDir: '/d',
    exists: (path) => content.has(path),
    readFile: (path) => content.get(path) ?? '',
    writeFile: (path, text) => void content.set(path, text),
    mkdir: () => undefined,
    remove: (path) => void content.delete(path),
    chmod: () => undefined,
  };
  const { outcomes = [], status = 200, offered = update } = options;
  const request = vi.fn(async (): Promise<HttpResponse> => ({
    status,
    ok: status < 300,
    url: '',
    headers: {},
    text: async () => '',
    json: async () => ({ update: offered }),
  }));
  const downloads: DownloadRequest[] = [];
  const install = vi.fn(async () => undefined);
  const updater = new StoreUpdater({
    version: '0.4.0',
    titleId: 'PPSA99105',
    files,
    downloader: {
      start(download, onProgress) {
        downloads.push(download);
        onProgress({ phase: 'downloading', receivedBytes: 40, bytesPerSecond: 1 });
        const outcome = outcomes.shift() ?? 'ok';
        let cancel = () => {};
        const done = new Promise<void>((resolve, reject) => {
          cancel = () => reject(new AppError('NETWORK', 'cancelada'));
          if (outcome === 'ok') {
            content.set(download.destination, 'paquete');
            resolve();
          } else if (outcome !== 'hang') reject(outcome);
        });
        return { done, cancel: () => cancel() };
      },
    },
    installer: { install },
    freeBytes: () => 1e12,
    delay: async () => undefined,
    ...options.deps,
  });
  const client = new ApiClient(request, 'http://nas:8787', 't');
  return { updater, client, content, downloads, install, request };
}

const saved = (version: string, installing: boolean) => JSON.stringify({ version, installing });

describe('StoreUpdater', () => {
  it('solo ofrece una versión más nueva', async () => {
    const newer = setup();
    await newer.updater.check(newer.client);
    expect(newer.updater.state).toMatchObject({ phase: 'idle', update, current: false });
    for (const offered of [
      null,
      { ...update, version: '0.4.0' },
      { ...update, version: '0.3.9' },
    ]) {
      const { updater, client } = setup({ offered });
      await updater.check(client);
      expect(updater.state).toMatchObject({ update: null, current: true, error: null });
    }
  });

  it('no interrumpe por un fallo de la búsqueda automática, pero lo anota', async () => {
    const { updater, client } = setup({ status: 404 });
    await updater.check(client);
    expect(updater.state.error).toBeNull();
    expect(updater.state.missed).toContain('anterior a la 0.4.0');
    await updater.check(client, true);
    expect(updater.state.error).toContain('anterior a la 0.4.0');
    expect(updater.state.missed).toBeNull();
  });

  it('distingue una versión a medio publicar', async () => {
    const { updater, client, request } = setup({ status: 502 });
    await updater.check(client, true);
    expect(updater.state.error).toContain('GitHub');
    const pending = { error: { code: 'UPDATE_PENDING', message: '' } };
    request.mockResolvedValue({ ...(await request()), json: async () => pending });
    await updater.check(client, true);
    expect(updater.state.error).toContain('todavía se está publicando');
  });

  it('al repetir la búsqueda no parpadea ni olvida la versión que conocía', async () => {
    const { updater, client, request } = setup();
    await updater.check(client);
    const answer = await request();
    const phases: string[] = [];
    updater.subscribe(() => phases.push(updater.state.phase));
    request.mockRejectedValueOnce(new Error('sin red'));
    await updater.check(client);
    expect(updater.state).toMatchObject({ update, error: null });
    expect(updater.state.missed).not.toBeNull();
    const next = { ...update, version: '0.6.0' };
    request.mockResolvedValueOnce({ ...answer, json: async () => ({ update: next }) });
    await updater.check(client);
    expect(updater.state).toMatchObject({ update: next, missed: null });
    expect(phases).toEqual(['idle', 'idle']);

    // De otro servidor no vale lo anterior.
    const other = new ApiClient(request, 'http://otro:8787', 't');
    const checking = updater.check(other);
    expect(updater.state).toMatchObject({ phase: 'checking', update: null });
    await checking;
  });

  it('descarga, reintenta los cortes y entrega el paquete', async () => {
    const outcomes = [new AppError('NETWORK', 'sin red')];
    const { updater, client, content, downloads, install } = setup({ outcomes });
    await updater.check(client);
    await updater.start(client);
    expect(downloads).toHaveLength(2);
    expect(downloads[1]).toEqual({
      url: 'http://nas:8787/api/v1/store/package/0.5.0',
      headers: { Authorization: 'Bearer t' },
      destination: UPDATE_PACKAGE,
      expectedBytes: 100,
      sha256: update.sha256,
    });
    expect(install).toHaveBeenCalledOnce();
    expect(updater.state.phase).toBe('closing');
    expect(content.get(STATE)).toBe(saved('0.5.0', true));
  });

  it('no instala nada si la descarga falla, se cancela o no hay cargador', async () => {
    const corrupt = setup({ outcomes: [new AppError('CHECKSUM', 'no coincide')] });
    await corrupt.updater.check(corrupt.client);
    await corrupt.updater.start(corrupt.client);
    expect(corrupt.updater.state).toMatchObject({ phase: 'idle', error: 'no coincide' });
    expect(corrupt.install).not.toHaveBeenCalled();

    const cancelled = setup({ outcomes: ['hang'] });
    await cancelled.updater.check(cancelled.client);
    const running = cancelled.updater.start(cancelled.client);
    cancelled.updater.cancel();
    await running;
    expect(cancelled.updater.state).toMatchObject({ phase: 'idle', error: null, update });
    expect(cancelled.install).not.toHaveBeenCalled();

    const install = () => Promise.reject(new AppError('INSTALLER_UNAVAILABLE', 'sin cargador'));
    const loader = setup({ deps: { installer: { install } } });
    await loader.updater.check(loader.client);
    await loader.updater.start(loader.client);
    expect(loader.updater.state).toMatchObject({ phase: 'idle', error: 'sin cargador' });
    expect(loader.content.get(STATE)).toBe(saved('0.5.0', false));
  });

  it('no empieza sin espacio ni si la tienda está en una carpeta', async () => {
    const full = setup({ deps: { freeBytes: () => 1000 } });
    await full.updater.check(full.client);
    await full.updater.start(full.client);
    expect(full.updater.state.error).toContain('espacio');

    const folder = setup({ files: { '/data/homebrew/PPSA99105/eboot.bin': '' } });
    await folder.updater.check(folder.client);
    await folder.updater.start(folder.client);
    expect(folder.updater.state.error).toContain('/data/homebrew/PPSA99105');
    expect([...full.downloads, ...folder.downloads]).toEqual([]);
  });

  it('borra el paquete de otra versión antes de descargar', async () => {
    const files = { [STATE]: saved('0.4.5', false), [`${UPDATE_PACKAGE}.part`]: 'viejo' };
    const { updater, client, content } = setup({ files, outcomes: ['hang'] });
    await updater.check(client);
    void updater.start(client);
    expect(content.has(`${UPDATE_PACKAGE}.part`)).toBe(false);
  });

  it('al volver a abrirse, explica por qué no se instaló', () => {
    const files = { [STATE]: saved('0.5.0', true), [UPDATE_RESULT]: 'refused 80b2116f\n' };
    const { updater, content } = setup({ files });
    expect(updater.state.error).toBe('La consola rechazó el paquete (0x80B2116F).');
    expect(content.get(STATE)).toBe(saved('0.5.0', false));

    const silent = setup({ files: { [STATE]: saved('0.5.0', true) } });
    expect(silent.updater.state.error).toContain('no confirmó');
  });

  it('ya actualizada, no avisa y borra el paquete en el siguiente arranque', () => {
    const files = {
      [STATE]: saved('0.4.0', true),
      [UPDATE_PACKAGE]: 'paquete',
      [`${UPDATE_PACKAGE}.complete`]: 'recibo',
    };
    const first = setup({ files });
    expect(first.updater.state.error).toBeNull();
    expect(first.content.has(UPDATE_PACKAGE)).toBe(true);
    const second = setup({ files: Object.fromEntries(first.content) });
    expect([...second.content.keys()]).toEqual([STATE]);
  });
});
