import { AppError } from '../domain/errors.ts';
import type {
  FpkgInstallerAdapter,
  InstallHandle,
  InstallProgress,
  InstallRequest,
  InstallResult,
  InstallerAvailability,
  LiveRequest,
} from './types.ts';
import { t } from '../i18n/index.ts';

export type MockInstallerMode =
  | 'ok'
  | 'copying'
  | 'playable'
  | 'unavailable'
  | 'fail'
  /** No admite instalar mientras se descarga. */
  | 'classic'
  /** Deja de informar de lo que instala en directo. */
  | 'lost';

const STEPS = 20;

/** Instalador simulado para la preview y las pruebas. No toca ningún fichero. */
export class MockInstaller implements FpkgInstallerAdapter {
  readonly name = 'Simulado';
  mode: MockInstallerMode = 'ok';
  durationMs: number;

  constructor(durationMs = 4000) {
    this.durationMs = durationMs;
  }

  setMode(mode: MockInstallerMode): void {
    this.mode = mode;
  }

  checkAvailability(): Promise<InstallerAvailability> {
    return Promise.resolve(
      this.mode === 'unavailable'
        ? { available: false, reason: t`No hay ningún cargador de payloads activo en la consola.` }
        : { available: true },
    );
  }

  install(
    _request: InstallRequest,
    onProgress: (progress: InstallProgress) => void,
  ): InstallHandle {
    return { done: this.run(onProgress) };
  }

  installLive(
    { contentId }: LiveRequest,
    onStarted: (contentId: string) => void,
    onProgress: (progress: InstallProgress) => void,
  ): InstallHandle {
    if (this.mode === 'classic') {
      const message = t`La consola no admite instalar este paquete mientras se descarga (simulado).`;
      return { done: Promise.reject(new AppError('LIVE_REFUSED', message)) };
    }
    onStarted(contentId ?? 'EP0001-CUSA00001_00-VAULT5TESTGAME01');
    if (this.mode === 'lost') {
      return { done: Promise.reject(new AppError('LIVE_LOST', t`La consola ya no informa.`)) };
    }
    return { done: this.run(onProgress) };
  }

  private async run(onProgress: (progress: InstallProgress) => void): Promise<InstallResult> {
    for (let step = 0; step <= STEPS; step += 1) {
      onProgress({ fraction: step / STEPS, playable: this.mode === 'copying' && step > STEPS / 2 });
      if (this.mode === 'fail' && step === STEPS / 2) {
        throw new AppError('INSTALL_FAILED', t`La consola rechazó el paquete: error simulado.`);
      }
      // Cada temporizador tarda unos 15 ms en Windows aunque se pida cero.
      if (this.durationMs > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, this.durationMs / STEPS));
      }
    }
    return { status: this.mode === 'playable' ? 'playable' : 'completed' };
  }
}
