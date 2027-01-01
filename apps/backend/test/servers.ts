/** Servidores mínimos en memoria: las pruebas hablan el protocolo real, sin red ni Docker. */
import { generateKeyPairSync } from 'node:crypto';
import { createServer as createHttpServer, type RequestListener } from 'node:http';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import ssh2 from 'ssh2';

export interface TestServer {
  port: number;
  /** Conexiones recibidas desde el principio y las que siguen abiertas. */
  connections(): { total: number; open: number };
  /** Las corta todas, como si se reiniciara el NAS. */
  disconnect(): void;
  close(): Promise<void>;
}

export type Files = Record<string, Buffer>;

export const USER = 'vault';
export const PASSWORD = 'secreto';
const MODIFIED = new Date('2026-03-04T05:06:07Z');

/** Contenido no periódico respecto a los bloques, para detectar trozos desordenados. */
export function sampleData(size: number): Buffer {
  const data = Buffer.alloc(size);
  for (let index = 0; index < size; index += 1)
    data[index] = (index * 31 + (index >> 8) * 7) & 0xff;
  return data;
}

async function listen(server: Server, sockets: Set<Socket>): Promise<TestServer> {
  const main = new Set<Socket>();
  let total = 0;
  server.on('connection', (socket: Socket) => {
    total += 1;
    main.add(socket);
    socket.once('close', () => main.delete(socket));
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.once('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    connections: () => ({ total, open: main.size }),
    disconnect: () => main.forEach((socket) => socket.destroy()),
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

export function startHttp(handler: RequestListener): Promise<TestServer> {
  return listen(createHttpServer(handler), new Set());
}

/** Hijos directos de una carpeta, deducidos de las rutas de los ficheros. */
function children(files: Files, folder: string): { name: string; size: number | null }[] {
  const prefix = folder === '/' || folder === '' ? '' : `${folder.replace(/^\/|\/$/g, '')}/`;
  const found = new Map<string, number | null>();
  for (const [path, data] of Object.entries(files)) {
    if (!path.startsWith(prefix)) continue;
    const [name = '', ...rest] = path.slice(prefix.length).split('/');
    found.set(name, rest.length > 0 ? null : data.length);
  }
  return [...found].map(([name, size]) => ({ name, size }));
}

export function startFtp(files: Files): Promise<TestServer> {
  const sockets = new Set<Socket>();
  const server = createServer((control) => {
    const reply = (line: string) => control.write(`${line}\r\n`);
    let data: Promise<Socket> | null = null;
    let offset = 0;
    let user = '';
    let buffered = '';

    const transfer = async (payload: Buffer) => {
      const socket = await data;
      reply('150 Abriendo conexión de datos');
      socket?.end(payload, () => {
        if (!control.destroyed) reply('226 Completado');
      });
    };

    const handle = (command: string, argument: string) => {
      const file = files[argument.replace(/^\//, '')];
      switch (command) {
        case 'USER':
          user = argument;
          return reply('331 Falta la contraseña');
        case 'PASS':
          return reply(user === USER && argument === PASSWORD ? '230 Dentro' : '530 No');
        case 'FEAT':
          return reply(
            '211-Extensiones\r\n MLST type*;size*;modify*;\r\n SIZE\r\n MDTM\r\n211 Fin',
          );
        case 'EPSV': {
          const passive = createServer();
          data = new Promise((resolve) => {
            passive.once('connection', (socket) => {
              sockets.add(socket);
              socket.on('error', () => undefined);
              passive.close();
              resolve(socket);
            });
          });
          passive.listen(0, '127.0.0.1', () =>
            reply(`229 Entrando (|||${(passive.address() as AddressInfo).port}|)`),
          );
          return;
        }
        case 'REST':
          offset = Number(argument);
          return reply('350 De acuerdo');
        case 'SIZE':
          return reply(file ? `213 ${file.length}` : '550 No existe');
        case 'MDTM':
          return reply(file ? '213 20260304050607' : '550 No existe');
        case 'MLSD': {
          const lines = children(files, argument).map(({ name, size }) =>
            size === null
              ? `type=dir;modify=20260304050607; ${name}`
              : `type=file;size=${size};modify=20260304050607; ${name}`,
          );
          return void transfer(Buffer.from(`${lines.join('\r\n')}\r\n`));
        }
        case 'RETR': {
          if (!file) return reply('550 No existe');
          const start = offset;
          offset = 0;
          return void transfer(file.subarray(start));
        }
        case 'QUIT':
          reply('221 Adiós');
          return control.end();
        default:
          return reply('200 De acuerdo');
      }
    };

    control.on('data', (chunk) => {
      buffered += chunk.toString('utf8');
      const lines = buffered.split('\r\n');
      buffered = lines.pop() ?? '';
      for (const line of lines) {
        const [, command = '', argument = ''] = /^(\S+) ?(.*)$/.exec(line) ?? [];
        handle(command.toUpperCase(), argument);
      }
    });
    reply('220 Servidor de pruebas');
  });
  return listen(server, sockets);
}

export async function startSftp(files: Files): Promise<TestServer> {
  const { OPEN_MODE, STATUS_CODE } = ssh2.utils.sftp;
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  });
  const seconds = MODIFIED.getTime() / 1000;
  const attributes = (size: number | null) => ({
    mode: size === null ? 0o040755 : 0o100644,
    size: size ?? 0,
    uid: 0,
    gid: 0,
    atime: seconds,
    mtime: seconds,
  });
  const clean = (path: string) => path.replace(/^\.?\/?/, '');

  const clients = new Set<ssh2.Connection>();
  let total = 0;
  const server = new ssh2.Server({ hostKeys: [privateKey] }, (client) => {
    total += 1;
    clients.add(client);
    client.on('error', () => undefined);
    client.on('close', () => clients.delete(client));
    client.on('authentication', (context) => {
      if (
        context.method === 'password' &&
        context.username === USER &&
        context.password === PASSWORD
      ) {
        context.accept();
      } else context.reject(['password']);
    });
    client.on('session', (accept) => {
      accept().on('sftp', (acceptSftp) => {
        const sftp = acceptSftp();
        const handles = new Map<number, { path: string; listed: boolean }>();
        let next = 0;
        const open = (path: string) => {
          const handle = Buffer.alloc(4);
          handle.writeUInt32BE((next += 1));
          handles.set(next, { path, listed: false });
          return handle;
        };
        const stat = (id: number, path: string) => {
          const file = files[clean(path)];
          if (file) sftp.attrs(id, attributes(file.length));
          else sftp.status(id, STATUS_CODE.NO_SUCH_FILE);
        };
        sftp.on('STAT', stat);
        sftp.on('LSTAT', stat);
        sftp.on('OPEN', (id, path, flags) => {
          if (!files[clean(path)] || !(flags & OPEN_MODE.READ)) {
            return void sftp.status(id, STATUS_CODE.NO_SUCH_FILE);
          }
          sftp.handle(id, open(clean(path)));
        });
        sftp.on('FSTAT', (id, handle) =>
          stat(id, handles.get(handle.readUInt32BE())?.path ?? 'no existe'),
        );
        sftp.on('READ', (id, handle, start, length) => {
          const file = files[handles.get(handle.readUInt32BE())?.path ?? ''];
          if (!file || start >= file.length) return void sftp.status(id, STATUS_CODE.EOF);
          sftp.data(id, file.subarray(start, start + length));
        });
        sftp.on('OPENDIR', (id, path) => sftp.handle(id, open(clean(path))));
        sftp.on('READDIR', (id, handle) => {
          const folder = handles.get(handle.readUInt32BE());
          if (!folder || folder.listed) return void sftp.status(id, STATUS_CODE.EOF);
          folder.listed = true;
          sftp.name(
            id,
            children(files, folder.path).map(({ name, size }) => ({
              filename: name,
              longname: name,
              attrs: attributes(size),
            })) as ssh2.FileEntry[],
          );
        });
        sftp.on('CLOSE', (id) => sftp.status(id, STATUS_CODE.OK));
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    connections: () => ({ total, open: clients.size }),
    disconnect: () => clients.forEach((client) => client.end()),
    close: () =>
      new Promise((resolve) => {
        for (const client of clients) client.end();
        server.close(() => resolve());
      }),
  };
}
