/** Versión del contrato HTTP. Solo cambia si se rompe la compatibilidad con la consola. */
export const API_VERSION = 1;
export const DEFAULT_PORT = 8787;

export const PLATFORMS = ['ps4', 'ps5'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const INTEGRITY_STATES = ['unverified', 'verified', 'mismatch'] as const;
export type IntegrityState = (typeof INTEGRITY_STATES)[number];

export const GAME_SORTS = ['title', 'recent', 'size', 'score'] as const;
export type GameSort = (typeof GAME_SORTS)[number];

export interface HealthInfo {
  status: 'ok';
  name: string;
  version: string;
  apiVersion: number;
}

export interface GameSummary {
  id: string;
  title: string;
  titleId: string | null;
  contentId: string | null;
  version: string | null;
  platform: Platform;
  sizeBytes: number | null;
  /** Ruta relativa al servidor, firmada y con caducidad: `<Image>` no admite cabeceras. */
  coverPath: string | null;
  /** Imagen apaisada para los fondos, también firmada. */
  backdropPath: string | null;
  /** Texto breve; vacío si no se conoce. */
  description: string;
  genres: string[];
  year: number | null;
  /** Nota de la crítica, de 0 a 100. */
  score: number | null;
  integrity: IntegrityState;
  /** ISO 8601. */
  addedAt: string;
}

export interface GameDetail extends GameSummary {
  developer: string | null;
  /** Rutas firmadas, en el orden en que se muestran. */
  screenshots: string[];
  notes: string;
  fileName: string;
  sha256: string | null;
  downloadPath: string;
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface GenreCount {
  name: string;
  count: number;
}

export interface DiscoverRow {
  id: string;
  title: string;
  items: GameSummary[];
}

export interface Discover {
  featured: GameSummary[];
  rows: DiscoverRow[];
}

export interface PairResult {
  token: string;
  deviceName: string;
}

/** Versión de la tienda publicada en GitHub, que el servidor ofrece a la consola. */
export interface StoreUpdate {
  version: string;
  notes: string[];
  sizeBytes: number;
  sha256: string;
  downloadPath: string;
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}
