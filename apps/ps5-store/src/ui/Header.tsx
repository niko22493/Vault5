import { FocusScope, Pressable, Text, View } from '@ps5-react/core';
import type { ReactNode } from 'react';
import { useNotices, usePendingJobs, useServices } from '../services.ts';
import { Icon, Mark, type IconName } from './icons.tsx';
import { GlidingPill } from './motion.tsx';
import { color, radius, screen, type } from './theme.ts';
import { Pill, Ring, useFocused } from './controls.tsx';
import { msg, t, tr } from '../i18n/index.ts';

/** En el orden de L1 y R1, que coincide con el de la cabecera. */
export const SECTIONS = ['discover', 'library', 'favorites', 'queue', 'servers'] as const;
export type Section = (typeof SECTIONS)[number];

const TABS: [Section, string, IconName][] = [
  ['discover', msg`Descubrir`, 'compass'],
  ['library', msg`Biblioteca`, 'library'],
];
const SHORTCUTS: [Section, IconName][] = [
  ['favorites', 'heart'],
  ['queue', 'download'],
  ['servers', 'server'],
];

const TAB = { width: 226, height: 60, gap: 14 };
const SHORTCUT = { width: 60, height: 60, gap: 14 };

/** Pestañas del mismo ancho sobre una marca que se desliza hasta la actual. */
function TabGroup(props: {
  size: typeof TAB;
  sections: Section[];
  current: Section;
  children: ReactNode;
}) {
  const index = props.sections.indexOf(props.current);
  return (
    <View style={{ flexDirection: 'row', gap: props.size.gap }}>
      <GlidingPill index={index < 0 ? null : index} {...props.size} />
      {props.children}
    </View>
  );
}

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
        ...(label === undefined
          ? { width: SHORTCUT.width, height: SHORTCUT.height }
          : { width: TAB.width, height: TAB.height }),
        flexDirection: 'row',
        justifyContent: 'center',
        alignItems: 'center',
        gap: 14,
        borderRadius: radius.pill,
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
  onNotices: () => void;
}) {
  const { section, serverName, newVersion, onSelect } = props;
  const unseen = useNotices((state) => state.unseen);
  const { version } = useServices();
  const pending = usePendingJobs();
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
        <TabGroup size={TAB} sections={TABS.map(([item]) => item)} current={section}>
          {TABS.map(([item, label, icon]) => (
            <Tab
              key={item}
              icon={icon}
              label={tr(label)}
              active={item === section}
              onPress={() => onSelect(item)}
            />
          ))}
        </TabGroup>
        <View style={{ flex: 1 }} />
        {newVersion === null ? null : (
          <Pill label={t`Actualizar a la ${newVersion}`} selected onPress={props.onUpdate} />
        )}
        <Text
          numberOfLines={1}
          style={[type.small, { maxWidth: 420, marginLeft: 12, marginRight: 12 }]}
        >
          {serverName ?? t`Sin servidor`}
        </Text>
        <TabGroup size={SHORTCUT} sections={SHORTCUTS.map(([item]) => item)} current={section}>
          {SHORTCUTS.map(([item, icon]) => (
            <Tab
              key={item}
              icon={icon}
              active={item === section}
              count={item === 'queue' ? pending : 0}
              onPress={() => onSelect(item)}
            />
          ))}
        </TabGroup>
        {/* No es una sección: se abre encima de la que haya. */}
        <Tab icon="bell" active={false} count={unseen} onPress={props.onNotices} />
      </View>
    </FocusScope>
  );
}
