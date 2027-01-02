import type { Library } from './library.ts';
import type { Store } from './store.ts';

const SETTING = 'scan-minutes';
const DEFAULT_MINUTES = 360;
const CHECK_MS = 60_000;

/**
 * Escanea cada origen cuando le toca. Se pregunta a los orígenes en lugar de vigilar la carpeta porque
 * SMB, FTP y las carpetas de Docker en Windows no avisan de los cambios.
 */
export class ScanSchedule {
  private readonly store: Store;
  private readonly library: Library;
  private readonly timer: NodeJS.Timeout;

  constructor(store: Store, library: Library, onError: (error: unknown) => void) {
    this.store = store;
    this.library = library;
    // Una excepción dentro de un temporizador cerraría el servidor.
    this.timer = setInterval(() => {
      try {
        this.check(new Date());
      } catch (error) {
        onError(error);
      }
    }, CHECK_MS);
    this.timer.unref();
  }

  /** Minutos entre escaneos; 0 si solo se escanea a mano. */
  get minutes(): number {
    return Number(this.store.settings.get(SETTING) ?? DEFAULT_MINUTES);
  }

  set minutes(value: number) {
    this.store.settings.set(SETTING, String(value));
  }

  check(now: Date): void {
    const { minutes } = this;
    if (minutes === 0) return;
    for (const source of this.store.sources.list()) {
      if (source.kind === 'http') continue;
      // Uno recién añadido espera su turno: quizá aún se esté configurando.
      const last = Date.parse(source.scannedAt ?? source.createdAt);
      if (now.getTime() - last >= minutes * 60_000) this.library.scan(source, true);
    }
  }

  close(): void {
    clearInterval(this.timer);
  }
}
