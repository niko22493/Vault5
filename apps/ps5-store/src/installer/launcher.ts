import { BackHandler } from '@ps5-react/core';
import { AppError } from '../domain/errors.ts';
import type { TitleLauncher } from '../domain/launcher.ts';
import { t } from '../i18n/index.ts';
import { runPayload } from './payload.ts';

/** Se compila de `payloads/title_launcher.c`. */
const PAYLOAD = 'title-launcher.elf';

/**
 * La consola no deja que una aplicación abra otra mientras sigue en pantalla: lo hace un programa que
 * espera a que la tienda se cierre.
 *
 * TODO(ps5): comprobar en una consola que abre juegos de PS4, de PS5 y los montados por ShadowMount+.
 */
export class PayloadTitleLauncher implements TitleLauncher {
  private readonly storeId: string;

  constructor(storeId: string) {
    this.storeId = storeId;
  }

  async launch(titleId: string): Promise<void> {
    const answer = runPayload(PAYLOAD, `VTL1\n${this.storeId}\n${titleId}\n`);
    if (answer === 'busy') {
      throw new AppError('LAUNCH_FAILED', t`Ya se está abriendo otro juego. Espera un momento.`);
    }
    if (answer !== 'ready') {
      throw new AppError('LAUNCH_FAILED', t`El cargador de payloads no ha podido abrir el juego.`);
    }
    BackHandler.exitApp();
  }

  isAvailable(): boolean {
    try {
      return runPayload(PAYLOAD, 'VTL1\nping\n') === 'pong';
    } catch {
      return false;
    }
  }
}
