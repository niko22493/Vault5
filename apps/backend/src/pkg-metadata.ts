/**
 * Metadatos de un paquete: los lee de la cabecera cuando el formato es conocido
 * (contenedor `\x7FCNT` de PS4) y, si no, los deduce del nombre del fichero.
 *
 * Solo se consultan entradas públicas (`param.sfo`, `icon0.png`, `pic1.png` y
 * `pic0.png`), que van sin cifrar. Los paquetes de PS5 usan otro contenedor que no se interpreta aquí: su
 * título y versión salen del nombre y se corrigen desde el panel.
 */
import type { Platform } from '@vault5/contracts';

export type ReadAt = (offset: number, length: number) => Promise<Buffer>;

export interface PackageMetadata {
  title: string;
  titleId: string | null;
  contentId: string | null;
  version: string | null;
  platform: Platform;
  icon: Buffer | null;
  /** Imagen apaisada que la consola pone de fondo. */
  backdrop: Buffer | null;
}

const HEADER_BYTES = 0x80;
const ENTRY_BYTES = 32;
const MAX_ENTRIES = 4096;
const PARAM_SFO = 0x1000;
const ICON0_PNG = 0x1200;
const PIC1_PNG = 0x1006;
const PIC0_PNG = 0x1220;
const MAX_SFO_BYTES = 64 * 1024;

/** Límites de las imágenes en la consola, según docs/IMAGES.md de ps5-react. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 5_000_000;

const TITLE_ID = /(?:CUSA|PPSA|PCAS|PCJS|PLAS|PLJS|NPXS)\d{5}/i;

function platformOf(titleId: string | null): Platform {
  return titleId?.startsWith('PPSA') ? 'ps5' : 'ps4';
}

export function metadataFromFileName(fileName: string): PackageMetadata {
  const base = fileName.replace(/\.f?pkg$/i, '');
  const titleId = TITLE_ID.exec(base)?.[0].toUpperCase() ?? null;
  const version =
    /(?:^|[^a-z0-9])v?(\d{1,2}\.\d{2,3}(?:\.\d{3})?)(?![\d.])/i.exec(base)?.[1] ?? null;
  const title = base
    .replace(/[[(][^\])]*[\])]/g, ' ')
    .replace(new RegExp(TITLE_ID, 'gi'), ' ')
    .replace(/(^|[^a-z0-9])v?\d{1,2}\.\d{2,3}(\.\d{3})?(?![\d.])/gi, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\s+-\s+(?=-|$)|^[\s-]+|[\s-]+$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    title: title || base,
    titleId,
    contentId: null,
    version,
    platform: platformOf(titleId),
    icon: null,
    backdrop: null,
  };
}

export function parseSfo(sfo: Buffer): Map<string, string> {
  const values = new Map<string, string>();
  if (sfo.length < 0x14 || sfo.readUInt32BE(0) !== 0x00505346) return values;
  const keyTable = sfo.readUInt32LE(0x08);
  const dataTable = sfo.readUInt32LE(0x0c);
  const count = Math.min(sfo.readUInt32LE(0x10), 256);
  for (let index = 0; index < count; index += 1) {
    const entry = 0x14 + index * 16;
    if (entry + 16 > sfo.length) break;
    const keyStart = keyTable + sfo.readUInt16LE(entry);
    const format = sfo.readUInt16LE(entry + 2);
    const length = sfo.readUInt32LE(entry + 4);
    const dataStart = dataTable + sfo.readUInt32LE(entry + 12);
    const keyEnd = sfo.indexOf(0, keyStart);
    // 0x0204 y 0x0004 son texto; los enteros no interesan aquí.
    if ((format !== 0x0204 && format !== 0x0004) || keyEnd < 0) continue;
    if (dataStart + length > sfo.length) continue;
    const text = sfo.toString('utf8', dataStart, dataStart + length).replace(/\0.*$/s, '');
    values.set(sfo.toString('latin1', keyStart, keyEnd), text.trim());
  }
  return values;
}

export async function readPackageMetadata(
  fileName: string,
  size: number,
  readAt: ReadAt,
): Promise<PackageMetadata> {
  const fallback = metadataFromFileName(fileName);
  if (size < HEADER_BYTES) return fallback;
  const header = await readAt(0, HEADER_BYTES);
  if (header.length < HEADER_BYTES || header.readUInt32BE(0) !== 0x7f434e54) return fallback;

  const contentId = header.toString('latin1', 0x40, 0x64).replace(/\0.*$/s, '');
  const validContentId = /^[A-Z]{2}\d{4}-[A-Z]{4}\d{5}_00-[A-Z0-9]{16}$/.test(contentId);
  const titleId = validContentId ? contentId.slice(7, 16) : fallback.titleId;
  const result: PackageMetadata = {
    ...fallback,
    contentId: validContentId ? contentId : null,
    titleId,
    platform: platformOf(titleId),
  };

  const entryCount = Math.min(header.readUInt32BE(0x10), MAX_ENTRIES);
  const tableOffset = header.readUInt32BE(0x18);
  const tableBytes = entryCount * ENTRY_BYTES;
  if (tableBytes === 0 || tableOffset + tableBytes > size) return result;
  const table = await readAt(tableOffset, tableBytes);

  const readEntry = async (wanted: number, maxBytes: number): Promise<Buffer | null> => {
    for (let at = 0; at + ENTRY_BYTES <= table.length; at += ENTRY_BYTES) {
      if (table.readUInt32BE(at) !== wanted) continue;
      const offset = table.readUInt32BE(at + 16);
      const length = table.readUInt32BE(at + 20);
      if (length === 0 || length > maxBytes || offset + length > size) return null;
      return readAt(offset, length);
    }
    return null;
  };

  const sfoBytes = await readEntry(PARAM_SFO, MAX_SFO_BYTES);
  if (sfoBytes) {
    const sfo = parseSfo(sfoBytes);
    result.title = sfo.get('TITLE') || result.title;
    result.version = sfo.get('APP_VER') || sfo.get('VERSION') || result.version;
  }
  const readImage = async (wanted: number): Promise<Buffer | null> => {
    const image = await readEntry(wanted, MAX_IMAGE_BYTES);
    return image && consoleImageMime(image) !== null ? image : null;
  };
  result.icon = await readImage(ICON0_PNG);
  result.backdrop = (await readImage(PIC1_PNG)) ?? (await readImage(PIC0_PNG));
  return result;
}

function jpegPixels(data: Buffer): number {
  for (let at = 2; at + 9 < data.length && data[at] === 0xff;) {
    const marker = data[at + 1] as number;
    // SOF0 a SOF15, salvo las tablas DHT, JPG y DAC, que comparten el rango.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return data.readUInt16BE(at + 5) * data.readUInt16BE(at + 7);
    }
    at += 2 + data.readUInt16BE(at + 2);
  }
  return 0;
}

/**
 * Tipo real de una imagen que la consola sabe dibujar, o null. Se mira el contenido, no lo que diga
 * el cliente: solo PNG y JPEG, y dentro de los límites de ps5-react.
 */
export function consoleImageMime(data: Buffer): 'image/png' | 'image/jpeg' | null {
  if (data.length < 24 || data.length > MAX_IMAGE_BYTES) return null;
  const png = data.readUInt32BE(0) === 0x89504e47;
  if (!png && data.readUInt32BE(0) >>> 8 !== 0xffd8ff) return null;
  const pixels = png ? data.readUInt32BE(16) * data.readUInt32BE(20) : jpegPixels(data);
  if (pixels === 0 || pixels > MAX_IMAGE_PIXELS) return null;
  return png ? 'image/png' : 'image/jpeg';
}
