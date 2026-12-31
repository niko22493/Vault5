import { FocusScope, Pressable, Text, View } from '@ps5-react/core';
import { isFinished } from '../domain/queue.ts';
import { useJobs, useServices } from '../services.ts';
import { Icon, Mark, type IconName } from './icons.tsx';
import { color, radius, screen, type } from './theme.ts';
import { Pill, Ring, useFocused } from './widgets.tsx';

/** En el orden de L1 y R1, que coincide con el de la cabecera. */
export const SECTIONS = ['discover', 'library', 'favorites', 'queue', 'servers'] as const;
export type Section = (typeof SECTIONS)[number];

const TABS: [Section, string, IconName][] = [
  ['discover', 'Descubrir', 'compass'],
  ['library', 'Biblioteca', 'library'],
];
const SHORTCUTS: [Section, IconName][] = [
  ['favorites', 'heart'],
  ['queue', 'download'],
  ['servers', 'server'],
];

function Tab(props: {
  icon: IconName;
  label?: string;
  active: boolean;
  count?: number;
  onPress: () => void;
}) {
  const { icon, label, active, count = 0 } = props;
  const [focused, focusProps] = useFocused();
  const tone = active || focused ? color.text : color.muted;
  return (
    <Pressable
      {...focusProps}
      onPress={props.onPress}
      style={{
        height: 60,
        ...(label === undefined ? { width: 60 } : { paddingHorizontal: 26 }),
        flexDirection: 'row',
        justifyContent: 'center',
        alignItems: 'center',
        gap: 14,
        borderRadius: radius.pill,
        backgroundColor: active ? color.raised : color.canvas,
      }}
    >
      <Icon name={icon} tone={tone} />
      {label === undefined ? null : <Text style={[type.label, { color: tone }]}>{label}</Text>}
      {count === 0 ? null : (
        <View
          style={{
            position: 'absolute',
            left: 36,
            top: 0,
            minWidth: 28,
            paddingHorizontal: 7,
            borderRadius: radius.pill,
            alignItems: 'center',
            backgroundColor: color.text,
          }}
        >
          <Text style={[type.small, { lineHeight: 28, color: color.canvas }]}>{count}</Text>
        </View>
      )}
      {focused ? <Ring corner={radius.pill} /> : null}
    </Pressable>
  );
}

export function Header(props: {
  section: Section;
  serverName: string | null;
  /** Versión de la tienda lista para instalar. */
  newVersion: string | null;
  onSelect: (section: Section) => void;
  onUpdate: () => void;
}) {
  const { section, serverName, newVersion, onSelect } = props;
  const { version } = useServices();
  const pending = useJobs().filter((job) => !isFinished(job)).length;
  return (
    <FocusScope row>
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: screen.width,
          height: screen.header,
          paddingHorizontal: screen.margin,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 14,
        }}
      >
        <Mark size={42} />
        <Text style={type.section}>Vault5</Text>
        <Text style={[type.small, { color: color.subtle, marginRight: 30 }]}>{`v${version}`}</Text>
        {TABS.map(([item, label, icon]) => (
          <Tab
            key={item}
            icon={icon}
            label={label}
            active={item === section}
            onPress={() => onSelect(item)}
          />
        ))}
        <View style={{ flex: 1 }} />
        {newVersion === null ? null : (
          <Pill label={`Actualizar a la ${newVersion}`} selected onPress={props.onUpdate} />
        )}
        <Text
          numberOfLines={1}
          style={[type.small, { maxWidth: 420, marginLeft: 12, marginRight: 12 }]}
        >
          {serverName ?? 'Sin servidor'}
        </Text>
        {SHORTCUTS.map(([item, icon]) => (
          <Tab
            key={item}
            icon={icon}
            active={item === section}
            count={item === 'queue' ? pending : 0}
            onPress={() => onSelect(item)}
          />
        ))}
      </View>
    </FocusScope>
  );
}
