/**
 * Imágenes y sonidos que van dentro de la aplicación. Se importan solo desde aquí: `build.mjs` deja las rutas
 * tal cual y ps5-react las busca junto a index.jsx.
 */
import type { Platform } from '@vault5/contracts';
import black from './assets/black.png';
import ps4Large from './assets/ps4-31.png';
import ps4Medium from './assets/ps4-26.png';
import ps4Small from './assets/ps4-20.png';
import ps5Large from './assets/ps5-31.png';
import ps5Medium from './assets/ps5-26.png';
import ps5Small from './assets/ps5-20.png';
import back from './assets/back.wav';
import blocked from './assets/blocked.wav';
import move from './assets/move.wav';
import notice from './assets/notice.wav';
import page from './assets/page.wav';
import press from './assets/press.wav';
import trouble from './assets/trouble.wav';

/** Negro liso, para fundir una imagen sobre otra: la GPU solo funde imágenes. */
export const BLACK = black;

/** Los genera `scripts/sonidos.mjs`. */
export const SOUNDS = { back, blocked, move, notice, page, press, trouble };

export interface Logo {
  source: string;
  width: number;
  height: number;
}

/**
 * De mayor a menor, uno por cada tamaño de carátula: dibujados a su tamaño exacto salen nítidos y son
 * lo que menos cuesta al motor. Se generan a partir de los SVG de apps/backend/panel.
 */
export const PLATFORM_LOGOS: Record<Platform, Logo[]> = {
  ps4: [
    { source: ps4Large, width: 138, height: 31 },
    { source: ps4Medium, width: 116, height: 26 },
    { source: ps4Small, width: 89, height: 20 },
  ],
  ps5: [
    { source: ps5Large, width: 137, height: 31 },
    { source: ps5Medium, width: 115, height: 26 },
    { source: ps5Small, width: 88, height: 20 },
  ],
};
