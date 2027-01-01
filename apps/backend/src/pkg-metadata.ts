/**
 * Metadatos de un paquete: los lee de la cabecera cuando el formato es conocido y, si no, los
 * deduce del nombre del fichero. Los de PS4 son un contenedor `\x7FCNT`; los de PS5 empiezan por
 * `\x7FFIH` y llevan dentro otro contenedor igual, en la posición que indican en 0x58.
 *
 * Solo se consultan entradas públicas (`param.sfo`, `param.json`, `icon0.png`, `pic1.png` y
 * `pic0.png`), que van sin cifrar.
 */
import type { AddonKind, Platform } from '@vault5/contracts';

export type ReadAt = (offset: number, length: number) => Promise<Buffer>;

export type PackageKind = 'game' | AddonKind;

export interface PackageMetadata {
  kind: PackageKind;
  title: string;
  titleId: string | null;
  contentId: string | null;
  version: string | null;
  platform: Platform;
  /** Edad recomendada, o null si no la dice. */
  minAge: number | null;
  /** Versión del sistema que pide, o null si no la dice. */
  minFirmware: string | null;
  icon: Buffer | null;
  /** Imagen apaisada que la consola pone de fondo. */
  backdrop: Buffer | null;
}

interface ImageSize {
  width: number;
  height: number;
}

const HEADER_BYTES = 0x80;
const ENTRY_BYTES = 32;
const MAX_ENTRIES = 4096;
const CNT_MAGIC = 0x7f434e54;
const FIH_MAGIC = 0x7f464948;
/** Contenido adicional con y sin datos, primero los de PS4 y después los de PS5. */
const DLC_TYPES = [0x1b, 0x1c, 0x21, 0x22];
/** Primera actualización y siguientes, en las marcas de contenido. */
const UPDATE_FLAGS = 0x40100000;
const DLC_WORD = /\bdlc\b/i;
const UPDATE_WORD = /\b(update|upd|patch|parche|actualizaci[oó]n)\b/i;
const PARAM_SFO = 0x1000;
const PARAM_JSON = 0x2000;
const ICON0_PNG = 0x1200;
const PIC1_PNG = 0x1006;
const PIC0_PNG = 0x1220;
const MAX_PARAM_BYTES = 256 * 1024;

/** Límites de las imágenes en la consola, según docs/IMAGES.md de ps5-react. */
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 5_000_000;

const TITLE_ID = /(?:CUSA|PPSA|PCAS|PCJS|PLAS|PLJS|NPXS)\d{5}/i;

export function platformOf(titleId: string | null): Platform {
  return titleId?.startsWith('PPSA') ? 'ps5' : 'ps4';
}

export function metadataFromFileName(fileName: string): PackageMetadata {
  const base = fileName.replace(/\.f?pkg$/i, '');
  const titleId = TITLE_ID.exec(base)?.[0].toUpperCase() ?? null;
  const version =
    /(?:^|[^a-z0-9])v?(\d{1,2}\.\d{2,3}(?:\.\d{3})?)(?![\d.])/i.exec(base)?.[1] ?? null;
  const words = base.replace(/_/g, ' ');
  const kind = DLC_WORD.test(words) ? 'dlc' : UPDATE_WORD.test(words) ? 'update' : 'game';
  const text = base
    .replace(/[[(][^\])]*[\])]/g, ' ')
    .replace(new RegExp(TITLE_ID, 'gi'), ' ')
    .replace(/(^|[^a-z0-9])v?\d{1,2}\.\d{2,3}(\.\d{3})?(?![\d.])/gi, ' ')
    .replace(/[._]+/g, ' ')
    .replace(/\s+-\s+(?=-|$)|^[\s-]+|[\s-]+$/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // El tipo ya se muestra aparte: no hace falta repetirlo en el título.
  const short = text.replace(kind === 'dlc' ? DLC_WORD : UPDATE_WORD, ' ').replace(/\s+/g, ' ');
  const title = kind === 'game' ? text : short.trim() || text;
  return {
    kind,
    title: title || base,
    titleId,
    contentId: null,
    version,
    platform: platformOf(titleId),
    minAge: null,
    minFirmware: null,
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
    if (keyEnd < 0 || dataStart + length > sfo.length) continue;
    const key = sfo.toString('latin1', keyStart, keyEnd);
    // 0x0404 es un entero; 0x0204 y 0x0004, texto.
    if (format === 0x0404 && length === 4) values.set(key, String(sfo.readUInt32LE(dataStart)));
    if (format !== 0x0204 && format !== 0x0004) continue;
    const text = sfo.toString('utf8', dataStart, dataStart + length).replace(/\0.*$/s, '');
    values.set(key, text.trim());
  }
  return values;
}

