import type { BroadcastReply, KeyboardOptions, KeyboardResult } from './native.ts';

/** Lo que en la consola decide el sistema y aquí controla el panel de pruebas. */
export const simulation: {
  freeBytes: number;
  /** Espacio libre en un disco USB, o null si no hay ninguno conectado. */
  usbFreeBytes: number | null;
  /** Lo que contesta la red local a la búsqueda de servidores. */
  lanReplies: BroadcastReply[];
  keyboard: ((options: KeyboardOptions) => Promise<KeyboardResult>) | null;
  /** Avisos del sistema y peticiones de no entrar en reposo. */
  onNotification: ((message: string, subMessage: string) => void) | null;
  onKeepAwake: ((enabled: boolean) => void) | null;
} = {
  freeBytes: 512e9,
  usbFreeBytes: 1.4e12,
  lanReplies: [],
  keyboard: null,
  onNotification: null,
  onKeepAwake: null,
};
