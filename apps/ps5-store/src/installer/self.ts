import { BackHandler, FileSystem, Payloads } from '@ps5-react/core';
import { AppError } from '../domain/errors.ts';
import type { StoreInstaller } from '../domain/updater.ts';
import { t } from '../i18n/index.ts';

/** Se compila de `payloads/store_updater.c`, según el apartado `payloads` de app.json. */
const PAYLOAD = 'store-updater.elf';

/**
 * Entrega la actualización a un programa que sigue vivo al cerrarse la tienda: espera a que se
 * cierre, instala el paquete y la vuelve a abrir.
 */
export class PayloadStoreInstaller implements StoreInstaller {
  private readonly titleId: string;

  constructor(titleId: string) {
    this.titleId = titleId;
  }

  async install(): Promise<void> {
    const result = Payloads.send(`${FileSystem.appDir}/${PAYLOAD}`, {
      request: `VUP1\n${this.titleId}\n`,
      answer: true,
    });
    if (!result.ok) {
      throw new AppError(
        'INSTALLER_UNAVAILABLE',
        t`No hay ningún cargador de payloads activo en la consola. Inícialo y reintenta.`,
      );
    }
    const answer = result.answer?.trim();
    if (answer === 'busy') {
      throw new AppError(
        'INSTALL_FAILED',
        t`La actualización anterior sigue en marcha. Espera unos minutos y reintenta.`,
      );
    }
    if (answer !== 'ready') {
      throw new AppError(
        'INSTALL_FAILED',
        t`El paquete descargado no es una versión de la tienda.`,
      );
    }
    BackHandler.exitApp();
  }
}