/** Lo que un paquete o una carpeta dicen de sí mismos. */
export interface ParamMetadata {
  title: string | null;
  titleId: string | null;
  contentId: string | null;
  version: string | null;
  minAge: number | null;
  minFirmware: string | null;
}

const CONTENT_ID = /^[A-Z]{2}\d{4}-[A-Z]{4}\d{5}_00-[A-Z0-9]{16}$/;
const matching = (value: unknown, pattern: RegExp) =>
  typeof value === 'string' && pattern.test(value) ? value : null;
const WHOLE_TITLE_ID = /^[A-Z]{4}\d{5}$/;

/** De `0x1040000000000000` a «10.40»: cada cifra hexadecimal es una decimal. El cero no pide nada. */
function requiredFirmware(value: unknown): string | null {
  if (typeof value !== 'string' || !/^0x[0-9a-f]{1,16}$/i.test(value)) return null;
  const digits = value.slice(2).padStart(16, '0').slice(0, 4);
  return /^\d{4}$/.test(digits) && digits !== '0000'
    ? `${Number(digits.slice(0, 2))}.${digits.slice(2)}`
    : null;
}

/** Edades de PEGI para los niveles de control parental de PS4. El 0 y el 1 no dicen nada. */
const PARENTAL_AGES = [null, null, 3, 7, 10, 12, 14, 16, 16, 18, 18, 18];

export function paramSfoMetadata(data: Buffer): ParamMetadata {
  const sfo = parseSfo(data);
  return {
    title: sfo.get('TITLE') || null,
    titleId: matching(sfo.get('TITLE_ID'), WHOLE_TITLE_ID),
    contentId: matching(sfo.get('CONTENT_ID'), CONTENT_ID),
    version: sfo.get('APP_VER') || sfo.get('VERSION') || null,
    minAge: PARENTAL_AGES[Number(sfo.get('PARENTAL_LEVEL'))] ?? null,
    // El que lleva es de PS4, y no se puede comparar con el de una PS5.
    minFirmware: null,
  };
}

/** `param.json` de PS5. */
export function paramJsonMetadata(data: Buffer): ParamMetadata {
  try {
    const param = JSON.parse(data.toString('utf8').replace(/\0+$/, '')) as {
      titleId?: unknown;
      contentId?: unknown;
      contentVersion?: unknown;
      requiredSystemSoftwareVersion?: unknown;
      ageLevel?: Record<string, unknown>;
      localizedParameters?: Record<string, unknown>;
    };
    const { defaultLanguage, ...languages } = param.localizedParameters ?? {};
    const names = [languages['es-ES'], languages[String(defaultLanguage)], languages['en-US']]
      .map((language) => (language as { titleName?: unknown } | undefined)?.titleName)
      .filter((name): name is string => typeof name === 'string' && name.trim() !== '');
    // En España se usan las edades de PEGI, como en casi toda Europa.
    const age = param.ageLevel?.ES ?? param.ageLevel?.default;
    return {
      title: names[0]?.trim() ?? null,
      titleId: matching(param.titleId, WHOLE_TITLE_ID),
      contentId: matching(param.contentId, CONTENT_ID),
      version: typeof param.contentVersion === 'string' ? param.contentVersion : null,
      minAge: typeof age === 'number' && age > 0 && age <= 21 ? Math.min(18, age) : null,
      minFirmware: requiredFirmware(param.requiredSystemSoftwareVersion),
    };
  } catch {
    return {
      ...{ title: null, titleId: null, contentId: null, version: null },
      ...{ minAge: null, minFirmware: null },
    };
  }
}

