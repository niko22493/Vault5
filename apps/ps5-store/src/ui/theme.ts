import type { Style } from '@ps5-react/core';

/** Negro puro y grises neutros: el color lo ponen los juegos. Los tonos solo indican estado. */
export const color = {
  canvas: '#000000',
  surface: '#141416',
  raised: '#202024',
  line: '#303036',
  text: '#f5f5f6',
  soft: '#dcdce0',
  muted: '#a6a6ae',
  subtle: '#85858e',
  ok: '#9be8b8',
  danger: '#ffa9a0',
  shade: '#000000d9',
} as const;

/** El nombre es el del fichero TTF: así registra las fuentes ps5-react. */
const inter = 'Inter-Regular';

/**
 * Los tamaños deben ser literales: ps5-react convierte cada uno en mapa de bits al
 * compilar. La negrita la dibuja el motor a partir de la misma fuente.
 */
export const type = {
  hero: { fontFamily: inter, fontSize: 60, lineHeight: 68, fontWeight: 700, color: color.text },
  title: { fontFamily: inter, fontSize: 40, lineHeight: 50, fontWeight: 700, color: color.text },
  section: { fontFamily: inter, fontSize: 30, lineHeight: 40, fontWeight: 700, color: color.text },
  strong: { fontFamily: inter, fontSize: 25, lineHeight: 34, fontWeight: 700, color: color.text },
  body: { fontFamily: inter, fontSize: 25, lineHeight: 38, color: color.text },
  label: { fontFamily: inter, fontSize: 25, lineHeight: 32, color: color.text },
  band: { fontFamily: inter, fontSize: 22, lineHeight: 28, fontWeight: 700, color: color.text },
  small: { fontFamily: inter, fontSize: 22, lineHeight: 30, color: color.muted },
} as const satisfies Record<string, Style>;

export const radius = { cover: 12, card: 16, pill: 999, badge: 5 } as const;

export const screen = { width: 1920, height: 1080, margin: 64, header: 112, footer: 72 } as const;
export const contentWidth = screen.width - screen.margin * 2;
export const contentHeight = screen.height - screen.header - screen.footer;
/** Hueco para que el anillo de foco no se corte en el borde de un ScrollView. */
export const BLEED = 12;
