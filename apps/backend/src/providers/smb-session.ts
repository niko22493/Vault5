/**
 * Lectura posicional sobre `smb3-client`.
 *
 * La librería resuelve negociación, NTLMv2, firma y cifrado, pero su
 * `createReadStream` público no admite rangos y no respeta la contrapresión: lee
 * el fichero entero a memoria aunque el consumidor vaya lento, algo inviable con
 * paquetes de decenas de GB. Su `readdir` tampoco funciona con Samba (ver
 * `readDirectory`). Por eso se usan aquí sus piezas internas.
 *
 * Dependen de la estructura interna del paquete: la versión está fijada sin `^`
 * en package.json. Antes de subirla, ejecuta la prueba de integración con Samba.
 */
import { Client, SmbError } from 'smb3-client';

export interface SmbFile {
  size: number;
  modifiedAt: number | null;
  read(offset: number, length: number): Promise<Buffer>;
  close(): Promise<void>;
}

export interface SmbEntry {
  name: string;
  isDirectory: boolean;
  size: number;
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

export interface InternalOpen {
  meta: { endOfFile: bigint };
  fileId: Buffer;
  tree: {
    treeId: number;
    encryptRequired: boolean;
    session: { sessionId: bigint; makeSigning(): unknown };
    conn: {
      send(
        command: number,
        body: Buffer,
        options: object,
      ): Promise<{ header: { status: number }; body: Buffer }>;
    };
  };
  close(): Promise<void>;
}
interface OpenModule {
  Open: { create(tree: unknown, request: object): Promise<InternalOpen> };
}
interface ReadModule {
  readAt(open: InternalOpen, offset: bigint, length: number): Promise<Buffer>;
}
interface DirectoryModule {
  encodeQueryDirectoryRequest(request: object): Buffer;
  decodeQueryDirectoryResponse(body: Buffer): Buffer;
  parseFileIdBothDirectoryInformation(
    page: Buffer,
  ): { fileName: string; endOfFile: bigint; fileAttributes: number }[];
}
interface ClientInternals {
  treeFor(share: string): Promise<unknown>;
}

async function loadInternal<T>(path: string): Promise<T> {
  const url = new URL(path, import.meta.resolve('smb3-client'));
  return (await import(url.href)) as T;
}

/** Valores de MS-SMB2 §2.2.33, MS-FSCC §2.4 y §2.6, y MS-ERREF. */
const QUERY_DIRECTORY = 0x0e;
const ID_BOTH_DIRECTORY_INFORMATION = 37;
const RESTART_SCANS = 1;
const DIRECTORY_ATTRIBUTE = 0x10;
const NO_MORE_FILES = 0x80000006;

/**
 * Lista una carpeta página a página. `smb3-client` deja vacío el patrón de búsqueda
 * a partir de la segunda, y Samba lo rechaza con STATUS_OBJECT_NAME_INVALID. Como
 * toda carpeta necesita al menos dos peticiones, no se podía listar ninguna.
 */
export async function readDirectory(open: InternalOpen): Promise<SmbEntry[]> {
  const wire = await loadInternal<DirectoryModule>('./wire/structs/queryDirectory.js');
  const { tree } = open;
  const entries: SmbEntry[] = [];
  for (let flags = RESTART_SCANS; ; flags = 0) {
    const request = wire.encodeQueryDirectoryRequest({
      fileInformationClass: ID_BOTH_DIRECTORY_INFORMATION,
      flags,
      fileIndex: 0,
      fileId: open.fileId,
      searchPattern: '*',
      outputBufferLength: 65_536,
    });
    const signing = tree.session.makeSigning();
    const { header, body } = await tree.conn.send(QUERY_DIRECTORY, request, {
      sessionId: tree.session.sessionId,
      treeId: tree.treeId,
      ...(signing === undefined ? {} : { signing }),
      encrypt: tree.encryptRequired,
      creditCharge: 1,
    });
    if (header.status === NO_MORE_FILES) return entries;
    if (header.status !== 0) {
      throw new SmbError({ status: header.status, message: 'No se pudo listar la carpeta' });
    }
    const page = wire.parseFileIdBothDirectoryInformation(wire.decodeQueryDirectoryResponse(body));
    if (page.length === 0) return entries;
    for (const { fileName, endOfFile, fileAttributes } of page) {
      if (fileName === '.' || fileName === '..') continue;
      entries.push({
        name: fileName,
        isDirectory: (fileAttributes & DIRECTORY_ATTRIBUTE) !== 0,
        size: Number(endOfFile),
      });
    }
  }
}

/** Valores de MS-SMB2 §2.2.13: abrir solo para lectura sin bloquear a otros. */
const READ_ONLY_OPEN = {
  desiredAccess: 0x1 | 0x80, // FILE_READ_DATA | FILE_READ_ATTRIBUTES
  shareAccess: 0x1 | 0x2 | 0x4, // READ | WRITE | DELETE
  createDisposition: 1, // FILE_OPEN
  fileAttributes: 0,
};
const DIRECTORY_FILE = 0x1;
const NON_DIRECTORY_FILE = 0x40;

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
  const openPath = async (path: string, createOptions: number) =>
    Open.create(await (client as unknown as ClientInternals).treeFor(share), {
      ...READ_ONLY_OPEN,
      createOptions,
      filename: path.replaceAll('/', '\\'),
    });
  const full = (path: string) => (path === '' ? share : `${share}/${path}`);

  return {
    async list(path) {
      const folder = await openPath(path, DIRECTORY_FILE);
      try {
        return await readDirectory(folder);
      } finally {
        await folder.close().catch(() => undefined);
      }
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
      const open = await openPath(path, NON_DIRECTORY_FILE);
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
