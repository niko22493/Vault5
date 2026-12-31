import { z } from 'zod';
import { MAX_IMAGE_BYTES, consoleImageMime } from './pkg-metadata.ts';
import type { ImageData } from './store.ts';
import { t, type Language } from './i18n.ts';

export interface GameInfo {
  title: string;
  description: string;
  genres: string[];
  developer: string | null;
  year: number | null;
  score: number | null;
  /** Edad recomendada. */
  minAge: number | null;
  cover: ImageData | null;
  backdrop: ImageData | null;
  screenshots: ImageData[];
}

/** Lo que se sabe de un juego del catálogo antes de buscar su ficha. */
export interface GameIdentity {
  title: string;
  titleId: string | null;
  contentId: string | null;
}

export interface GameInfoProvider {
  /** Busca por los ID del paquete y, si no, por título idéntico: mejor sin ficha que con la de otro. */
  find(game: GameIdentity, signal: AbortSignal): Promise<GameInfo | null>;
  /** Búsqueda pedida por el usuario: un título aproximado, un ID o la dirección de su página. */
  lookup(query: string, signal: AbortSignal): Promise<GameInfo | null>;
}

const STORE = 'https://store.playstation.com';
const API = `${STORE}/store/api/chihiro/00_09_000`;
const IMAGES = 'https://image.api.playstation.com';
const TIMEOUT_MS = 20_000;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_SCREENSHOTS = 6;
const MAX_DESCRIPTION = 600;
const COVER_WIDTH = 720;
const SCREENSHOT_WIDTH = 1280;
const BACKDROP_WIDTH = 1920;

interface Region {
  country: string;
  language: string;
}
const SPAIN: Region = { country: 'ES', language: 'es' };
const MEXICO: Region = { country: 'MX', language: 'es' };
const USA: Region = { country: 'US', language: 'en' };
const UK: Region = { country: 'GB', language: 'en' };
/** Dónde se busca para cada idioma, por orden: una tienda europea y una americana. */
const REGIONS: Record<Language, [Region, Region, ...Region[]]> = {
  es: [SPAIN, MEXICO, USA],
  en: [UK, USA],
};
/** Cada tienda solo conoce los juegos de su región, que es la primera letra del ID de contenido. */
const homeRegions = ([europe, america]: [Region, Region, ...Region[]]): Record<string, Region> => ({
  E: europe,
  U: america,
  J: { country: 'JP', language: 'ja' },
  H: { country: 'HK', language: 'en' },
});

const CONTENT_ID = /[A-Z]{2}\d{4}-[A-Z]{4}\d{5}_00-[A-Z0-9]{16}/;
const TITLE_ID = /^[A-Z]{4}\d{5}$/;

const productData = z.object({
  id: z.string().regex(CONTENT_ID),
  name: z.string(),
  container_type: z.literal('product'),
  top_category: z.string().nullish(),
  playable_platform: z.array(z.string()).nullish(),
  long_desc: z.string().nullish(),
  provider_name: z.string().nullish(),
  release_date: z.string().nullish(),
  images: z.array(z.object({ type: z.number(), url: z.string() })).nullish(),
  mediaList: z.object({ screenshots: z.array(z.object({ url: z.string() })).nullish() }).nullish(),
  metadata: z.object({ genre: z.object({ values: z.array(z.string()) }).nullish() }).nullish(),
  star_rating: z
    .object({ total: z.coerce.number().nullish(), score: z.coerce.number().nullish() })
    .nullish(),
});
type Product = z.infer<typeof productData>;
const searchResult = z.object({ links: z.array(z.unknown()).default([]) });

/** Lista de la que se descartan los elementos que no se entienden. */
const listOf = <T extends z.ZodType>(item: T) =>
  z
    .array(item.nullable().catch(null))
    .nullish()
    .catch(null)
    .transform((items) => (items ?? []).filter((value) => value !== null));
const mediaList = listOf(z.object({ role: z.string(), url: z.string() }));
/** Datos del juego incrustados en su página. Vienen repartidos en varios bloques incompletos. */
const pageProduct = z.object({
  name: z.string().nullish().catch(null),
  publisherName: z.string().nullish().catch(null),
  releaseDate: z.string().nullish().catch(null),
  descriptions: listOf(z.object({ type: z.string(), value: z.string() })),
  localizedGenres: listOf(z.object({ value: z.string() })),
  starRating: z.object({ averageRating: z.number() }).nullish().catch(null),
  contentRating: z.object({ name: z.string() }).nullish().catch(null),
  media: mediaList,
  personalizedMeta: z.object({ media: mediaList }).nullish().catch(null),
  concept: z.object({ media: mediaList }).nullish().catch(null),
});
type PageProduct = z.infer<typeof pageProduct>;

