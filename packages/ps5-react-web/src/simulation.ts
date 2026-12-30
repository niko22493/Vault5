import type { KeyboardOptions, KeyboardResult } from './native.ts';

/** Lo que en la consola decide el sistema y aquí controla el panel de pruebas. */
export const simulation: {
  freeBytes: number;
  keyboard: ((options: KeyboardOptions) => Promise<KeyboardResult>) | null;
} = {
  freeBytes: 512e9,
  keyboard: null,
};
