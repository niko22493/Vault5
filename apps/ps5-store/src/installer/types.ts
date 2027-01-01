/**
 * Frontera entre la tienda y la instalación de paquetes en la consola.
 *
 * La cola solo conoce esta interfaz. Para integrar otro cargador o payload,
 * escribe un adaptador y elígelo en `main.tsx`; nada más cambia.
 */
export interface FpkgInstallerAdapter {
  readonly name: string;
  /** Se consulta antes de descargar, para no bajar decenas de GB en balde. */
  checkAvailability(): Promise<InstallerAvailability>;
  install(request: InstallRequest, onProgress: (progress: InstallProgress) => void): InstallHandle;
  /**
   * La propia consola descarga el paquete y lo instala a la vez, sin guardarlo. No se puede detener.
   * Rechaza con `LIVE_REFUSED` si no ha llegado a empezar. No existe si el adaptador no sabe hacerlo.
   */
  installLive?(
    request: LiveRequest,
    onStarted: (contentId: string) => void,
    onProgress: (progress: InstallProgress) => void,
  ): InstallHandle;
}

/** Pone en la consola los juegos que no son un paquete: hay que montarlos, no instalarlos. */
export interface GameMounter {
  /** Se consulta antes de descargar. */
  checkAvailability(): Promise<InstallerAvailability>;
  /** Espera a que aparezca el juego que se acaba de dejar en `path`. Rechaza con `AppError`. */
  mount(request: { path: string; titleId: string | null }): Promise<void>;
  /** La del programa que monta. Rechaza si no está en marcha. */
  version(): Promise<string>;
}

export type InstallerAvailability = { available: true } | { available: false; reason: string };

export interface InstallRequest {
  /** Ruta absoluta de un paquete completo y ya verificado. */
  path: string;
  name: string;
}

export interface LiveRequest {
  /** Dirección firmada: el instalador de la consola no puede enviar el token. */
  url: string;
  name: string;
  contentId: string | null;
  /** Empezó antes de cerrar la tienda: solo hay que seguirla. */
  started: boolean;
}

export interface InstallProgress {
  /** De 0 a 1, o null si el sistema no informa. */
  fraction: number | null;
  /** Ya se puede jugar y la consola termina de copiar el resto. */
  playable?: boolean;
}

export interface InstallResult {
  /**
   * `completed`: la consola ya no necesita el paquete y se puede borrar.
   * `playable`: se puede jugar, pero la consola sigue copiando; no se debe borrar.
   */
  status: 'completed' | 'playable';
}

export interface InstallHandle {
  /** Rechaza con `AppError`. */
  done: Promise<InstallResult>;
}
