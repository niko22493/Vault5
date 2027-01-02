import {
  Animated,
  Circle,
  Easing,
  FocusScope,
  Image,
  Path,
  Pressable,
  Rect,
  Svg,
  Text,
  View,
  useAnimatedValue,
  type StyleProp,
} from '@ps5-react/core';
import { memo, useEffect, useState, type ReactNode } from 'react';
import { PLATFORM_LOGOS } from '../assets.ts';
import { Icon, type IconName } from './icons.tsx';
import { Crossfade, SlideIn } from './motion.tsx';
import { useRemoteMedia } from './remote-media.ts';
import type { GameFormat, Platform } from '@vault5/contracts';
import { color, glass, radius, screen, solid, type } from './theme.ts';
import { msg, t, tr } from '../i18n/index.ts';

export const PLATFORM_LABEL = { ps4: 'PS4', ps5: 'PS5' } as const;
export const FORMAT_LABEL: Record<GameFormat, string> = {
  pkg: msg`Paquete`,
  image: msg`Imagen de disco`,
  folder: msg`Carpeta`,
};

// --- Foco ---

/**
 * Foco como estado de React. Se basa en `onFocus` y `onBlur`, que ps5-react
 * documenta para cualquier elemento enfocable.
 */
export function useFocused(): [boolean, { onFocus: () => void; onBlur: () => void }] {
  const [focused, setFocused] = useState(false);
  return [focused, { onFocus: () => setFocused(true), onBlur: () => setFocused(false) }];
}

const RING_GAP = 7;
const RING_TURN_MS = 6000;

/**
 * Anillo de foco: un borde claro que recorre un brillo. Solo se monta en el elemento con foco,
 * y el motor lo anima sin ejecutar JavaScript.
 */
export function Ring({ corner, inset = 0 }: { corner: number; inset?: number }) {
  const angle = useAnimatedValue(0);
  useEffect(() => {
    const turn = Animated.loop(
      Animated.timing(angle, { toValue: 360, duration: RING_TURN_MS, easing: Easing.linear }),
    );
    turn.start();
    return () => turn.stop();
  }, [angle]);
  const edge = -RING_GAP - inset;
  return (
    <Animated.View
      style={{
        position: 'absolute',
        left: edge,
        top: edge,
        right: edge,
        bottom: edge,
        // Una esquina recta sigue siéndolo; una pastilla ya es todo lo redonda que puede ser.
        borderRadius: corner === 0 || corner === radius.pill ? corner : corner + RING_GAP,
        borderGradient: {
          type: 'radial',
          width: 3,
          size: 3,
          stops: [
            { color: '#ffffff80', offset: 0.2 },
            { color: '#ffffff', offset: 0.5 },
            { color: '#ffffff80', offset: 0.8 },
          ],
        },
        borderGradientAngle: angle,
      }}
    />
  );
}

// --- Botones del mando ---

export type PadButton = 'cross' | 'circle' | 'triangle' | 'square' | 'shoulders' | 'leftRight';

const LINE = { stroke: color.muted, strokeWidth: 2.4, fill: 'none' } as const;

/** Las formas se dibujan porque la fuente no incluye esos símbolos. */
export function PadGlyph({ button }: { button: PadButton }) {
  if (button === 'shoulders') {
    return (
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {['L1', 'R1'].map((label) => (
          <View
            key={label}
            style={{
              borderWidth: 2,
              borderColor: color.subtle,
              borderRadius: 7,
              paddingHorizontal: 9,
            }}
          >
            <Text style={type.small}>{label}</Text>
          </View>
        ))}
      </View>
    );
  }
  return (
    <Svg width={26} height={26} viewBox="0 0 32 32">
      {button === 'cross' ? <Path d="M6 6 L26 26 M26 6 L6 26" {...LINE} /> : null}
      {button === 'circle' ? <Circle cx={16} cy={16} r={12} {...LINE} /> : null}
      {button === 'triangle' ? <Path d="M16 4 L29 27 L3 27 Z" {...LINE} /> : null}
      {button === 'square' ? <Rect x={5} y={5} width={22} height={22} {...LINE} /> : null}
      {button === 'leftRight' ? (
        <Path d="M11 8 L3 16 L11 24 M21 8 L29 16 L21 24" {...LINE} />
      ) : null}
    </Svg>
  );
}

export type Hint = readonly [button: PadButton, label: string];

