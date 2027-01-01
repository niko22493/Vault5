import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FtpProvider, ftpConfigSchema } from '../src/providers/ftp.ts';
import { HttpProvider, httpConfigSchema } from '../src/providers/http.ts';
import { LocalProvider } from '../src/providers/local.ts';
import { SftpProvider, sftpConfigSchema } from '../src/providers/sftp.ts';
import {
  readDirectory,
  type InternalOpen,
  type SmbFile,
  type SmbSession,
} from '../src/providers/smb-session.ts';
import { SmbProvider, readChunks, smbConfigSchema } from '../src/providers/smb.ts';
import { normalizePath, type SourceProvider } from '../src/providers/types.ts';
import {
  PASSWORD,
  USER,
  sampleData,
  startFtp,
  startHttp,
  startSftp,
  type TestServer,
} from './servers.ts';

const game = sampleData(700_001);
const files = { 'juegos/uno.pkg': game, 'juegos/extra/dos.pkg': sampleData(10) };

async function read(stream: Readable): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const part of stream) parts.push(part as Buffer);
  return Buffer.concat(parts);
}

/** Lo que cualquier origen debe cumplir para que la descarga por partes funcione. */
function behavesLikeASource(provider: () => SourceProvider) {
  it('informa del tamaño y admite rangos', async () => {
    expect(await provider().stat('uno.pkg')).toMatchObject({ size: game.length, rangeable: true });
  });

  it('lee el fichero completo', async () => {
    expect((await read(await provider().open('uno.pkg'))).equals(game)).toBe(true);
  });

  it.each([
    ['inicio', 0, 99],
    ['un byte', 5, 5],
    ['cruza varios bloques', 65_000, 400_000],
    ['final', 700_000, 700_000],
  ])('lee un rango exacto: %s', async (_name, start, end) => {
    const data = await read(await provider().open('uno.pkg', { start, end }));
    expect(data.equals(game.subarray(start, end + 1))).toBe(true);
  });

  it('indica que un fichero no existe', async () => {
    await expect(provider().stat('nada.pkg')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('no deja salir de la carpeta configurada', async () => {
    await expect(async () => provider().stat('../otro.pkg')).rejects.toMatchObject({
      code: 'INVALID_PATH',
    });
  });

  it('se puede cancelar a mitad sin errores sin capturar', async () => {
    const stream = await provider().open('uno.pkg');
    await new Promise((resolve) => stream.once('data', resolve));
    const closed = new Promise((resolve) => stream.once('close', resolve));
    stream.destroy();
    await closed;
  });
}

function listsFolders(provider: () => SourceProvider) {
  it('lista ficheros y carpetas con rutas relativas', async () => {
    const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
    expect((await provider().list('')).sort(byName)).toEqual([
      { name: 'extra', path: 'extra', type: 'directory', size: null },
      { name: 'uno.pkg', path: 'uno.pkg', type: 'file', size: game.length },
    ]);
    expect(await provider().list('extra')).toEqual([
      { name: 'dos.pkg', path: 'extra/dos.pkg', type: 'file', size: 10 },
    ]);
  });
}

describe('normalizePath', () => {
  it('limpia barras repetidas', () => expect(normalizePath('/a//./b/')).toBe('a/b'));
  it.each(['../a', 'a/../../b', 'a\\b', 'a\r\nDELE b', 'a\0b'])('rechaza %j', (path) => {
    expect(() => normalizePath(path)).toThrow();
  });
});

describe('HTTP', () => {
  let server: TestServer;
  let other: TestServer;
  let received: Record<string, unknown> = {};

  beforeAll(async () => {
    other = await startHttp((request, response) => {
      received = request.headers;
      response.end('ok');
    });
    server = await startHttp((request, response) => {
      const url = request.url ?? '';
      if (url.startsWith('/privado') && request.headers.authorization !== 'Bearer abc') {
        return void response.writeHead(401).end();
      }
      if (url === '/juegos/salta.pkg') {
        const location = `http://127.0.0.1:${other.port}/final`;
        return void response.writeHead(302, { location }).end();
      }
      if (url === '/juegos/bucle.pkg') {
        return void response.writeHead(302, { location: url }).end();
      }
      if (url === '/juegos/metadatos.pkg') {
        return void response.writeHead(302, { location: 'http://169.254.169.254/' }).end();
      }
      if (url === '/juegos/sin-rangos.pkg') {
        return void response.writeHead(200, { 'content-length': game.length }).end(game);
      }
      if (!url.endsWith('/uno.pkg')) return void response.writeHead(404).end();
      const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '');
      if (!range) return void response.writeHead(200, { 'content-length': game.length }).end(game);
      const [start, end] = [Number(range[1]), Math.min(Number(range[2]), game.length - 1)];
      response.writeHead(206, { 'content-range': `bytes ${start}-${end}/${game.length}` });
      response.end(game.subarray(start, end + 1));
    });
  });
  afterAll(() => Promise.all([server.close(), other.close()]));

  const provider = (path = 'juegos', headers = {}) =>
    new HttpProvider(
      httpConfigSchema.parse({ baseUrl: `http://127.0.0.1:${server.port}/${path}`, headers }),
    );

  behavesLikeASource(() => provider());

  it('envía las cabeceras configuradas y explica un rechazo', async () => {
    const headers = { Authorization: 'Bearer abc' };
    expect((await provider('privado', headers).stat('uno.pkg')).size).toBe(game.length);
    await expect(provider('privado').stat('uno.pkg')).rejects.toMatchObject({ code: 'AUTH' });
  });

  it('no filtra las cabeceras al redirigir a otro servidor', async () => {
    await read(await provider('juegos', { 'X-Clave': 'abc' }).open('salta.pkg'));
    expect(received).not.toHaveProperty('x-clave');
  });

  it('detecta servidores sin rangos en vez de servir datos equivocados', async () => {
    expect(await provider().stat('sin-rangos.pkg')).toMatchObject({
      size: game.length,
      rangeable: false,
    });
    await expect(provider().open('sin-rangos.pkg', { start: 5, end: 9 })).rejects.toMatchObject({
      code: 'PROTOCOL',
    });
  });

  it('corta los bucles de redirección y los metadatos de la nube', async () => {
    await expect(provider().stat('bucle.pkg')).rejects.toMatchObject({ code: 'PROTOCOL' });
    await expect(provider().stat('metadatos.pkg')).rejects.toMatchObject({
      code: 'FORBIDDEN_TARGET',
    });
  });

  it.each([
    { baseUrl: 'ftp://nas/' },
    { baseUrl: 'http://usuario:clave@nas/' },
    { baseUrl: 'http://nas/', headers: { Range: 'bytes=0-1' } },
    { baseUrl: 'http://nas/', headers: { 'X-A': 'a\r\nX-B: b' } },
  ])('rechaza la configuración %j', (config) => {
    expect(httpConfigSchema.safeParse(config).success).toBe(false);
  });
});

describe('FTP', () => {
  let server: TestServer;
  beforeAll(async () => void (server = await startFtp(files)));
  afterAll(() => server.close());

  const provider = (password = PASSWORD) =>
    new FtpProvider(
      ftpConfigSchema.parse({
        host: '127.0.0.1',
        port: server.port,
        path: '/juegos',
        username: USER,
        password,
      }),
    );

  behavesLikeASource(() => provider());
  listsFolders(() => provider());

  it('distingue una contraseña incorrecta', async () => {
    await expect(provider('mala').check()).rejects.toMatchObject({ code: 'AUTH' });
  });
});

describe('SFTP', () => {
  let server: TestServer;
  beforeAll(async () => void (server = await startSftp(files)));
  afterAll(() => server.close());

  const provider = (changes = {}) =>
    new SftpProvider(
      sftpConfigSchema.parse({
        host: '127.0.0.1',
        port: server.port,
        path: '/juegos',
        username: USER,
        password: PASSWORD,
        ...changes,
      }),
    );

  behavesLikeASource(() => provider());
  listsFolders(() => provider());

  it('distingue una contraseña incorrecta', async () => {
    await expect(provider({ password: 'mala' }).check()).rejects.toMatchObject({ code: 'AUTH' });
  });

  it('muestra la huella del servidor y rechaza una distinta', async () => {
    const fingerprint = /SHA256:\S+/.exec(await provider().check())?.[0];
    expect(await provider({ hostFingerprint: fingerprint }).check()).toContain('coincide');
    const wrong = `SHA256:${'A'.repeat(43)}`;
    await expect(provider({ hostFingerprint: wrong }).check()).rejects.toMatchObject({
      code: 'FORBIDDEN_TARGET',
    });
  });
});

describe('SMB (sesión simulada)', () => {
  // El protocolo real se prueba contra Samba en smb.integration.test.ts.
  let openSessions = 0;
  const fail = (name: string, code?: string) =>
    Object.assign(new Error('SMB'), { name, ...(code ? { code } : {}) });

  const connect = async (): Promise<SmbSession> => {
    openSessions += 1;
    const find = (path: string) => {
      const data = files[path as keyof typeof files];
      if (!data) throw fail('SmbError', 'ENOENT');
      return data;
    };
    return {
      list: async (path) =>
        path === 'juegos'
          ? [
              { name: 'extra', isDirectory: true, size: 0 },
              { name: 'uno.pkg', isDirectory: false, size: game.length },
            ]
          : [{ name: 'dos.pkg', isDirectory: false, size: 10 }],
      stat: async (path) => ({ size: find(path).length, modifiedAt: 1, isDirectory: false }),
      openFile: async (path) => {
        const data = find(path);
        return {
          size: data.length,
          modifiedAt: null,
          // Respuestas parciales, como permite el protocolo.
          read: async (offset, length) => data.subarray(offset, offset + Math.min(length, 50_000)),
          close: async () => undefined,
        };
      },
      close: async () => void (openSessions -= 1),
    };
  };
  const config = smbConfigSchema.parse({
    host: 'nas',
    share: 'datos',
    path: 'juegos',
    username: USER,
  });
  const provider = () => new SmbProvider(config, connect);

  behavesLikeASource(provider);
  listsFolders(provider);

  it('reutiliza la sesión mientras se retiene, también para leer', async () => {
    let total = 0;
    const nas = new SmbProvider(config, () => {
      total += 1;
      return connect();
    });
    const release = nas.hold();
    for (let index = 0; index < 5; index += 1) {
      await nas.list('');
      await expect(nas.stat('nada.pkg')).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect((await read(await nas.open('uno.pkg', { start: 0, end: 9 }))).length).toBe(10);
    }
    await release();
    // Mientras se cierra un fichero puede hacer falta otra.
    expect(total).toBeLessThanOrEqual(2);
  });

  it('cierra todas las sesiones', async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(openSessions).toBe(0);
  });

  it('traduce los errores de la librería', async () => {
    const rejecting = (error: Error) => new SmbProvider(config, () => Promise.reject(error));
    await expect(rejecting(fail('SmbAuthError')).check()).rejects.toMatchObject({ code: 'AUTH' });
    await expect(rejecting(fail('SmbError', 'ENXIO')).check()).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(rejecting(fail('Error', 'ECONNREFUSED')).check()).rejects.toMatchObject({
      code: 'UNREACHABLE',
    });
  });

  it('repite el patrón de búsqueda en cada página, como exige Samba', async () => {
    const entry = (name: string, size: number, attributes: number) => {
      const text = Buffer.from(name, 'utf16le');
      const head = Buffer.alloc(104);
      head.writeBigUInt64LE(BigInt(size), 40);
      head.writeUInt32LE(attributes, 56);
      head.writeUInt32LE(text.length, 60);
      return Buffer.concat([head, text]);
    };
    const pages = [entry('.', 0, 0x10), entry('extra', 0, 0x10), entry('uno.pkg', 5e9, 0x20)];
    const reply = (status: number, page = Buffer.alloc(0)) => {
      const head = Buffer.alloc(8);
      head.writeUInt16LE(9, 0);
      head.writeUInt16LE(72, 2);
      head.writeUInt32LE(page.length, 4);
      return { header: { status }, body: Buffer.concat([head, page]) };
    };
    const send = async (_command: number, request: Buffer) => {
      const patternLength = request.readUInt16LE(26);
      if (patternLength === 0) return reply(0xc0000033);
      const page = pages.shift();
      return page ? reply(0, page) : reply(0x80000006);
    };
    const open: InternalOpen = {
      meta: { endOfFile: 0n },
      fileId: Buffer.alloc(16),
      tree: {
        treeId: 1,
        encryptRequired: false,
        session: { sessionId: 1n, makeSigning: () => undefined },
        conn: { send },
      },
      close: async () => undefined,
    };
    expect(await readDirectory(open)).toEqual([
      { name: 'extra', isDirectory: true, size: 0 },
      { name: 'uno.pkg', isDirectory: false, size: 5e9 },
    ]);
  });

  it('no lee por adelantado más que su ventana si el consumidor se detiene', async () => {
    let requested = 0;
    const huge: SmbFile = {
      size: 80 * 1024 ** 3,
      modifiedAt: null,
      read: async (_offset, length) => {
        requested += length;
        return Buffer.alloc(length);
      },
      close: async () => undefined,
    };
    const chunks = readChunks(huge, { start: 0, end: huge.size - 1 });
    await chunks.next();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(requested).toBeLessThanOrEqual(512 * 1024);
    await chunks.return(undefined);
  });
});

describe('Biblioteca local', () => {
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'vault5-'));
    await mkdir(join(root, 'biblioteca/juegos/extra'), { recursive: true });
    for (const [path, data] of Object.entries(files)) {
      await writeFile(join(root, 'biblioteca', path), data);
    }
    await mkdir(join(root, 'fuera'));
    await writeFile(join(root, 'fuera/secreto.pkg'), 'x');
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  const provider = (path = 'juegos') => new LocalProvider({ path }, join(root, 'biblioteca'));

  behavesLikeASource(() => provider());
  listsFolders(() => provider());

  it('no sigue enlaces que salen de la biblioteca', async () => {
    // `junction` permite crear el enlace en Windows sin permisos de administrador.
    await symlink(join(root, 'fuera'), join(root, 'biblioteca/enlace'), 'junction');
    await expect(provider('').stat('enlace/secreto.pkg')).rejects.toMatchObject({
      code: 'INVALID_PATH',
    });
  });
});
