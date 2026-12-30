import {
  Circle,
  FocusScope,
  Path,
  Pressable,
  Rect,
  Svg,
  Text,
  View,
  type StyleProp,
} from '@ps5-react/core';
import { useState, type ReactNode } from 'react';
import { color, screen, type } from './theme.ts';

// --- Botones del mando ---

export type PadButton = 'cross' | 'circle' | 'triangle' | 'square' | 'L1' | 'R1' | 'L2' | 'Options';

const LINE = { stroke: color.paper, strokeWidth: 3, fill: 'none' } as const;

/** Las formas se dibujan porque la fuente no incluye esos símbolos. */
function PadGlyph({ button }: { button: PadButton }) {
  if (button === 'cross' || button === 'circle' || button === 'triangle' || button === 'square') {
    return (
      <Svg width={32} height={32} viewBox="0 0 32 32">
        {button === 'cross' ? <Path d="M7 7 L25 25 M25 7 L7 25" {...LINE} /> : null}
        {button === 'circle' ? <Circle cx={16} cy={16} r={11} {...LINE} /> : null}
        {button === 'triangle' ? <Path d="M16 5 L28 26 L4 26 Z" {...LINE} /> : null}
        {button === 'square' ? <Rect x={6} y={6} width={20} height={20} {...LINE} /> : null}
      </Svg>
    );
  }
  return (
    <View
      style={{ borderWidth: 2, borderColor: color.muted, borderRadius: 6, paddingHorizontal: 10 }}
    >
      <Text style={[type.small, { color: color.paper }]}>{button}</Text>
    </View>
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
        alignItems: 'center',
        gap: 44,
      }}
    >
      {hints.map(([button, label]) => (
        <View key={button} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <PadGlyph button={button} />
          <Text style={type.small}>{label}</Text>
        </View>
      ))}
    </View>
  );
}

// --- Controles ---

export interface ButtonProps {
  label: string;
  onPress: () => void;
  onFocus?: () => void;
  autoFocus?: boolean;
  width?: number;
}

/**
 * Foco como estado de React. Se basa en `onFocus` y `onBlur`, que ps5-react
 * documenta para cualquier elemento enfocable.
 */
export function useFocused(): [boolean, { onFocus: () => void; onBlur: () => void }] {
  const [focused, setFocused] = useState(false);
  return [focused, { onFocus: () => setFocused(true), onBlur: () => setFocused(false) }];
}

export function Button(props: ButtonProps) {
  const { label, onPress, autoFocus = false, width = 420 } = props;
  const [focused, focusProps] = useFocused();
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
        width,
        height: 80,
        borderRadius: 6,
        borderWidth: 4,
        borderColor: focused ? color.paper : color.line,
        backgroundColor: focused ? color.brass : color.steel,
        justifyContent: 'center',
        alignItems: 'center',
      }}
    >
      <Text style={[type.strong, { color: focused ? color.vault : color.paper }]}>{label}</Text>
    </Pressable>
  );
}
export function ProgressBar({ width, fraction }: { width: number; fraction: number }) {
  const filled = Math.round(width * Math.min(1, Math.max(0, fraction)));
  return (
    <View style={{ width, height: 10, borderRadius: 5, backgroundColor: color.line }}>
      <View style={{ width: filled, height: 10, borderRadius: 5, backgroundColor: color.paper }} />
    </View>
  );
}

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
      style={[{ gap: 20, maxWidth: 1000 }, props.style]}
    >
      <Text style={type.title}>{props.title}</Text>
      {props.message === undefined ? null : <Text style={type.body}>{props.message}</Text>}
      {props.action ? (
        <View style={{ marginTop: 16 }}>
          <Button autoFocus {...props.action} />
        </View>
      ) : null}
    </View>
  );
}

/** Capa que cubre la pantalla y retiene el foco hasta cerrarse. */
export function Overlay(props: { onClose: () => void; children: ReactNode; solid?: boolean }) {
  return (
    <FocusScope
      trap
      onBack={() => {
        props.onClose();
        return true;
      }}
      // Nada de lo que se pulse aquí debe llegar a la pantalla de debajo.
      onAction={() => true}
    >
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: screen.width,
          height: screen.height,
          backgroundColor: props.solid ? color.vault : color.shade,
        }}
      >
        {props.children}
      </View>
    </FocusScope>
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
    <Overlay onClose={props.onClose}>
      <View style={{ width: screen.width, height: screen.height, justifyContent: 'center' }}>
        <View
          style={{
            width: 960,
            alignSelf: 'center',
            padding: 56,
            gap: 24,
            borderRadius: 8,
            backgroundColor: color.steel,
          }}
        >
          <Text style={type.title}>{props.title}</Text>
          <Text style={type.body}>{props.message}</Text>
          <View style={{ flexDirection: 'row', gap: 24, marginTop: 16 }}>
            <Button autoFocus width={412} label={props.keepLabel} onPress={props.onClose} />
            <Button
              width={412}
              label={props.confirmLabel}
              onPress={() => {
                props.onClose();
                props.onConfirm();
              }}
            />
          </View>
        </View>
      </View>
    </Overlay>
  );
}
