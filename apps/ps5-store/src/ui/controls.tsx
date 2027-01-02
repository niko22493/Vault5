import { Animated, Easing, Pressable, Text, useAnimatedValue, View } from '@ps5-react/core';
import { useEffect, useState } from 'react';
import { Icon, type IconName } from './icons.tsx';
import { type PadButton, PadGlyph } from './pad.tsx';
import { color, glass, radius, solid, type } from './theme.ts';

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
