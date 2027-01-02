/** Ficheros del panel web: se comprimen una vez y el navegador solo descarga los que han cambiado. */
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { notFound } from './errors.ts';
import { IMAGE_HOST, VIDEO_HOST } from './store-media.ts';
import { t } from './i18n.ts';

const FOLDER = new URL('../panel/', import.meta.url);
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
};
/** Solo se sirve lo que había en la carpeta al arrancar: así la ruta no puede salir de ella. */
const FILES = new Map(
  readdirSync(FOLDER, { recursive: true, encoding: 'utf8' }).flatMap((name) => {
    const type = TYPES[extname(name)];
    return type === undefined ? [] : [[name.replaceAll('\\', '/'), type]];
  }),
);

interface PanelFile {
  etag: string;
  plain: Buffer;
  /** Ni brotli ni zstd: los navegadores solo los admiten por HTTPS, y lo normal es entrar por HTTP. */
  compressed: Buffer;
}

const compress = promisify(gzip);
const cache = new Map<string, { version: string; file: Promise<PanelFile> }>();

async function load(path: string): Promise<PanelFile> {
  const plain = await readFile(path);
  const digest = createHash('sha256').update(plain).digest('base64url').slice(0, 22);
  // Débil, porque vale tanto para el fichero comprimido como para el original.
  return { etag: `W/"${digest}"`, plain, compressed: await compress(plain, { level: 9 }) };
}

/** La fecha permite modificar el panel sin reiniciar el servidor. */
async function fileOf(name: string): Promise<PanelFile> {
  const path = fileURLToPath(new URL(name, FOLDER));
  const { mtimeMs, size } = await stat(path);
  const version = `${mtimeMs}-${size}`;
  const known = cache.get(name);
  if (known?.version === version) return known.file;
  const file = load(path);
  file.catch(() => cache.delete(name));
  cache.set(name, { version, file });
  return file;
}

const acceptsGzip = (header: string | string[] | undefined) =>
  /\bgzip\b(?!\s*;\s*q=0(\.0*)?\s*(,|$))/i.test(String(header ?? ''));

export async function sendPanelFile(
  name: string,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  const type = FILES.get(name);
  if (type === undefined) throw notFound(t`La página`);
  const { etag, plain, compressed } = await fileOf(name);
  reply.headers({
    // Se guarda, pero se pregunta siempre si ha cambiado: así una actualización se ve enseguida.
    'cache-control': 'no-cache',
    etag,
    vary: 'Accept-Encoding',
    'content-security-policy': `default-src 'self'; img-src 'self' blob: ${IMAGE_HOST}; media-src 'self' ${VIDEO_HOST}; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
    'referrer-policy': 'no-referrer',
  });
  const known = request.headers['if-none-match']?.split(',').map((value) => value.trim());
  if (known?.includes(etag)) return reply.code(304).send();
  reply.type(type);
  if (!acceptsGzip(request.headers['accept-encoding'])) return reply.send(plain);
  return reply.header('content-encoding', 'gzip').send(compressed);
}
