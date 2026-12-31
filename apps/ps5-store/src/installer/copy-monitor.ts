import { AppError } from '../domain/errors.ts';
import type { TextFiles } from '../domain/json-file.ts';
import type { InstallProgress, InstallResult, LiveRequest } from './types.ts';
import { t } from '../i18n/index.ts';

/** La misma ruta está fija en `payloads/install_monitor.c`. */
export const MONITOR_DIR = '/data/vault5/install';
export const MONITOR_STATUS = `${MONITOR_DIR}/status.txt`;
const POLL_MS = 1000;
/**
 * El payload escribe cada segundo: si calla tanto, ya no está en marcha. Al empezar una instalación en
 * directo puede callar más, porque la consola lee antes la cabecera del paquete.
 */
const SILENT_POLLS = 90;

export interface MonitorDependencies {
  files: Pick<TextFiles, 'exists' | 'readFile' | 'mkdir' | 'remove'>;
  /** Envía `install-monitor.elf` al cargador y devuelve su respuesta, o null si no hay cargador. */
  launch(request: string): string | null;
  delay(ms: number): Promise<void>;
}

interface Status {
  state: string;
  progress: InstallProgress;
  /** ID de contenido, o el código de la consola si la ha rechazado. */
  detail: string;
}

const FINAL = ['done', 'failed', 'refused', 'lost'];

/** Vacía el estado anterior y envía la petición. */
function launch({ files, launch: send }: MonitorDependencies, request: string): string | null {
  try {
    files.mkdir(MONITOR_DIR, { recursive: true });
  } catch {
    // Ya existe.
  }
  try {
    if (files.exists(MONITOR_STATUS)) files.remove(MONITOR_STATUS);
  } catch {
    return null;
  }
  return send(request)?.trim() ?? null;
}

/** Lee lo que anota el payload hasta un estado final. Devuelve null si calla o habla de otro juego. */
async function watch(
  { files, delay }: MonitorDependencies,
  contentId: string | null,
  onStatus: (status: Status) => void,
): Promise<Status | null> {
  const read = () => {
    try {
      return files.exists(MONITOR_STATUS) ? files.readFile(MONITOR_STATUS).trim() : '';
    } catch {
      return '';
    }
  };
  let last = '';
  for (let silent = 0; silent < SILENT_POLLS; silent += 1) {
    await delay(POLL_MS);
    const line = read();
    if (line === '' || line === last) continue;
    last = line;
    silent = 0;
    // «<consulta> <copiados> <total> <estado> <detalle>». El primer número demuestra que sigue vivo.
    const [, copied, total, state = '', detail = ''] = line.split(' ');
    if (contentId !== null && detail !== contentId) return null;
    const bytes = Number(total);
    const status = {
      state,
      detail,
      progress: {
        fraction: bytes > 0 ? Math.min(1, Number(copied) / bytes) : null,
        playable: state === 'playable' || state === 'done',
      },
    };
    onStatus(status);
    if (FINAL.includes(state)) return status;
  }
  return null;
}

const copyFailed = () =>
  new AppError('INSTALL_FAILED', t`La consola no pudo terminar de copiar el paquete.`);

/**
 * Sigue una instalación después de que el juego se pueda abrir, que es donde ps5-react deja de
 * informar. Si no puede seguirla devuelve `playable`: el paquete se conserva.
 */
export async function followCopy(
  deps: MonitorDependencies,
  contentId: string,
  onProgress: (progress: InstallProgress) => void,
): Promise<InstallResult['status']> {
  if (launch(deps, `VIM1\n${contentId}\n`) !== 'ready') return 'playable';
  const end = await watch(deps, contentId, ({ progress }) =>
    onProgress({ ...progress, playable: true }),
  );
  if (end?.state === 'failed') throw copyFailed();
  return end?.state === 'done' ? 'completed' : 'playable';
}

/** Pide a la consola que descargue e instale a la vez, o sigue una que ya empezó. */
export async function installLive(
  deps: MonitorDependencies,
  { url, name, contentId, started }: LiveRequest,
  onStarted: (contentId: string) => void,
  onProgress: (progress: InstallProgress) => void,
): Promise<InstallResult['status']> {
  const following = started && contentId !== null;
  const answer = launch(
    deps,
    following
      ? `VIM1\n${contentId}\n`
      : // eslint-disable-next-line no-control-regex
        `VLI1\n${url}\n${name.replace(/[\u0000-\u001f]/g, ' ').slice(0, 100)}\n${contentId ?? '-'}\n`,
  );
  // «busy»: el de antes de cerrar la tienda sigue vigilando esta misma instalación.
  if (answer !== 'ready' && !(following && answer === 'busy')) {
    throw following ? lost() : refused('');
  }
  let announced = following;
  const end = await watch(deps, following ? contentId : null, ({ state, detail, progress }) => {
    if (state === 'starting' || state === 'refused') return;
    if (!announced && detail !== '-') {
      announced = true;
      onStarted(detail);
    }
    onProgress(progress);
  });
  switch (end?.state) {
    case 'done':
      return 'completed';
    case 'failed':
      throw new AppError(
        'INSTALL_FAILED',
        t`La consola no pudo terminar la instalación. Al reintentar se descargará primero el paquete.`,
      );
    case 'refused':
      throw refused(` (0x${end.detail.toUpperCase()})`);
    default:
      throw lost();
  }
}

const refused = (code: string) =>
  new AppError(
    'LIVE_REFUSED',
    t`La consola no admite instalar este paquete mientras se descarga${code}.`,
  );
const lost = () =>
  new AppError(
    'LIVE_LOST',
    t`La consola ya no informa de esta instalación, pero puede seguir con ella. Míralo en sus descargas.`,
  );
