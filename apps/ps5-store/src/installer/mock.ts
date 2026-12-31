import { AppError } from '../domain/errors.ts';
import type {
  FpkgInstallerAdapter,
  InstallHandle,
  InstallProgress,
  InstallRequest,
  InstallResult,
  InstallerAvailability,
} from './types.ts';

export type MockInstallerMode = 'ok' | 'copying' | 'playable' | 'unavailable' | 'fail';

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
        ? { available: false, reason: 'No hay ningún cargador de payloads activo en la consola.' }
        : { available: true },
    );
  }

  install(
    _request: InstallRequest,
    onProgress: (progress: InstallProgress) => void,
  ): InstallHandle {
    return { done: this.run(onProgress) };
  }

  private async run(onProgress: (progress: InstallProgress) => void): Promise<InstallResult> {
    for (let step = 0; step <= STEPS; step += 1) {
      onProgress({ fraction: step / STEPS, playable: this.mode === 'copying' && step > STEPS / 2 });
      if (this.mode === 'fail' && step === STEPS / 2) {
        throw new AppError('INSTALL_FAILED', 'La consola rechazó el paquete: error simulado.');
      }
      await new Promise<void>((resolve) => setTimeout(resolve, this.durationMs / STEPS));
    }
    return { status: this.mode === 'playable' ? 'playable' : 'completed' };
  }
}