/** Pie de pantalla: lo que hace cada botón ahora mismo. */
export function Hints({ hints }: { hints: Hint[] }) {
  return (
    <View
      style={{
        position: 'absolute',
        left: 0,
        top: screen.height - screen.footer,
        width: screen.width,
        height: screen.footer,
        paddingHorizontal: screen.margin,
        flexDirection: 'row',
        justifyContent: 'flex-end',
        alignItems: 'center',
        gap: 36,
      }}
    >
      {hints.map(([button, label]) => (
        <View key={button} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <PadGlyph button={button} />
          <Text style={type.small}>{tr(label)}</Text>
        </View>
      ))}
    </View>
  );
}

export const SECTION_HINT: Hint[] = [['shoulders', msg`Secciones`]];

// --- Controles ---

export interface ButtonProps {
  label: string;
  onPress: () => void;
  onFocus?: () => void;
  autoFocus?: boolean;
  /** Una por pantalla: la acción principal va en blanco. */
  primary?: boolean;
  icon?: IconName;
}

export function Button(props: ButtonProps) {
  const { label, onPress, autoFocus = false, primary = false, icon } = props;
  const [focused, focusProps] = useFocused();
  const ink = primary ? color.canvas : color.text;
  return (
    <Pressable
      onFocus={() => {
        focusProps.onFocus();
        props.onFocus?.();
      }}
      onBlur={focusProps.onBlur}
      autoFocus={autoFocus}
      onPress={onPress}
      style={{
        height: 68,
        paddingHorizontal: 34,
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'flex-start',
        gap: 14,
        borderRadius: radius.pill,
        ...(primary ? solid(color.text) : glass.control),
      }}
    >
      {icon === undefined ? null : <Icon name={icon} tone={ink} />}
      <Text style={[type.strong, { color: ink }]}>{label}</Text>
      {focused ? <Ring corner={radius.pill} /> : null}
    </Pressable>
  );
}

/** Opción o acceso corto. `selected` la pinta en blanco. */
export function Pill(props: {
  label: string;
  onPress: () => void;
  selected?: boolean;
  autoFocus?: boolean;
  icon?: IconName;
  button?: PadButton;
}) {
  const { label, selected = false, icon, button } = props;
  const [focused, focusProps] = useFocused();
  return (
    <Pressable
      {...focusProps}
      autoFocus={props.autoFocus ?? false}
      onPress={props.onPress}
      style={{
        height: 56,
        paddingHorizontal: 24,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderRadius: radius.pill,
        ...(selected ? solid(color.text) : glass.control),
      }}
    >
      {icon === undefined ? null : (
        <Icon name={icon} size={26} tone={selected ? color.canvas : color.text} />
      )}
      <Text style={[type.label, { color: selected ? color.canvas : color.text }]}>{label}</Text>
      {button === undefined ? null : <PadGlyph button={button} />}
      {focused ? <Ring corner={radius.pill} /> : null}
    </Pressable>
  );
}

/** Casilla de una opción. La fila que la contiene es la que recibe el foco. */
export function CheckBox({ checked }: { checked: boolean }) {
  return (
    <View
      style={{
        width: 34,
        height: 34,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 8,
        borderWidth: 2,
        borderColor: checked ? color.text : color.subtle,
        backgroundColor: checked ? color.text : color.raised,
      }}
    >
      {checked ? <Icon name="check" size={26} tone={color.canvas} /> : null}
    </View>
  );
}

/** Nota de la crítica. */
export function Score({ value }: { value: number }) {
  return (
    <View style={{ borderRadius: radius.badge, paddingHorizontal: 9, backgroundColor: color.text }}>
      <Text style={[type.small, { color: color.canvas, fontWeight: 700 }]}>{value}</Text>
    </View>
  );
}

/**
 * Imagen con esquinas redondeadas, salvo con `corner` 0. Llena el hueco aunque se recorte, salvo con
 * `whole`. Si falta o falla, muestra el título sobre gris.
 */
