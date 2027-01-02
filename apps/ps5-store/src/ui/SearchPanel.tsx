import { FocusScope, Keyboard, Pressable, Text, View } from '@ps5-react/core';
import type { ReactNode } from 'react';
import { t } from '../i18n/index.ts';
import { Icon } from './icons.tsx';
import { color, glass, radius, screen, type } from './theme.ts';
import { Ring, useFocused } from './controls.tsx';

export const SEARCH_WIDTH = 560;
const PADDING = 28;
const GAP = 14;
const COLUMNS = 6;
const INNER = SEARCH_WIDTH - PADDING * 2;
const KEY = { width: Math.floor((INNER - GAP * (COLUMNS - 1)) / COLUMNS), height: 62 };
const WIDE = { width: Math.floor((INNER - GAP) / 2), height: 62 };
const KEYS = [...'abcdefghijklmnopqrstuvwxyz0123456789'];
const MAX_LENGTH = 60;

function Key(props: {
  size: { width: number; height: number };
  autoFocus?: boolean;
  onFocus: () => void;
  onPress: () => void;
  children: ReactNode;
}) {
  const [focused, focusProps] = useFocused();
  return (
    <Pressable
      autoFocus={props.autoFocus ?? false}
      onFocus={() => {
        focusProps.onFocus();
        props.onFocus();
      }}
      onBlur={focusProps.onBlur}
      onPress={props.onPress}
      style={{
        ...props.size,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: radius.cover,
        ...glass.control,
      }}
    >
      <Text style={type.label}>{props.children}</Text>
      {focused ? <Ring corner={radius.cover} /> : null}
    </Pressable>
  );
}

/**
 * Teclado propio para buscar: el de la consola tapa la pantalla y no dice qué se ha escrito hasta que
 * se cierra, así que con él no se podrían ir viendo los resultados.
 */
export function SearchPanel(props: {
  text: string;
  top: number;
  onChange: (text: string) => void;
  onFocus: () => void;
}) {
  const { text, onChange, onFocus } = props;
  const type_ = (key: string) => {
    if (text.length < MAX_LENGTH) onChange((text + key).trimStart());
  };
  const erase = () => {
    if (text !== '') onChange(text.slice(0, -1));
  };
  const openKeyboard = async () => {
    if (!Keyboard.available || Keyboard.isOpen) return;
    const result = await Keyboard.open({
      title: t`Buscar juegos`,
      placeholder: t`Título o ID`,
      text,
      maxLength: MAX_LENGTH,
      enter: 'search',
    });
    if (result.status === 'done') onChange(result.text.trim());
  };
  return (
    <FocusScope
      onAction={(action) => {
        if (action === 'square') erase();
        else if (action === 'triangle') type_(' ');
        else return false;
        return true;
      }}
    >
      <View
        style={{
          position: 'absolute',
          left: screen.margin,
          top: props.top,
          width: SEARCH_WIDTH,
          padding: PADDING,
          gap: 22,
          borderRadius: radius.card,
          ...glass.panel,
        }}
      >
        <View style={{ height: 44, flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Icon name="search" />
          <Text
            numberOfLines={1}
            style={[type.strong, { color: text === '' ? color.subtle : color.text }]}
          >
            {/* Lo último que se ha escrito es lo que tiene que verse. */}
            {text === '' ? t`Título o ID` : text.length > 26 ? `…${text.slice(-25)}` : text}
          </Text>
          <View style={{ width: 3, height: 32, backgroundColor: color.text }} />
        </View>
        <View style={{ width: INNER, flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
          {KEYS.map((key, index) => (
            <Key
              key={key}
              size={KEY}
              autoFocus={index === 0}
              onFocus={onFocus}
              onPress={() => type_(key)}
            >
              {key}
            </Key>
          ))}
          <Key size={WIDE} onFocus={onFocus} onPress={() => type_(' ')}>
            {t`Espacio`}
          </Key>
          <Key size={WIDE} onFocus={onFocus} onPress={erase}>
            {t`Borrar`}
          </Key>
          <Key size={WIDE} onFocus={onFocus} onPress={() => onChange('')}>
            {t`Vaciar`}
          </Key>
          <Key size={WIDE} onFocus={onFocus} onPress={() => void openKeyboard()}>
            {t`Otro teclado`}
          </Key>
        </View>
      </View>
    </FocusScope>
  );
}