export async function readPackageMetadata(
  fileName: string,
  fileSize: number,
  readFile: ReadAt,
): Promise<PackageMetadata> {
  const fallback = metadataFromFileName(fileName);
  if (fileSize < HEADER_BYTES) return fallback;
  let header = await readFile(0, HEADER_BYTES);
  let base = 0;
  if (header.length === HEADER_BYTES && header.readUInt32BE(0) === FIH_MAGIC) {
    base = Number(header.readBigUInt64LE(0x58));
    if (base + HEADER_BYTES > fileSize) return fallback;
    header = await readFile(base, HEADER_BYTES);
  }
  if (header.length < HEADER_BYTES || header.readUInt32BE(0) !== CNT_MAGIC) return fallback;
  const size = fileSize - base;
  const readAt: ReadAt = (offset, length) => readFile(base + offset, length);

  const contentId = header.toString('latin1', 0x40, 0x64).replace(/\0.*$/s, '');
  const validContentId = CONTENT_ID.test(contentId);
  const titleId = validContentId ? contentId.slice(7, 16) : fallback.titleId;
  const result: PackageMetadata = {
    ...fallback,
    contentId: validContentId ? contentId : null,
    titleId,
    platform: platformOf(titleId),
    kind: DLC_TYPES.includes(header.readUInt32BE(0x74))
      ? 'dlc'
      : (header.readUInt32BE(0x78) & UPDATE_FLAGS) !== 0
        ? 'update'
        : fallback.kind,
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

  const sfoBytes = await readEntry(PARAM_SFO, MAX_PARAM_BYTES);
  if (sfoBytes) {
    const { title, version, minAge } = paramSfoMetadata(sfoBytes);
    result.title = title ?? result.title;
    result.version = version ?? result.version;
    result.minAge = minAge;
    // Lo dice el propio paquete, así que manda sobre las marcas y el nombre.
    const category = parseSfo(sfoBytes).get('CATEGORY') ?? '';
    if (category.startsWith('gd')) result.kind = 'game';
    else if (category.startsWith('gp')) result.kind = 'update';
    else if (category === 'ac') result.kind = 'dlc';
  } else {
    const json = await readEntry(PARAM_JSON, MAX_PARAM_BYTES);
    if (json) {
      const { title, version, minAge, minFirmware } = paramJsonMetadata(json);
      result.minAge = minAge;
      result.minFirmware = minFirmware;
      result.title = title ?? result.title;
      result.version = version ?? result.version;
    }
  }
  const readImage = async (wanted: number): Promise<Buffer | null> => {
    const image = await readEntry(wanted, MAX_IMAGE_BYTES);
    return image && consoleImageMime(image) !== null ? image : null;
  };
  result.icon = await readImage(ICON0_PNG);
  result.backdrop = (await readImage(PIC1_PNG)) ?? (await readImage(PIC0_PNG));
  return result;
}

function jpegSize(data: Buffer): ImageSize | null {
  for (let at = 2; at + 9 < data.length && data[at] === 0xff;) {
    const marker = data[at + 1] as number;
    // SOF0 a SOF15, salvo las tablas DHT, JPG y DAC, que comparten el rango.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { width: data.readUInt16BE(at + 7), height: data.readUInt16BE(at + 5) };
    }
    at += 2 + data.readUInt16BE(at + 2);
  }
  return null;
}

const isPng = (data: Buffer) => data.readUInt32BE(0) === 0x89504e47;

/** Tamaño de un PNG o un JPEG de al menos 24 bytes, o null si no se encuentra. */
function imageSize(data: Buffer): ImageSize | null {
  return isPng(data)
    ? { width: data.readUInt32BE(16), height: data.readUInt32BE(20) }
    : jpegSize(data);
}

/** Ancho entre alto de una imagen guardada, o null si no se sabe. */
export function imageRatio(image: Uint8Array): number | null {
  const data = Buffer.from(image.buffer, image.byteOffset, image.byteLength);
  const size = data.length < 24 ? null : imageSize(data);
  return size && size.width > 0 && size.height > 0 ? size.width / size.height : null;
}

/**
 * Tipo real de una imagen que la consola sabe dibujar, o null. Se mira el contenido, no lo que diga
 * el cliente: solo PNG y JPEG, y dentro de los límites de ps5-react.
 */
export function consoleImageMime(data: Buffer): 'image/png' | 'image/jpeg' | null {
  if (data.length < 24 || data.length > MAX_IMAGE_BYTES) return null;
  const png = isPng(data);
  if (!png && data.readUInt32BE(0) >>> 8 !== 0xffd8ff) return null;
  const { width, height } = imageSize(data) ?? { width: 0, height: 0 };
  const pixels = width * height;
  if (pixels === 0 || pixels > MAX_IMAGE_PIXELS) return null;
  return png ? 'image/png' : 'image/jpeg';
}
