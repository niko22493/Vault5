import type { Style } from '@ps5-react/core';

/** Una cámara acorazada: acero petróleo y placas de latón. El latón solo significa «foco». */
export const color = {
  vault: '#12282b',
  steel: '#1d3a3e',
  line: '#3a5f64',
  brass: '#e8b84a',
  paper: '#f2eedf',
  muted: '#a9bfbf',
  rust: '#ff9a80',
  green: '#9ad8a8',
  shade: '#0a1719e6',
} as const;

/** El nombre es el del fichero TTF: así registra las fuentes ps5-react. */
const regular = 'Barlow-Medium';
const bold = 'Barlow-Bold';

/**
 * Los tamaños deben ser literales: ps5-react convierte cada uno en mapa de bits al
 * compilar. El mínimo, 24, es legible desde el sofá.
 */
export const type = {
  hero: { fontFamily: bold, fontSize: 60, lineHeight: 64, color: color.paper },
  title: { fontFamily: bold, fontSize: 36, lineHeight: 44, color: color.paper },
  tab: { fontFamily: regular, fontSize: 36, lineHeight: 44, color: color.muted },
  strong: { fontFamily: bold, fontSize: 28, lineHeight: 38, color: color.paper },
  body: { fontFamily: regular, fontSize: 28, lineHeight: 38, color: color.paper },
  small: { fontFamily: regular, fontSize: 24, lineHeight: 32, color: color.muted },
} as const satisfies Record<string, Style>;

export const screen = { width: 1920, height: 1080, margin: 72, header: 112, footer: 80 } as const;
export const contentWidth = screen.width - screen.margin * 2;
export const contentHeight = screen.height - screen.header - screen.footer;
