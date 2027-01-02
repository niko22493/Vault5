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
  warning: '#f2cf8d',
  danger: '#ffa9a0',
  shade: '#000000bf',
} as const;

const sheen = (top: string, middle: string, bottom: string, edge: string) =>
  ({
    borderWidth: 1,
    borderColor: edge,
    backgroundGradient: {
      type: 'linear',
      angle: 180,
      stops: [
        { color: top, offset: 0 },
        { color: middle, offset: 0.45 },
        { color: bottom, offset: 1 },
      ],
    },
  }) as const satisfies Style;

/**
 * Cristal: deja ver lo que hay detrás, con la luz por arriba. El motor no puede desenfocar el fondo, así
 * que lleva un tinte oscuro para que el texto se lea sobre cualquier imagen.
 */
export const glass = {
  /** Paneles y filas. */
  panel: sheen('#50505cad', '#24242a9e', '#16161a94', '#ffffff21'),
  /** Botones y lo elegido, también sobre otro cristal. */
  control: sheen('#7c7c8a9e', '#43434c94', '#2e2e348f', '#ffffff30'),
  /** Diálogos, menús y avisos: flotan sobre texto y carátulas, y transparentan menos. */
  float: sheen('#3e3e47f0', '#1e1e22e8', '#141417e3', '#ffffff30'),
  /** Lo que aparece encima sin oscurecer lo demás: un texto claro detrás se confundiría con el suyo. */
  toast: sheen('#3a3a43fb', '#1e1e22f8', '#141417f5', '#ffffff30'),
} as const;

/** Un solo color, con un borde como el del cristal: al cambiar de uno a otro no se mueve nada. */
export const solid = (fill: string) =>
  ({ borderWidth: 1, borderColor: fill, backgroundColor: fill }) as const satisfies Style;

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
  small: { fontFamily: inter, fontSize: 22, lineHeight: 30, color: color.muted },
} as const satisfies Record<string, Style>;

export const radius = { cover: 12, card: 16, pill: 999, badge: 5 } as const;

export const screen = { width: 1920, height: 1080, margin: 64, header: 112, footer: 72 } as const;
export const contentWidth = screen.width - screen.margin * 2;
export const contentHeight = screen.height - screen.header - screen.footer;
/** Hueco para que el anillo de foco no se corte en el borde de un ScrollView. */
export const BLEED = 12;
