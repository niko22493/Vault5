import { Circle, Path, Rect, Svg, Text, View } from '@ps5-react/core';
import { msg, tr } from '../i18n/index.ts';
import { color, screen, type } from './theme.ts';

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
