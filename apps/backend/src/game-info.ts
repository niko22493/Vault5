import { z } from 'zod';
import { MAX_IMAGE_BYTES, consoleImageMime } from './pkg-metadata.ts';
import type { ImageData } from './store.ts';

export interface GameInfo {
  title: string;
  description: string;
  genres: string[];
  developer: string | null;
  year: number | null;
  score: number | null;
  cover: ImageData | null;
  backdrop: ImageData | null;
  screenshots: ImageData[];
}

export interface GameInfoProvider {
  /** Solo acepta un juego con el mismo título: mejor sin ficha que con la de otro. */
  find(title: string, signal: AbortSignal): Promise<GameInfo | null>;
  /** Búsqueda pedida por el usuario: un título aproximado, un número de aplicación o su dirección. */
  lookup(query: string, signal: AbortSignal): Promise<GameInfo | null>;
}

const API = 'https://store.steampowered.com/api';
const ASSETS_API = 'https://api.steampowered.com/IStoreBrowseService/GetItems/v1';
const ASSETS = 'https://shared.akamai.steamstatic.com/store_item_assets/';
const IMAGE_HOST = /(^|\.)steamstatic\.com$/;
const TIMEOUT_MS = 20_000;
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_SCREENSHOTS = 6;
const MAX_DESCRIPTION = 1000;

const searchResult = z.object({
  items: z.array(z.object({ type: z.string(), name: z.string(), id: z.number().int() })),
});
const appData = z.object({
  type: z.string(),
  name: z.string(),
  short_description: z.string().default(''),
  developers: z.array(z.string()).default([]),
  genres: z.array(z.object({ description: z.string() })).default([]),
  release_date: z.object({ date: z.string() }).optional(),
  metacritic: z.object({ score: z.number().int().min(0).max(100) }).optional(),
  screenshots: z.array(z.object({ path_full: z.string() })).default([]),
});
const appDetails = z.record(z.string(), z.object({ success: z.boolean(), data: z.unknown() }));
const itemAssets = z.object({
  response: z.object({
    store_items: z
      .array(
        z.object({
          assets: z
            .object({
              asset_url_format: z.string(),
              library_capsule: z.string().optional(),
              library_capsule_2x: z.string().optional(),
              library_hero: z.string().optional(),
            })
            .optional(),
        }),
      )
      .default([]),
  }),
});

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
    .replace(/ (ps|playstation) ?[45]( (and )?(ps|playstation) ?[45])*( edition)?$/, '')
    .trim();
}

const EDITION =
  / (((game of the year|goty|standard|deluxe|digital|ultimate|complete|definitive|gold|premium|special|legendary) )+edition|goty)$/;
const baseKey = (title: string) => titleKey(title).replace(EDITION, '');

async function readLimited(response: Response, maxBytes: number): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body ?? []) {
    size += part.length;
    if (size > maxBytes) throw new Error(`Steam envió una respuesta de más de ${maxBytes} bytes.`);
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** Fichas de la tienda pública de Steam. No necesita clave, pero limita el ritmo de peticiones. */
export class SteamInfoProvider implements GameInfoProvider {
  private readonly fetch: typeof fetch;

  constructor(fetchImpl: typeof fetch = fetch) {
    this.fetch = fetchImpl;
  }

  async find(title: string, signal: AbortSignal): Promise<GameInfo | null> {
    const key = titleKey(title);
    const base = baseKey(title);
    for (const term of new Set([key, base])) {
      if (term === '') continue;
      const found = await this.search(term, signal);
      const match =
        found.find((item) => titleKey(item.name) === key) ??
        found.find((item) => baseKey(item.name) === base);
      if (match) return this.load(match.id, signal);
    }
    return null;
  }

  async lookup(query: string, signal: AbortSignal): Promise<GameInfo | null> {
    const id = /^\d+$/.exec(query)?.[0] ?? /steampowered\.com\/app\/(\d+)/.exec(query)?.[1];
    if (id !== undefined) return this.load(Number(id), signal);
    const exact = await this.find(query, signal);
    if (exact) return exact;
    const [first] = await this.search(query, signal);
    return first ? this.load(first.id, signal) : null;
  }

  private async search(term: string, signal: AbortSignal) {
    const query = new URLSearchParams({ term, l: 'spanish', cc: 'ES' });
    const { items } = searchResult.parse(await this.json(`${API}/storesearch/?${query}`, signal));
    return items.filter(({ type }) => type === 'app');
  }

  private async load(id: number, signal: AbortSignal): Promise<GameInfo | null> {
    const query = new URLSearchParams({ appids: String(id), l: 'spanish', cc: 'ES' });
    const details = appDetails.parse(await this.json(`${API}/appdetails?${query}`, signal));
    const entry = details[String(id)];
    if (!entry?.success) return null;
    const app = appData.parse(entry.data);
    if (app.type !== 'game') return null;

    const assets = await this.assets(id, signal);
    const [cover, backdrop, ...screenshots] = await Promise.all([
      this.image(assets.cover, signal),
      this.image(assets.backdrop, signal),
      ...app.screenshots
        .slice(0, MAX_SCREENSHOTS)
        .map(({ path_full }) => this.image(path_full, signal)),
    ]);
    const year = /\b(19|20)\d\d\b/.exec(app.release_date?.date ?? '')?.[0];
    return {
      title: app.name,
      description: plainText(app.short_description).slice(0, MAX_DESCRIPTION),
      genres: app.genres.map(({ description }) => plainText(description)),
      developer: app.developers[0] ?? null,
      year: year === undefined ? null : Number(year),
      score: app.metacritic?.score ?? null,
      cover: cover ?? null,
      backdrop: backdrop ?? null,
      screenshots: screenshots.filter((image) => image !== null),
    };
  }

  private async assets(id: number, signal: AbortSignal) {
    const input = {
      ids: [{ appid: id }],
      context: { language: 'spanish', country_code: 'ES' },
      data_request: { include_assets: true },
    };
    const query = new URLSearchParams({ input_json: JSON.stringify(input) });
    const { response } = itemAssets.parse(await this.json(`${ASSETS_API}?${query}`, signal));
    const assets = response.store_items[0]?.assets;
    const url = (name: string | undefined) =>
      assets && name ? ASSETS + assets.asset_url_format.replace('${FILENAME}', name) : null;
    return {
      cover: url(assets?.library_capsule_2x ?? assets?.library_capsule),
      backdrop: url(assets?.library_hero),
    };
  }

  private async json(url: string, signal: AbortSignal): Promise<unknown> {
    const response = await this.request(url, signal);
    if (response.status === 429 || response.status === 403) {
      throw new Error('Steam ha limitado las consultas. Espera unos minutos y vuelve a buscar.');
    }
    if (!response.ok) throw new Error(`Steam respondió con un error (HTTP ${response.status}).`);
    return JSON.parse((await readLimited(response, MAX_JSON_BYTES)).toString('utf8')) as unknown;
  }

  /** Una imagen que falta o que la consola no puede dibujar no debe dejar al juego sin ficha. */
  private async image(url: string | null, signal: AbortSignal): Promise<ImageData | null> {
    if (url === null) return null;
    try {
      const { protocol, hostname } = new URL(url);
      if (protocol !== 'https:' || !IMAGE_HOST.test(hostname)) return null;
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
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
  }
}