/** Edad de una clasificación como «PEGI_16», «USK_12» o «ESRB_TEEN». */
export function ratingAge(name: string): number | null {
  const digits = Number(/_(\d{1,2})(?:_|$)/.exec(name)?.[1] ?? 0);
  if (digits > 0) return digits <= 21 ? Math.min(18, digits) : null;
  if (/TEEN/i.test(name)) return 13;
  if (/ADULT/i.test(name)) return 18;
  return /EVERYONE/i.test(name) ? 3 : null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' };

export function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (match, decimal, hex, name: string) => {
      const code = decimal ? Number(decimal) : hex ? parseInt(hex as string, 16) : null;
      if (code === null) return ENTITIES[name.toLowerCase()] ?? match;
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/** Título comparable: sin mayúsculas, acentos, marcas ni signos. */
export function titleKey(title: string): string {
  return title
    .replace(/[™®©]/g, '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/ (ps|playstation) ?[45]( ((and|y|e) )?(ps|playstation) ?[45])*( edition)?$/, '');
}

const EDITION =
  / (((game of the year|goty|standard|deluxe|digital|ultimate|complete|definitive|gold|premium|special|legendary) )+edition|goty)$/;
const baseKey = (title: string) => titleKey(title).replace(EDITION, '');

/** Avisos de compatibilidad y de compra que la tienda antepone al texto del juego. */
const NOTICE =
  /playstation\.com\/bc|(versi[oó]n|versiones|copia) (digital|para ps[45])|digital version|edici[oó]n .{0,40}incluye|edition includes|playstation ?plus|suscripci[oó]n|subscription|sin coste adicional/i;
/** A partir de aquí solo hay texto legal. */
const LEGAL = /t[eé]rminos (y condiciones|de(l)? (servicio|uso))|terms of (service|use)|©/i;

/** Deja las frases que describen el juego: sin avisos, listas ni encabezados. */
export function storeDescription(html: string): string {
  const lines = html
    .split(/<br\s*\/?>|<\/?(?:p|li|ul|div)\b[^>]*>|\n/i)
    .map(plainText)
    .filter((line) => line !== '');
  const legal = lines.findIndex((line) => LEGAL.test(line));
  const sentences = (legal === -1 ? lines : lines.slice(0, legal)).filter(
    (line) => /[.!?…。！？]["”»')]*$/.test(line) && !/^[-–—•·*●]/.test(line) && !NOTICE.test(line),
  );
  const whole = sentences.join(' ') || plainText(html);
  if (whole.length <= MAX_DESCRIPTION) return whole;
  const cut = whole.slice(0, MAX_DESCRIPTION);
  const end = Math.max(...['. ', '! ', '? '].map((mark) => cut.lastIndexOf(mark)));
  return end > MAX_DESCRIPTION / 3 ? cut.slice(0, end + 1) : `${cut.replace(/\s+\S*$/, '')}…`;
}

/** El servidor de imágenes las reduce: muchas originales son 4K y la consola no puede dibujarlas. */
function imageUrl(url: string, width: number): string | null {
  const [, host, path = ''] =
    /^https?:\/\/([\w.]+)(\/[\w./-]+)(?:\?.*)?$/.exec(url) ?? ([] as string[]);
  if (path.includes('..')) return null;
  if (host === 'vulcan.dl.playstation.net') return `${IMAGES}/vulcan${path}?w=${width}`;
  // El servidor de las fichas más antiguas.
  if (host === 'apollo2.dl.playstation.net') return `${IMAGES}${path}?w=${width}`;
  return host === 'image.api.playstation.com' ? `${IMAGES}${path}?w=${width}` : null;
}

async function readLimited(response: Response, maxBytes: number): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body ?? []) {
    size += part.length;
    if (size > maxBytes) throw new Error(`Respuesta de más de ${maxBytes} bytes.`);
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/**
 * Fichas de la web pública de PlayStation Store. No necesita cuenta ni clave, pero no es una API
 * documentada: Sony puede cambiarla sin avisar.
 */
export class PlayStationInfoProvider implements GameInfoProvider {
  private readonly fetch: typeof fetch;
  private readonly regions: [Region, Region, ...Region[]];

  constructor(fetchImpl: typeof fetch = fetch, language: Language = 'es') {
    this.fetch = fetchImpl;
    this.regions = REGIONS[language];
  }

  async find(game: GameIdentity, signal: AbortSignal): Promise<GameInfo | null> {
    const { contentId, titleId, title } = game;
    const home = homeRegions(this.regions)[contentId?.[0] ?? ''];
    const regions = [...new Set([...(home ? [home] : []), ...this.regions])];

    if (contentId !== null) {
      for (const region of regions) {
        const info = await this.load(contentId, region, signal);
        if (info) return info;
      }
    }
    // La tienda puede contestar con un lote que incluye el juego. Solo vale si no hay nada mejor.
    let related: (() => Promise<GameInfo | null>) | null = null;
    if (titleId !== null) {
      for (const region of regions) {
        const product = await this.product(
          `titlecontainer/${path(region)}/999/${titleId}_00`,
          signal,
        );
        if (!product) continue;
        if (product.id.includes(titleId) || baseKey(product.name) === baseKey(title)) {
          return this.load(product.id, region, signal, product);
        }
        related ??= () => this.load(product.id, region, signal, product);
      }
    }
    const key = titleKey(title);
    const base = baseKey(title);
    if (base !== '') {
      for (const region of regions) {
        const found = await this.search(base, region, signal);
        const match =
          found.find(({ name }) => titleKey(name) === key) ??
          found.find(({ name }) => baseKey(name) === base);
        if (match) return this.load(match.id, region, signal, match);
      }
    }
    return related ? related() : null;
  }

  async lookup(query: string, signal: AbortSignal): Promise<GameInfo | null> {
    const page = /store\.playstation\.com\/([a-z]{2})-([a-z]{2})\//i.exec(query);
    const region = page
      ? { language: String(page[1]).toLowerCase(), country: String(page[2]).toUpperCase() }
      : this.regions[0];
    const concept = /\/concept\/(\d+)/.exec(query)?.[1];
    const id = query.trim().toUpperCase();
    const contentId = concept
      ? await this.conceptProduct(concept, region, signal)
      : CONTENT_ID.exec(id)?.[0];
    if (contentId) {
      return (
        (await this.load(contentId, region, signal)) ??
        this.find({ title: '', titleId: contentId.slice(7, 16), contentId }, signal)
      );
    }
    if (page) return null;
    if (TITLE_ID.test(id)) return this.find({ title: '', titleId: id, contentId: null }, signal);
    const exact = await this.find({ title: query, titleId: null, contentId: null }, signal);
    if (exact) return exact;
    const [match] = await this.search(query, region, signal);
    return match ? this.load(match.id, region, signal, match) : null;
  }

  private async search(term: string, region: Region, signal: AbortSignal): Promise<Product[]> {
    const url = `${API}/tumbler/${path(region)}/999/${encodeURIComponent(term)}?suggested_size=20&mode=game`;
    const body = await this.text(url, signal);
    if (body === null) return [];
    return searchResult.parse(JSON.parse(body)).links.flatMap((link) => {
      const { data } = productData.safeParse(link);
      // También salen complementos y ediciones de PS3 y PS Vita.
      const playable = data?.playable_platform?.some((platform) => /PS[45]/.test(platform));
      return playable && data?.top_category === 'downloadable_game' ? [data] : [];
    });
  }

  private async product(resource: string, signal: AbortSignal): Promise<Product | null> {
    // Sin `size=0` incluiría todos los complementos del juego.
    const body = await this.text(`${API}/${resource}?size=0`, signal);
    return body === null ? null : (productData.safeParse(JSON.parse(body)).data ?? null);
  }

  /**
   * Reúne lo que saben la API y la página web: ninguna de las dos tiene todos los juegos ni todos los
   * datos. `known` es lo que ya dijo una búsqueda, por si la API no da más detalles.
   */
  private async load(
    id: string,
    region: Region,
    signal: AbortSignal,
    known: Product | null = null,
  ): Promise<GameInfo | null> {
    const [detail, page] = await Promise.all([
      this.product(`container/${path(region)}/999/${id}`, signal),
      this.page(id, region, signal),
    ]);
    const product = detail ?? known;
    const title = product?.name ?? first(page, ({ name }) => name);
    if (!title) return null;

    // Primero las imágenes del producto: el concepto reúne todas sus ediciones.
    const media = [
      ...page.flatMap((part) => [...part.media, ...(part.personalizedMeta?.media ?? [])]),
      ...page.flatMap((part) => part.concept?.media ?? []),
    ];
    const role = (name: string) => media.find((item) => item.role === name)?.url;
    const image = (type: number) => product?.images?.find((item) => item.type === type)?.url;
    const listed = product?.mediaList?.screenshots ?? [];
    const shots = listed.length > 0 ? listed : media.filter((item) => item.role === 'SCREENSHOT');
    const [cover, backdrop, ...screenshots] = await Promise.all([
      // La cuadrada es la que más se parece a la portada de la caja.
      this.image(role('MASTER') ?? image(10) ?? role('PORTRAIT_BANNER'), COVER_WIDTH, signal),
      this.image(
        image(12) ?? image(13) ?? role('GAMEHUB_COVER_ART') ?? role('BACKGROUND'),
        BACKDROP_WIDTH,
        signal,
      ),
      ...[...new Set(shots.map(({ url }) => url))]
        .slice(0, MAX_SCREENSHOTS)
        .map((url) => this.image(url, SCREENSHOT_WIDTH, signal)),
    ]);

    const description =
      product?.long_desc ||
      first(page, (part) => part.descriptions.find(({ type }) => type === 'LONG')?.value);
    const genres =
      first(page, ({ localizedGenres }) => (localizedGenres.length > 0 ? localizedGenres : null)) ??
      product?.metadata?.genre?.values.map((value) => ({ value })) ??
      [];
    const released = product?.release_date ?? first(page, ({ releaseDate }) => releaseDate) ?? '';
    const year = /^(19|20)\d\d/.exec(released)?.[0];
    const stars =
      (product?.star_rating?.total ? product.star_rating.score : null) ??
      first(page, ({ starRating }) => starRating?.averageRating);
    return {
      title,
      description: storeDescription(description ?? ''),
      genres: [...new Set(genres.map(({ value }) => plainText(value)))]
        // «Único» no dice nada, y las búsquedas dan los géneros como claves internas en inglés.
        .filter((genre) => genre !== '' && !/^([UÚ]nico|Unique|[A-Z_]{4,})$/.test(genre)),
      developer:
        product?.provider_name || first(page, ({ publisherName }) => publisherName) || null,
      year: year === undefined ? null : Number(year),
      // Media de los jugadores: de 5 estrellas a 100 puntos.
      score: stars ? Math.min(100, Math.round(stars * 20)) : null,
      minAge: first(page, ({ contentRating }) => contentRating && ratingAge(contentRating.name)),
      cover: cover ?? null,
      backdrop: backdrop ?? null,
      screenshots: screenshots.filter((item) => item !== null),
    };
  }

  /** Lo que la página web dice del juego. Si no existe o Sony la cambia, queda lo que dé la API. */
  private async page(id: string, region: Region, signal: AbortSignal): Promise<PageProduct[]> {
    const html = await this.text(`${STORE}/${locale(region)}/product/${id}`, signal);
    return [
      ...(html ?? '').matchAll(/<script[^>]*type="application\/json"[^>]*>(.*?)<\/script>/gs),
    ].flatMap(([, json]) => {
      try {
        const { cache } = JSON.parse(json as string) as { cache?: Record<string, unknown> };
        const { data } = pageProduct.safeParse(cache?.[`Product:${id}`]);
        return data ? [data] : [];
      } catch {
        return [];
      }
    });
  }

  private async conceptProduct(concept: string, region: Region, signal: AbortSignal) {
    const html = await this.text(`${STORE}/${locale(region)}/concept/${concept}`, signal);
    return CONTENT_ID.exec(html ?? '')?.[0];
  }

  /** null si no existe: la tienda contesta 404, 204 o redirige a una página de error. */
  private async text(url: string, signal: AbortSignal): Promise<string | null> {
    const response = await this.request(url, signal);
    if (response.status === 429 || response.status === 403) {
      throw new Error(
        t`PlayStation Store ha limitado las consultas. Espera unos minutos y vuelve a buscar.`,
      );
    }
    if (response.status === 404 || response.status === 204 || isRedirect(response)) return null;
    if (!response.ok) {
      throw new Error(t`PlayStation Store respondió con un error (HTTP ${response.status}).`);
    }
    return (await readLimited(response, MAX_BYTES)).toString('utf8');
  }

  /** Una imagen que falta o que la consola no puede dibujar no debe dejar al juego sin ficha. */
  private async image(
    original: string | undefined,
    width: number,
    signal: AbortSignal,
  ): Promise<ImageData | null> {
    const url = original === undefined ? null : imageUrl(original, width);
    if (url === null) return null;
    try {
      const response = await this.request(url, signal);
      if (!response.ok) return null;
      const data = await readLimited(response, MAX_IMAGE_BYTES);
      const mime = consoleImageMime(data);
      return mime === null ? null : { mime, data };
    } catch (error) {
      if (signal.aborted) throw error;
      return null;
    }
  }

  private request(url: string, signal: AbortSignal): Promise<Response> {
    return this.fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
  }
}

/** El primer bloque de la página que tiene el dato. */
function first<T>(
  page: PageProduct[],
  pick: (part: PageProduct) => T | null | undefined,
): T | null {
  for (const part of page) {
    const value = pick(part);
    if (value !== null && value !== undefined && value !== '') return value;
  }
  return null;
}

const path = ({ country, language }: Region) => `${country}/${language}`;
const locale = ({ country, language }: Region) => `${language}-${country.toLowerCase()}`;
const isRedirect = ({ status }: Response) => status >= 300 && status < 400;
