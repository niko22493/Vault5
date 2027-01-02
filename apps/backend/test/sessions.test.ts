import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SecretBox } from '../src/crypto.ts';
import { InfoFinder } from '../src/info-finder.ts';
import { JobQueue } from '../src/jobs.ts';
import { Library, defaultProviderFactory } from '../src/library.ts';
import { FtpProvider, ftpConfigSchema } from '../src/providers/ftp.ts';
import { Sessions } from '../src/providers/sessions.ts';
import { SftpProvider, sftpConfigSchema } from '../src/providers/sftp.ts';
import { SourceError, type SourceProvider } from '../src/providers/types.ts';
import { Store } from '../src/store.ts';
import { fakePackage } from './fixtures.ts';
import { PASSWORD, USER, sampleData, startFtp, startSftp, type TestServer } from './servers.ts';

const files = { 'juegos/uno.pkg': sampleData(300_001), 'juegos/extra/dos.pkg': sampleData(10) };

async function size(provider: SourceProvider, path: string): Promise<number> {
  let bytes = 0;
  for await (const part of await provider.open(path)) bytes += (part as Buffer).length;
  return bytes;
}

describe.each([
  ['FTP', startFtp, (config: object) => new FtpProvider(ftpConfigSchema.parse(config))],
  ['SFTP', startSftp, (config: object) => new SftpProvider(sftpConfigSchema.parse(config))],
])('conexiones retenidas: %s', (_name, start, create) => {
  let server: TestServer;
  beforeAll(async () => void (server = await start(files)));
  afterAll(() => server.close());

  const provider = () =>
    create({
      ...{ host: '127.0.0.1', port: server.port, path: '/juegos' },
      ...{ username: USER, password: PASSWORD },
    });
  const allClosed = () => vi.waitFor(() => expect(server.connections().open).toBe(0));

  it('usa la misma para todo y la cierra al soltarla', async () => {
    const before = server.connections().total;
    const nas = provider();
    const release = nas.hold();
    for (let index = 0; index < 5; index += 1) {
      await nas.list('');
      await nas.stat('uno.pkg');
      await expect(nas.stat('nada.pkg')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
    expect(server.connections()).toEqual({ total: before + 1, open: 1 });
    expect(await size(nas, 'uno.pkg')).toBe(300_001);
    await release();
    await allClosed();
  });

  it('abre y cierra una en cada operación si nadie las retiene', async () => {
    const before = server.connections().total;
    await provider().stat('uno.pkg');
    await provider().stat('uno.pkg');
    expect(server.connections().total).toBe(before + 2);
    await allClosed();
  });

  it('vuelve a conectar si se corta entre dos operaciones', async () => {
    const nas = provider();
    const release = nas.hold();
    await nas.stat('uno.pkg');
    server.disconnect();
    expect(await nas.stat('uno.pkg')).toMatchObject({ size: 300_001 });
    expect(await nas.list('extra')).toHaveLength(1);
    await release();
    await allClosed();
  });

  it('no deja abierta la de una lectura que termina después de soltarlas', async () => {
    const nas = provider();
    const release = nas.hold();
    const stream = await nas.open('uno.pkg');
    await release();
    for await (const part of stream) void part;
    await allClosed();
  });
});

describe('Sessions', () => {
  const protocol = (work: { fail: number }) => {
    const opened: number[] = [];
    const closed: number[] = [];
    const sessions = new Sessions<number>({
      connect: async () => opened.push(opened.length),
      close: (session) => void closed.push(session),
      translate: (error) =>
        error instanceof SourceError ? error : new SourceError('PROTOCOL', String(error)),
    });
    const attempt = async () => {
      if (work.fail > 0) {
        work.fail -= 1;
        throw new Error('cortada');
      }
      return 'bien';
    };
    return { sessions, opened, closed, attempt };
  };

  it('repite una vez con una conexión nueva si la guardada no funciona', async () => {
    const work = { fail: 0 };
    const { sessions, opened, closed, attempt } = protocol(work);
    const release = sessions.hold();
    await sessions.run(attempt);
    work.fail = 1;
    expect(await sessions.run(attempt)).toBe('bien');
    work.fail = 2;
    await expect(sessions.run(attempt)).rejects.toMatchObject({ code: 'PROTOCOL' });
    await release();
    expect(opened).toHaveLength(3);
    expect(closed).toHaveLength(3);
  });

  it('no repite nada con una conexión recién abierta', async () => {
    const { sessions, opened, attempt } = protocol({ fail: 1 });
    await expect(sessions.run(attempt)).rejects.toMatchObject({ code: 'PROTOCOL' });
    expect(opened).toHaveLength(1);
  });

  it('las conserva mientras quede alguien reteniéndolas', async () => {
    const { sessions, closed, attempt } = protocol({ fail: 0 });
    const [first, second] = [sessions.hold(), sessions.hold()];
    await sessions.run(attempt);
    await first();
    await first();
    expect(closed).toHaveLength(0);
    await second();
    expect(closed).toHaveLength(1);
  });
});

describe('escaneo', () => {
  let root = '';
  let server: TestServer;
  const PACKAGES = 12;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'vault5-sesiones-'));
    const entries = Array.from({ length: PACKAGES }, (_item, index): [string, Buffer] => [
      `juegos/juego-${index}.pkg`,
      fakePackage({ TITLE: `Juego ${index}`, APP_VER: '01.00' }, 300_000 + index, true),
    ]);
    server = await startFtp(Object.fromEntries(entries));
  });
  afterEach(() => vi.waitFor(() => expect(server.connections().open).toBe(0)));
  afterAll(async () => {
    await server.close();
    await rm(root, { recursive: true, force: true });
  });

  it('abre una conexión por paquete nuevo y una sola si nada ha cambiado', async () => {
    const box = new SecretBox('clave-de-prueba-0123456789abcdefghij');
    const store = new Store(join(root, 'vault5.sqlite'), box);
    const jobs = new JobQueue();
    const info = new InfoFinder(store, jobs, { provider: null, automatic: false });
    const library = new Library(store, jobs, defaultProviderFactory(root), info);
    const source = store.sources.create('NAS', 'ftp', {
      ...{ host: '127.0.0.1', port: server.port, path: '/juegos' },
      ...{ username: USER, password: PASSWORD, security: 'none' },
    });
    const scan = async () => {
      const before = server.connections().total;
      const job = library.scan(source);
      await vi.waitFor(() => expect(job.finishedAt).not.toBeNull(), { timeout: 10_000 });
      expect(job.state).toBe('completed');
      return server.connections().total - before;
    };
    // Un trozo de un fichero solo se puede cortar en FTP cerrando la conexión.
    expect(await scan()).toBeLessThanOrEqual(PACKAGES + 1);
    const { items } = store.games.list({
      ...{ search: '', platform: null, genre: null, ids: null, titleIds: null, missing: false },
      ...{ viewer: null, sort: 'title', page: 1, pageSize: 50 },
    });
    expect(items).toHaveLength(PACKAGES);
    expect(items.every((game) => game.coverUpdatedAt !== null && game.backdropId !== null)).toBe(
      true,
    );
    expect(await scan()).toBe(1);
    await jobs.close();
    store.close();
  });
});