export function Artwork(props: {
  url: string | null;
  title: string;
  width: number;
  height: number;
  corner?: number;
  whole?: boolean;
}) {
  const { title, width, height, corner = radius.cover, whole = false } = props;
  const { uri, onLoad, onError } = useRemoteMedia(props.url);
  return (
    <View
      style={{
        width,
        height,
        borderRadius: corner,
        overflow: 'hidden',
        backgroundColor: color.raised,
        justifyContent: 'center',
      }}
    >
      {uri === null ? (
        // En una miniatura el título no cabe y ya aparece al lado.
        width < 140 ? null : (
          <View style={{ padding: 20 }}>
            <Text
              numberOfLines={4}
              style={[type.label, { color: color.muted, textAlign: 'center' }]}
            >
              {title}
            </Text>
          </View>
        )
      ) : (
        <Image
          source={{ uri }}
          resizeMode={whole ? 'contain' : 'cover'}
          style={{ width, height, borderRadius: corner }}
          onLoad={onLoad}
          onError={onError}
        />
      )}
    </View>
  );
}

const BAND = { ps4: '#0b57b0', ps5: '#f5f5f6' } as const;

const bandHeight = (width: number) => Math.round(width * 0.17);

/** Como la portada de la caja: 4:5 con la franja incluida. */
export const coverHeight = (width: number) => Math.round(width * 1.25);

/** Lo más que se recorta una carátula para llenar el hueco. Si haría falta más, se ve entera. */
const MAX_CROP = 0.1;

/** La franja de la consola y la carátula debajo. Esquinas rectas, como la caja del juego. */
export const BoxArt = memo(function BoxArt(props: {
  url: string | null;
  /** Ancho entre alto de la imagen; null si no se sabe. */
  ratio: number | null;
  title: string;
  platform: Platform;
  width: number;
}) {
  const { url, ratio, title, platform, width } = props;
  const height = coverHeight(width);
  const band = bandHeight(width);
  const slot = width / (height - band);
  const fits = ratio !== null && Math.min(ratio / slot, slot / ratio) >= 1 - MAX_CROP;
  // En una miniatura no cabe ninguno: basta el color.
  const logo = PLATFORM_LOGOS[platform].find((item) => item.height <= width * 0.1);
  return (
    <View style={{ width, height }}>
      <View
        style={{
          width,
          height: band,
          paddingLeft: Math.round(width * 0.06),
          justifyContent: 'center',
          backgroundColor: BAND[platform],
        }}
      >
        {logo === undefined ? null : (
          <Image source={logo.source} style={{ width: logo.width, height: logo.height }} />
        )}
      </View>
      <Artwork
        url={url}
        title={title}
        width={width}
        height={height - band}
        corner={0}
        whole={!fits}
      />
    </View>
  );
});

/**
 * Imagen de fondo que se funde en negro por la izquierda y por abajo, donde va el texto. Con
 * `fadeRight` también por la derecha, si la imagen no llega al borde de la pantalla; con `fadeTop`,
 * por arriba, y con `floor` no llega a negro por abajo.
 */
export const Backdrop = memo(function Backdrop(props: {
  url: string | null;
  width: number;
  height: number;
  fadeRight?: boolean;
  fadeTop?: boolean;
  /** Más oscura y por igual, para cuando el contenido ocupa toda la pantalla. */
  dim?: boolean;
  /** Se mueve despacio. */
  drift?: boolean;
  floor?: string;
}) {
  const { url, width, height, fadeRight = false, fadeTop = false, dim = false, drift } = props;
  const { floor = '#000000' } = props;
  // Los degradados sobresalen un poco para que no asome el borde de la imagen.
  const fill = {
    position: 'absolute',
    left: -2,
    top: -2,
    width: width + 4,
    height: height + 4,
  } as const;
  return (
    <View style={{ position: 'absolute', left: 0, top: 0, width, height }}>
      <Crossfade url={url} width={width} height={height} drift={drift}>
        <View
          style={{
            ...fill,
            backgroundGradient: {
              type: 'linear',
              angle: 90,
              stops: [
                { color: dim ? '#000000c8' : '#000000', offset: 0 },
                { color: dim ? '#000000a0' : '#000000b8', offset: 0.42 },
                { color: dim ? '#00000080' : '#00000026', offset: fadeRight ? 0.68 : 1 },
              ],
            },
          }}
        />
        {fadeRight ? (
          // Aparte del anterior: el motor admite cuatro colores por degradado y descarta los demás.
          <View
            style={{
              ...fill,
              backgroundGradient: {
                type: 'linear',
                angle: 90,
                stops: [
                  { color: '#00000000', offset: 0.62 },
                  { color: '#00000080', offset: 0.85 },
                  { color: '#000000', offset: 0.99 },
                ],
              },
            }}
          />
        ) : null}
        <View
          style={{
            ...fill,
            backgroundGradient: {
              type: 'linear',
              angle: 180,
              stops: [
                { color: fadeTop ? '#000000' : '#00000000', offset: 0 },
                { color: '#00000000', offset: 0.2 },
                { color: '#00000000', offset: 0.35 },
                { color: floor, offset: 1 },
              ],
            },
          }}
        />
      </Crossfade>
    </View>
  );
});

