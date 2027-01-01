/** Versión del contrato HTTP. Solo cambia si se rompe la compatibilidad con la consola. */
export const API_VERSION = 1;
export const DEFAULT_PORT = 8787;

export const PLATFORMS = ['ps4', 'ps5'] as const;
export type Platform = (typeof PLATFORMS)[number];

/** Un paquete que se instala, o un juego que monta ShadowMount+: una imagen de disco o una carpeta. */
export const GAME_FORMATS = ['pkg', 'image', 'folder'] as const;
export type GameFormat = (typeof GAME_FORMATS)[number];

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
  /** La más alta entre el juego y sus actualizaciones. */
  newestVersion: string | null;
  platform: Platform;
  format: GameFormat;
  sizeBytes: number | null;
  /** Ruta relativa al servidor, firmada y con caducidad: `<Image>` no admite cabeceras. */
  coverPath: string | null;
  /** Ancho entre alto de la carátula. */
  coverRatio: number | null;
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

export const ADDON_KINDS = ['update', 'dlc'] as const;
export type AddonKind = (typeof ADDON_KINDS)[number];

/** Paquete que se instala encima de un juego: una actualización o contenido adicional. */
export interface Addon {
  id: string;
  kind: AddonKind;
  title: string;
  version: string | null;
  sizeBytes: number | null;
  sha256: string | null;
  integrity: IntegrityState;
  /** Versión del sistema que pide, como «10.40», o null si no lo dice. Solo la llevan los de PS5. */
  minFirmware: string | null;
  downloadPath: string;
  livePath: string | null;
}

export interface GameDetail extends GameSummary {
  developer: string | null;
  /** Como en `Addon`. */
  minFirmware: string | null;
  /** Rutas firmadas, en el orden en que se muestran. */
  screenshots: string[];
  /** Vídeo en MP4, también con la ruta firmada. */
  trailerPath: string | null;
  notes: string;
  fileName: string;
  sha256: string | null;
  downloadPath: string;
  /**
   * Dirección firmada con la que la propia consola descarga e instala a la vez: su instalador no puede
   * enviar el token. null si no se puede servir así.
   */
  livePath: string | null;
  /** Primero las actualizaciones, de la más nueva a la más antigua. */
  addons: Addon[];
}

/** Fichero de un juego que no es un paquete. */
export interface GameFile {
  /** Relativa a la carpeta del juego, separada por `/`. */
  path: string;
  sizeBytes: number;
}

/** Parte de la lista de ficheros de un juego: una carpeta puede tener miles. */
export interface GameFiles {
  /** Nombre que debe tener el fichero o la carpeta en la consola. */
  name: string;
  total: number;
  files: GameFile[];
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

/** Acceso concedido a una consola. */
export interface ConsoleAccess {
  token: string;
  username: string;
}

/** Petición de acceso que se aprueba desde el móvil o el ordenador, con un QR o un código. */
export interface LoginRequest {
  /** Secreto: solo lo conoce la consola que lo pidió. */
  id: string;
  code: string;
  /** Página del servidor donde se aprueba. */
  path: string;
  /** Segundos que faltan para que caduque. */
  expiresIn: number;
}

export type LoginRequestState =
  { status: 'pending' } | { status: 'denied' } | ({ status: 'approved' } & ConsoleAccess);

/** Difusión UDP con la que la consola busca servidores en la red local. */
export const DISCOVERY_PORT = DEFAULT_PORT;
export const DISCOVERY_MESSAGE = 'vault5-discover-1';

export interface DiscoveryReply {
  name: string;
  version: string;
  /** Puerto HTTP en el que escucha. */
  port: number;
}

export const CONSOLE_JOB_STATES = [
  'queued',
  'downloading',
  'verifying',
  'waiting',
  'installing',
  'completed',
  'failed',
  'cancelled',
] as const;
export type ConsoleJobState = (typeof CONSOLE_JOB_STATES)[number];

/** Lo que la consola cuenta al servidor de cada descarga o instalación. */
export interface ConsoleJob {
  id: string;
  gameId: string;
  title: string;
  state: ConsoleJobState;
  /** Avance de la fase actual, de 0 a 1, o null si no se conoce. */
  fraction: number | null;
  /** Una frase con lo que está pasando. */
  message: string;
}

export interface ConsoleDisk {
  /** Carpeta en la que está montado, como `/data` o `/mnt/usb0`. */
  root: string;
  total: number;
  free: number;
}

export interface ConsoleTitle {
  titleId: string;
  title: string | null;
  version: string | null;
  sizeBytes: number | null;
  format: GameFormat;
  /** El servidor tiene una versión más nueva. */
  update: boolean;
}

/** Cómo está la consola, para verlo desde el panel. */
export interface ConsoleInfo {
  storeVersion: string;
  /** Lo que la consola no dice va a null. */
  firmware: string | null;
  disks: ConsoleDisk[];
  titles: ConsoleTitle[];
}

export const CHECK_STATES = ['ok', 'warning', 'error'] as const;
export type CheckState = (typeof CHECK_STATES)[number];

/** Una de las comprobaciones del diagnóstico, con sus textos ya en el idioma de la consola. */
export interface ConsoleCheck {
  label: string;
  state: CheckState;
  detail: string;
}

/** Instalación pedida desde el panel. */
export interface InstallRequest {
  id: string;
  gameId: string;
  /** Si se instala el propio juego, además de los `addonIds`. */
  game: boolean;
  addonIds: string[];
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
