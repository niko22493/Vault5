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
}

export type InstallerAvailability = { available: true } | { available: false; reason: string };

export interface InstallRequest {
  /** Ruta absoluta de un paquete completo y ya verificado. */
  path: string;
  name: string;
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