// --- Avisos y diálogos ---

/**
 * Pantalla vacía, de carga o de error: qué pasa y qué se puede hacer. Sin botón, el propio
 * aviso toma el foco: si nada lo tiene, ps5-react no entrega L1, R1 ni Círculo.
 */
export function Notice(props: {
  title: string;
  message?: string;
  action?: { label: string; onPress: () => void };
  style?: StyleProp;
}) {
  return (
    <View
      focusable={!props.action}
      autoFocus={!props.action}
      style={[{ gap: 16, width: 1000 }, props.style]}
    >
      <Text style={type.title}>{props.title}</Text>
      {props.message === undefined ? null : (
        <Text style={[type.body, { color: color.muted }]}>{props.message}</Text>
      )}
      {props.action ? (
        <View style={{ marginTop: 20 }}>
          <Button primary autoFocus {...props.action} />
        </View>
      ) : null}
    </View>
  );
}

const FULL = {
  position: 'absolute',
  left: 0,
  top: 0,
  width: screen.width,
  height: screen.height,
} as const;

/** Capa que cubre la pantalla y retiene el foco hasta cerrarse. */
export function Overlay(props: {
  onClose: () => void;
  children: ReactNode;
  solid?: boolean;
  /** Tampoco los botones que no se usan aquí llegan a la pantalla de debajo. */
  onAction?: (action: 'square' | 'triangle') => void;
}) {
  return (
    <FocusScope
      trap
      onBack={() => {
        props.onClose();
        return true;
      }}
      onAction={(action) => {
        if (action === 'square' || action === 'triangle') props.onAction?.(action);
        return true;
      }}
    >
      {props.solid ? (
        <SlideIn axis="x" from={160} style={FULL}>
          <View style={{ ...FULL, backgroundColor: color.canvas }}>{props.children}</View>
        </SlideIn>
      ) : (
        <View style={{ ...FULL, backgroundColor: color.shade }}>
          <SlideIn axis="y" from={36} duration={280} style={FULL}>
            {props.children}
          </SlideIn>
        </View>
      )}
    </FocusScope>
  );
}

/** Panel centrado sobre lo que hubiera en pantalla. */
export function Dialog(props: { width: number; onClose: () => void; children: ReactNode }) {
  return (
    <Overlay onClose={props.onClose}>
      <View style={{ width: screen.width, height: screen.height, justifyContent: 'center' }}>
        <View
          style={{
            width: props.width,
            alignSelf: 'center',
            padding: 52,
            gap: 18,
            borderRadius: radius.card,
            ...glass.float,
          }}
        >
          {props.children}
        </View>
      </View>
    </Overlay>
  );
}

/** Solo informa: se cierra y ya está. */
export function MessageDialog(props: { title: string; message: string; onClose: () => void }) {
  return (
    <Dialog width={920} onClose={props.onClose}>
      <Text style={type.title}>{props.title}</Text>
      <Text style={[type.body, { color: color.muted }]}>{props.message}</Text>
      <View style={{ marginTop: 22 }}>
        <Button primary autoFocus label={t`Entendido`} onPress={props.onClose} />
      </View>
    </Dialog>
  );
}

export function ConfirmDialog(props: {
  title: string;
  message: string;
  confirmLabel: string;
  keepLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog width={920} onClose={props.onClose}>
      <Text numberOfLines={3} style={type.title}>
        {props.title}
      </Text>
      <Text style={[type.body, { color: color.muted }]}>{props.message}</Text>
      <View style={{ flexDirection: 'row', gap: 26, marginTop: 22 }}>
        <Button primary autoFocus label={props.keepLabel} onPress={props.onClose} />
        <Button
          label={props.confirmLabel}
          onPress={() => {
            props.onClose();
            props.onConfirm();
          }}
        />
      </View>
    </Dialog>
  );
}
