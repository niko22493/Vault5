import type { TextFiles } from './json-file.ts';
import { t } from '../i18n/index.ts';

/** Abre juegos instalados y dice si el programa que lo hace puede funcionar. */
export interface TitleLauncher {
  /** Cierra la tienda y abre el juego. Rechaza con `AppError` si no se ha podido empezar. */
  launch(titleId: string): Promise<void>;
  /** Si hay un cargador de payloads que los ejecuta. */
  isAvailable(): boolean;
}

/** La misma ruta está fija en `payloads/title_launcher.c`. */
export const LAUNCH_RESULT = '/data/vault5/launch.txt';

/** Por qué no se abrió el último juego, si es que se ha vuelto a la tienda por eso. Solo se dice una vez. */
export function takeLaunchFailure(files: TextFiles): string | null {
  try {
    if (!files.exists(LAUNCH_RESULT)) return null;
    const [titleId = '', code = ''] = files.readFile(LAUNCH_RESULT).trim().split(' ');
    files.remove(LAUNCH_RESULT);
    return t`La consola no ha abierto ${titleId} (0x${code.toUpperCase()}). Prueba desde el menú de la PS5: allí se explica el motivo.`;
  } catch {
    return null;
  }
}
