import type { CSSProperties } from 'react';

type Size = number | `${number}%`;

export interface GradientStop {
  color: string;
  offset: number;
}

/** El motor admite cuatro como mucho y descarta los demás sin avisar. */
type GradientStops =
  | [GradientStop, GradientStop]
  | [GradientStop, GradientStop, GradientStop]
  | [GradientStop, GradientStop, GradientStop, GradientStop];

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
  maxHeight?: number;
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
  /** `angle` como en CSS: 90 va de izquierda a derecha y 180, de arriba abajo. */
  backgroundGradient?: { type: 'linear'; angle: number; stops: GradientStops };
  borderWidth?: number;
  borderColor?: string;
  borderRadius?: number;
  borderTopLeftRadius?: number;
  borderTopRightRadius?: number;
  borderBottomLeftRadius?: number;
  borderBottomRightRadius?: number;
  /** Recorta el contenido con las esquinas redondeadas; `overflow` lo hace en rectángulo. */
  roundedClip?: boolean;
  transform?: ({ translateX: number } | { translateY: number })[];
  /** Degradado de `size` veces la caja que se ve solo a través del borde. */
  borderGradient?: { type: 'radial'; width: number; size: number; stops: GradientStops };
  borderGradientAngle?: number;
  opacity?: number;
  zIndex?: number;
  color?: string;
  fontFamily?: string;
  fontSize?: number;
  /** El motor solo distingue normal y, desde 600, negrita. */
  fontWeight?: 400 | 700;
  lineHeight?: number;
  letterSpacing?: number;
  textAlign?: 'left' | 'center' | 'right';
}

export type StyleProp = Style | false | null | undefined | StyleProp[];

const SUPPORTED = new Set(
  (
    'display position overflow top right bottom left width height minWidth maxWidth minHeight maxHeight ' +
    'flex flexGrow flexShrink flexDirection flexWrap justifyContent alignItems alignSelf ' +
    'gap rowGap columnGap padding paddingTop paddingRight paddingBottom paddingLeft ' +
    'paddingHorizontal paddingVertical margin marginTop marginBottom marginLeft marginRight ' +
    'backgroundColor borderWidth borderColor borderRadius borderTopLeftRadius borderTopRightRadius ' +
    'borderBottomLeftRadius borderBottomRightRadius opacity zIndex color fontFamily ' +
    'fontSize fontWeight lineHeight letterSpacing textAlign'
  ).split(' '),
);
const reported = new Set<string>();

export function flatten(style: StyleProp): Style {
  if (!style) return {};
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flatten)) as Style;
  return style;
}

const cssStops = (stops: GradientStop[]) =>
  stops.map(({ color, offset }) => `${color} ${offset * 100}%`).join(', ');

/** Una vuelta del ángulo lleva el degradado de una esquina a la otra y lo trae de vuelta. */
function ringCss(
  { width, size, stops }: NonNullable<Style['borderGradient']>,
  angle = 0,
): CSSProperties {
  const position = (1 - Math.abs(((angle % 360) / 360) * 2 - 1)) * 100;
  const solid = 'linear-gradient(#000 0 0)';
  return {
    padding: width,
    backgroundImage: `radial-gradient(ellipse farthest-corner, ${cssStops(stops)})`,
    backgroundSize: `${size * 100}% ${size * 100}%`,
    backgroundPosition: `${position}% ${position}%`,
    mask: `${solid} content-box exclude, ${solid}`,
    pointerEvents: 'none',
  };
}

export function toCss(style: StyleProp): CSSProperties {
  const {
    paddingHorizontal,
    paddingVertical,
    lineHeight,
    borderWidth,
    flex,
    backgroundGradient,
    borderGradient,
    borderGradientAngle,
    roundedClip,
    transform,
    ...rest
  } = flatten(style);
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
    ...(backgroundGradient === undefined
      ? {}
      : {
          backgroundImage: `linear-gradient(${backgroundGradient.angle}deg, ${cssStops(backgroundGradient.stops)})`,
        }),
    ...(roundedClip ? { overflow: 'hidden' } : {}),
    ...(transform === undefined
      ? {}
      : {
          transform: transform
            .flatMap((entry) => Object.entries(entry))
            .map(([axis, value]) => `${axis}(${value}px)`)
            .join(' '),
        }),
    ...(borderGradient === undefined ? {} : ringCss(borderGradient, borderGradientAngle)),
  };
}
