/**
 * Lectura posicional sobre `smb3-client`.
 *
 * La librería resuelve negociación, NTLMv2, firma y cifrado, pero su
 * `createReadStream` público no admite rangos y no respeta la contrapresión: lee
 * el fichero entero a memoria aunque el consumidor vaya lento, algo inviable con
 * paquetes de decenas de GB. Por eso se usan aquí sus piezas internas `Open` y
 * `readAt`.
 *
 * Dependen de la estructura interna del paquete: la versión está fijada sin `^`
 * en package.json. Antes de subirla, ejecuta la prueba de integración con Samba.
 */
import { Client } from 'smb3-client';

export interface SmbFile {
  size: number;
  modifiedAt: number | null;
  read(offset: number, length: number): Promise<Buffer>;
  close(): Promise<void>;
}

export interface SmbEntry {
  name: string;
  isDirectory: boolean;
}

export interface SmbSession {
  list(path: string): Promise<SmbEntry[]>;
  stat(path: string): Promise<{ size: number; modifiedAt: number; isDirectory: boolean }>;
  openFile(path: string): Promise<SmbFile>;
  close(): Promise<void>;
}

export interface SmbConnection {
  host: string;
  port: number;
  share: string;
  domain: string;
  username: string;
  password: string;
  encryption: 'if-offered' | 'required';
}

interface InternalOpen {
  meta: { endOfFile: bigint };
  close(): Promise<void>;
}
interface OpenModule {
  Open: { create(tree: unknown, request: object): Promise<InternalOpen> };
}
interface ReadModule {
  readAt(open: InternalOpen, offset: bigint, length: number): Promise<Buffer>;
}
interface ClientInternals {
  treeFor(share: string): Promise<unknown>;
}

async function loadInternal<T>(path: string): Promise<T> {
  const url = new URL(path, import.meta.resolve('smb3-client'));
  return (await import(url.href)) as T;
}

/** Valores de MS-SMB2 §2.2.13: abrir solo para lectura sin bloquear a otros. */
const READ_ONLY_OPEN = {
  desiredAccess: 0x1 | 0x80, // FILE_READ_DATA | FILE_READ_ATTRIBUTES
  shareAccess: 0x1 | 0x2 | 0x4, // READ | WRITE | DELETE
  createDisposition: 1, // FILE_OPEN
  createOptions: 0x40, // FILE_NON_DIRECTORY_FILE
  fileAttributes: 0,
};

export async function connectSmb(connection: SmbConnection): Promise<SmbSession> {
  const { host, port, share, domain, username, password, encryption } = connection;
  const [{ Open }, { readAt }] = await Promise.all([
    loadInternal<OpenModule>('./open/open.js'),
    loadInternal<ReadModule>('./open/read.js'),
  ]);
  const client = new Client({ host, port, domain, username, password, encryption });
  const close = () => client.close().catch(() => undefined);
  try {
    await client.connect();
  } catch (error) {
    await close();
    throw error;
  }
  const full = (path: string) => (path === '' ? share : `${share}/${path}`);

  return {
    async list(path) {
      const entries = await client.readdir(full(path), { withFileTypes: true });
      return entries.map((entry) => ({ name: entry.name, isDirectory: entry.isDirectory() }));
    },
    async stat(path) {
      const stats = await client.stat(full(path));
      return {
        size: stats.size,
        modifiedAt: stats.mtime.getTime(),
        isDirectory: stats.isDirectory,
      };
    },
    async openFile(path) {
      const tree = await (client as unknown as ClientInternals).treeFor(share);
      const open = await Open.create(tree, {
        ...READ_ONLY_OPEN,
        filename: path.replaceAll('/', '\\'),
      });
      return {
        size: Number(open.meta.endOfFile),
        modifiedAt: null,
        read: (offset, length) => readAt(open, BigInt(offset), length),
        close: () => open.close(),
      };
    },
    close,
  };
}
