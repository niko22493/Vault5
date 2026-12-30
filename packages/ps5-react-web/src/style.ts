import type { CSSProperties } from 'react';

type Size = number | `${number}%`;

/** Subconjunto de estilos que documenta ps5-react. Las medidas son píxeles de la pantalla. */
export interface Style {
  display?: 'flex' | 'none';
  position?: 'relative' | 'absolute';
  overflow?: 'visible' | 'hidden';
  top?: Size;
  right?: Size;
  bottom?: Size;
  left?: Size;
  width?: Size;
  height?: Size;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  flex?: number;
  flexGrow?: number;
  flexShrink?: number;
  flexDirection?: 'row' | 'column';
  flexWrap?: 'wrap' | 'nowrap';
  justifyContent?: 'flex-start' | 'center' | 'flex-end' | 'space-between';
  alignItems?: 'flex-start' | 'center' | 'flex-end' | 'stretch';
  alignSelf?: 'flex-start' | 'center' | 'flex-end' | 'stretch';
  gap?: number;
  rowGap?: number;
  columnGap?: number;
  padding?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  paddingHorizontal?: number;
  paddingVertical?: number;
  margin?: number;
  marginTop?: number;
  marginBottom?: number;
  marginLeft?: number;
  marginRight?: number;
  backgroundColor?: string;
  borderWidth?: number;
  borderColor?: string;
  borderRadius?: number;
  opacity?: number;
  zIndex?: number;
  color?: string;
  fontFamily?: string;
  fontSize?: number;
  lineHeight?: number;
  letterSpacing?: number;
  textAlign?: 'left' | 'center' | 'right';
}

export type StyleProp = Style | false | null | undefined | StyleProp[];

const SUPPORTED = new Set(
  (
    'display position overflow top right bottom left width height minWidth maxWidth minHeight ' +
    'flex flexGrow flexShrink flexDirection flexWrap justifyContent alignItems alignSelf ' +
    'gap rowGap columnGap padding paddingTop paddingRight paddingBottom paddingLeft ' +
    'paddingHorizontal paddingVertical margin marginTop marginBottom marginLeft marginRight ' +
    'backgroundColor borderWidth borderColor borderRadius opacity zIndex color fontFamily ' +
    'fontSize lineHeight letterSpacing textAlign'
  ).split(' '),
);
const reported = new Set<string>();

export function flatten(style: StyleProp): Style {
  if (!style) return {};
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flatten)) as Style;
  return style;
}

export function toCss(style: StyleProp): CSSProperties {
  const { paddingHorizontal, paddingVertical, lineHeight, borderWidth, flex, ...rest } =
    flatten(style);
  for (const key of Object.keys(rest)) {
    if (SUPPORTED.has(key) || reported.has(key)) continue;
    reported.add(key);
    console.error(`[preview] ps5-react no admite el estilo «${key}»: no se verá en la consola.`);
  }
  return {
    ...(paddingHorizontal === undefined
      ? {}
      : { paddingLeft: paddingHorizontal, paddingRight: paddingHorizontal }),
    ...(paddingVertical === undefined
      ? {}
      : { paddingTop: paddingVertical, paddingBottom: paddingVertical }),
    ...rest,
    ...(flex === undefined ? {} : { flexGrow: flex, flexShrink: 1, flexBasis: 0 }),
    // En React DOM un lineHeight numérico es un factor; en ps5-react son píxeles.
    ...(lineHeight === undefined ? {} : { lineHeight: `${lineHeight}px` }),
    ...(borderWidth === undefined ? {} : { borderWidth, borderStyle: 'solid' }),
  };
}
