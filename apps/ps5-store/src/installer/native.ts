import { Packages, type PackageSnapshot } from '@ps5-react/core';
import { AppError } from '../domain/errors.ts';
import type {
  FpkgInstallerAdapter,
  InstallHandle,
  InstallProgress,
  InstallRequest,
  InstallerAvailability,
} from './types.ts';

const LOADER_PORT = '9021';

/**
 * Instalador basado en `Packages.install` de ps5-react, según su documentación
 * (docs/NATIVE-API.md, 0.2.0). El propio proyecto lo marca como no validado en
 * hardware y Vault5 tampoco lo ha probado en una consola.
 *
 * TODO(ps5): comprobar en una consola real, anotando firmware y cargador:
 *   1. Qué texto trae el error cuando no hay cargador en 127.0.0.1:9021. La
 *      documentación solo dice que «nombra el puerto», y de ahí sale la detección.
 *   2. Si el paquete se puede borrar al recibir `completed`.
 *   3. Si cada firmware acepta el paquete. Según la documentación, los falsos de
 *      PS5 se instalan pero no arrancan por encima de 11.60.
 *   4. Si hace falta otro mecanismo (por ejemplo, un payload propio mediante
 *      `Payloads.send`). En ese caso, crea otro adaptador en vez de ampliar este.
 */
export class NativePackageInstaller implements FpkgInstallerAdapter {
  readonly name = 'ps5-react Packages';

  checkAvailability(): Promise<InstallerAvailability> {
    // TODO(ps5): no hay ninguna consulta documentada. Se da por disponible y el
    // error, si lo hay, llega al instalar.
    return Promise.resolve({ available: true });
  }

  install(request: InstallRequest, onProgress: (progress: InstallProgress) => void): InstallHandle {
    return { done: this.run(request, onProgress) };
  }

  private async run(request: InstallRequest, onProgress: (progress: InstallProgress) => void) {
    let last: PackageSnapshot | null = null;
    let unsubscribe = () => {};
    try {
      const task = Packages.install({ path: request.path, name: request.name });
      unsubscribe = task.subscribe((snapshot) => {
        last = snapshot;
        const { written, total } = snapshot;
        onProgress({ fraction: total > 0 ? Math.min(1, written / total) : null });
      });
      const result = (await task.done) ?? last;
      // Ante la duda se conserva el paquete: borrarlo antes de tiempo rompería la instalación.
      return { status: result?.status === 'completed' ? 'completed' : 'playable' } as const;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (detail.includes(LOADER_PORT)) {
        throw new AppError(
          'INSTALLER_UNAVAILABLE',
          'No hay ningún cargador de payloads activo en la consola. Inícialo y reintenta.',
        );
      }
      throw new AppError('INSTALL_FAILED', `La consola rechazó el paquete: ${detail}`);
    } finally {
      unsubscribe();
    }
  }
}
