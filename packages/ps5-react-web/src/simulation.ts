import type { BroadcastReply, KeyboardOptions, KeyboardResult } from './native.ts';

/** Lo que en la consola decide el sistema y aquí controla el panel de pruebas. */
export const simulation: {
  freeBytes: number;
  /** Lo que contesta la red local a la búsqueda de servidores. */
  lanReplies: BroadcastReply[];
  keyboard: ((options: KeyboardOptions) => Promise<KeyboardResult>) | null;
} = {
  freeBytes: 512e9,
  lanReplies: [],
  keyboard: null,
};
