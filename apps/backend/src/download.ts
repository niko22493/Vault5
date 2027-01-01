import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import type { Readable } from 'node:stream';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { GameFile } from '@vault5/contracts';
import { ApiError } from './errors.ts';
import type { Library } from './library.ts';
import type { ByteRange, SourceStat } from './providers/types.ts';
import type { PackageFile } from './store.ts';
import { t } from './i18n.ts';

/**
 * Interpreta `Range`. Devuelve null si hay que enviar el fichero completo, que es
 * lo que indica el RFC 9110 para rangos múltiples o con una sintaxis desconocida.
 */
export function parseRange(header: string | undefined, size: number): ByteRange | 'invalid' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!match || (match[1] === '' && match[2] === '')) return null;
  if (match[1] === '') {
    const suffix = Number(match[2]);
    if (suffix === 0 || size === 0) return 'invalid';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  if (match[2] !== '' && Number(match[2]) < start) return null;
  return start >= size ? 'invalid' : { start, end };
}

function etagOf(file: PackageFile, stat: SourceStat): string {
  const identity = JSON.stringify([file.id, file.path, stat.size, stat.modifiedAt, stat.etag]);
  return `"${createHash('sha256').update(identity).digest('hex').slice(0, 32)}"`;
}

interface Content {
  fileName: string;
  /** Para lo que se ve en vez de guardarse. */
  contentType?: string;
  /** null si el origen no lo informa. */
  size: number | null;
  rangeable: boolean;
  etag: string;
  /** Solo para el instalador de la consola, que pide una respuesta que se pueda guardar en caché. */
  lastModified?: string;
  open(range: ByteRange | null): Readable | Promise<Readable>;
}

/** Envía un fichero grande, entero o por partes, para que la consola pueda reanudar. */
export async function sendContent(
  { fileName, contentType, size, rangeable, etag, lastModified, open }: Content,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  reply.headers({
    etag,
    'content-type': contentType ?? 'application/octet-stream',
    'content-disposition': `${contentType === undefined ? 'attachment' : 'inline'}; filename="${fileName.replace(/[^\w.-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    'accept-ranges': rangeable && size !== null ? 'bytes' : 'none',
    // Un proxy inverso no debe guardar en disco paquetes de decenas de GB.
    ...(lastModified === undefined
      ? { 'cache-control': 'private, no-store' }
      : { 'cache-control': 'private', 'last-modified': lastModified }),
    'x-accel-buffering': 'no',
  });

  let range: ByteRange | null = null;
  if (rangeable && size !== null) {
    const ifRange = request.headers['if-range'];
    // Si el fichero cambió desde la primera parte, reanudar mezclaría dos versiones.
    if (ifRange === undefined || ifRange === etag || ifRange === lastModified) {
      const parsed = parseRange(request.headers.range, size);
      if (parsed === 'invalid') {
        reply.header('content-range', `bytes */${size}`);
        throw new ApiError(416, 'RANGE_NOT_SATISFIABLE', t`El rango solicitado no existe.`);
      }
      range = parsed;
    }
  }

  if (range) {
    reply.code(206).header('content-range', `bytes ${range.start}-${range.end}/${size}`);
  }
  const length = range ? range.end - range.start + 1 : size;
  if (length !== null) reply.header('content-length', length);
  if (request.method === 'HEAD' || length === 0) return reply.send();

  const stream = await open(range);
  // Si la consola cancela, se corta también la lectura en el origen.
  reply.raw.once('close', () => stream.destroy());
  return reply.send(stream);
}

/** Un fichero de la carpeta de un juego. Su tamaño ya se conoce: preguntarlo miles de veces es lento. */
export function sendFolderFile(
  library: Library,
  game: PackageFile,
  { path, sizeBytes }: GameFile,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  const file = { ...game, path: `${game.path}/${path}` };
  const stat = { size: sizeBytes, modifiedAt: null, etag: null, rangeable: true };
  return sendContent(
    {
      fileName: posix.basename(path),
      size: sizeBytes,
      rangeable: true,
      etag: etagOf(file, stat),
      open: (range) => library.providerOf(file).open(file.path, range ?? undefined),
    },
    request,
    reply,
  );
}

export async function sendPackage(
  library: Library,
  file: PackageFile,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  const stat = await library.stat(file);
  return sendContent(
    {
      fileName: posix.basename(file.path),
      size: stat.size,
      rangeable: stat.rangeable,
      etag: etagOf(file, stat),
      open: (range) => library.providerOf(file).open(file.path, range ?? undefined),
    },
    request,
    reply,
  );
}

/** Fecha fija para los orígenes que no informan de ella: solo importa que no cambie. */
const UNKNOWN_DATE = Date.UTC(2025, 0, 1);

/** Como `sendPackage`, para el instalador de la consola: descarga por trozos y solo así funciona. */
export async function sendLivePackage(
  library: Library,
  file: PackageFile,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  const stat = await library.stat(file);
  if (!stat.rangeable || stat.size === null) {
    throw new ApiError(
      409,
      'NOT_RANGEABLE',
      t`El origen no permite instalar mientras se descarga.`,
    );
  }
  return sendContent(
    {
      fileName: posix.basename(file.path),
      size: stat.size,
      rangeable: true,
      etag: etagOf(file, stat),
      lastModified: new Date(stat.modifiedAt ?? UNKNOWN_DATE).toUTCString(),
      open: (range) => library.providerOf(file).open(file.path, range ?? undefined),
    },
    request,
    reply,
  );
}
