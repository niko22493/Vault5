import { FocusScope, type StyleProp, Text, View } from '@ps5-react/core';
import type { ReactNode } from 'react';
import { t } from '../i18n/index.ts';
import { Button } from './controls.tsx';
import { SlideIn } from './motion.tsx';
import { color, glass, radius, screen, type } from './theme.ts';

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

export const SIDE_SLIDE = 160;

/** Capa que cubre la pantalla y retiene el foco hasta cerrarse. */
export function Overlay(props: {
  onClose: () => void;
  children: ReactNode;
  solid?: boolean;
  /** Lo que enseña está a la derecha, y entra por ahí. */
  side?: boolean;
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
          <SlideIn
            axis={props.side ? 'x' : 'y'}
            from={props.side ? SIDE_SLIDE : 36}
            duration={280}
            style={FULL}
          >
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
