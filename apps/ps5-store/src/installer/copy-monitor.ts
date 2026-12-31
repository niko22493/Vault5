import { AppError } from '../domain/errors.ts';
import type { TextFiles } from '../domain/json-file.ts';
import type { InstallProgress, InstallResult } from './types.ts';

/** La misma ruta está fija en `payloads/install_monitor.c`. */
export const MONITOR_DIR = '/data/vault5/install';
export const MONITOR_STATUS = `${MONITOR_DIR}/status.txt`;
const POLL_MS = 1000;
/** El payload escribe cada segundo: si calla tanto, ya no está en marcha. */
const SILENT_POLLS = 30;

export interface MonitorDependencies {
  files: Pick<TextFiles, 'exists' | 'readFile' | 'mkdir' | 'remove'>;
  /** Envía `install-monitor.elf` al cargador y devuelve su respuesta, o null si no hay cargador. */
  launch(request: string): string | null;
  delay(ms: number): Promise<void>;
}

/**
 * Sigue una instalación después de que el juego se pueda abrir, que es donde ps5-react deja de
 * informar. Si no puede seguirla devuelve `playable`: el paquete se conserva.
 */
export async function followCopy(
  { files, launch, delay }: MonitorDependencies,
  contentId: string,
  onProgress: (progress: InstallProgress) => void,
): Promise<InstallResult['status']> {
  const read = () => {
    try {
      return files.exists(MONITOR_STATUS) ? files.readFile(MONITOR_STATUS).trim() : '';
    } catch {
      return '';
    }
  };
  try {
    files.mkdir(MONITOR_DIR, { recursive: true });
  } catch {
    // Ya existe.
  }
  try {
    if (files.exists(MONITOR_STATUS)) files.remove(MONITOR_STATUS);
  } catch {
    return 'playable';
  }
  if (launch(`VIM1\n${contentId}\n`)?.trim() !== 'ready') return 'playable';

  let last = '';
  for (let silent = 0; silent < SILENT_POLLS; silent += 1) {
    await delay(POLL_MS);
    const line = read();
    if (line === '' || line === last) continue;
    last = line;
    silent = 0;
    // «<consulta> <copiados> <total> <estado>». El número cambia siempre: demuestra que sigue vivo.
    const [, copied, total, state] = line.split(' ');
    const bytes = Number(total);
    onProgress({
      fraction: bytes > 0 ? Math.min(1, Number(copied) / bytes) : null,
      playable: true,
    });
    if (state === 'done') return 'completed';
    if (state === 'lost') return 'playable';
    if (state === 'failed') {
      throw new AppError('INSTALL_FAILED', 'La consola no pudo terminar de copiar el paquete.');
    }
  }
  return 'playable';
}
