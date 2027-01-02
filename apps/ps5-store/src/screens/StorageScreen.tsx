import { Pressable, ScrollView, Text, View } from '@ps5-react/core';
import { useEffect, useMemo, useState } from 'react';
import type { Disk } from '../domain/disks.ts';
import { formatBytes, plural } from '../domain/format.ts';
import type { InstalledTitle } from '../domain/installed.ts';
import { useInstalled, useServices } from '../services.ts';
import { ProgressBar } from '../ui/motion.tsx';
import { BLEED, color, contentWidth, glass, radius, screen, type } from '../ui/theme.ts';
import { UninstallDialog } from '../ui/UninstallDialog.tsx';
import { FORMAT_LABEL } from '../ui/artwork.tsx';
import { Ring, useFocused } from '../ui/controls.tsx';
import { Notice, Overlay } from '../ui/dialogs.tsx';
import { Hints } from '../ui/pad.tsx';
import { t } from '../i18n/index.ts';

const LIST_WIDTH = 1230;
const SIDE_WIDTH = contentWidth - LIST_WIDTH - 60;
const TOP = 150;

/** Barra con el espacio de un disco. */
export function DiskUsage({ disk, width }: { disk: Disk; width: number }) {
  return (
    <View style={{ width, gap: 10 }}>
      <Text style={type.label}>{disk.label}</Text>
      <ProgressBar width={width} fraction={1 - disk.free / disk.total} />
      <Text style={type.small}>
        {t`${formatBytes(disk.free)} libres de ${formatBytes(disk.total)}`}
      </Text>
    </View>
  );
}

function GameRow(props: {
  title: InstalledTitle;
  first: boolean;
  removing: boolean;
  onFocus: () => void;
  onPress: () => void;
}) {
  const { title, first, removing } = props;
  const [focused, focusProps] = useFocused();
  const facts = [
    title.titleId,
    title.version === null ? null : t`Versión ${title.version}`,
    title.format === 'pkg' ? null : FORMAT_LABEL[title.format],
  ].filter(Boolean);
  return (
    <Pressable
      autoFocus={first}
      onFocus={() => {
        focusProps.onFocus();
        props.onFocus();
      }}
      onBlur={focusProps.onBlur}
      onPress={props.onPress}
      style={{
        width: LIST_WIDTH,
        height: 96,
        paddingHorizontal: 28,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 24,
        borderRadius: radius.card,
        ...glass.panel,
      }}
    >
      <View style={{ width: 900, gap: 2 }}>
        <Text numberOfLines={1} style={type.strong}>
          {title.title ?? title.titleId}
        </Text>
        <View style={{ flexDirection: 'row', gap: 24 }}>
          {facts.map((fact) => (
            <Text key={fact} style={type.small}>
              {fact}
            </Text>
          ))}
        </View>
      </View>
      <Text style={[type.label, { color: removing ? color.muted : color.text }]}>
        {removing ? t`Desinstalando` : title.sizeBytes === null ? '' : formatBytes(title.sizeBytes)}
      </Text>
      {focused ? <Ring corner={radius.card} /> : null}
    </Pressable>
  );
}

/** Los discos y lo que ocupa cada juego instalado, de mayor a menor. */
export function StorageScreen({ onClose }: { onClose: () => void }) {
  const { disks, installed } = useServices();
  const { titles, removing } = useInstalled((state) => state);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [chosen, setChosen] = useState<InstalledTitle | null>(null);
  useEffect(() => void installed.refresh(), [installed]);
  // Al terminar de desinstalar cambia el espacio libre.
  const shown = useMemo(() => {
    void titles;
    return disks();
  }, [disks, titles]);

  const games = [...titles.values()].sort(
    (a, b) =>
      (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0) ||
      (a.title ?? a.titleId).localeCompare(b.title ?? b.titleId),
  );
  const total = games.reduce((sum, { sizeBytes }) => sum + (sizeBytes ?? 0), 0);
  const limited = games.length > 0 && games.every(({ canUninstall }) => !canUninstall);
  const focused = titles.get(focusedId ?? '');
  const canRemove = focused?.canUninstall === true && !removing.has(focused.titleId);

  return (
    <Overlay solid onClose={onClose}>
      <View
        style={{
          position: 'absolute',
          left: screen.margin,
          top: 60,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 20,
        }}
      >
        <Text style={type.title}>{t`Almacenamiento`}</Text>
        <Text style={[type.label, { color: color.subtle }]}>
          {games.length === 0
            ? ''
            : `${plural(games.length, t`juego`, t`juegos`)}${total > 0 ? `, ${formatBytes(total)}` : ''}`}
        </Text>
      </View>
      {games.length === 0 ? (
        <Notice
          style={{ position: 'absolute', left: screen.margin, top: TOP + 40, width: LIST_WIDTH }}
          title={t`No hay juegos que mostrar`}
          message={t`Si tienes juegos instalados, comprueba que ShadowMount+ está en marcha: es quien dice cuáles hay.`}
        />
      ) : (
        <ScrollView
          style={{
            position: 'absolute',
            left: screen.margin - BLEED,
            top: TOP - BLEED,
            width: LIST_WIDTH + BLEED * 2,
            height: screen.height - screen.footer - TOP + BLEED,
          }}
        >
          <View style={{ padding: BLEED, gap: 16 }}>
            {games.map((title, index) => (
              <GameRow
                key={title.titleId}
                title={title}
                first={index === 0}
                removing={removing.has(title.titleId)}
                onFocus={() => setFocusedId(title.titleId)}
                onPress={() => {
                  if (title.canUninstall && !removing.has(title.titleId)) setChosen(title);
                }}
              />
            ))}
          </View>
        </ScrollView>
      )}
      <View
        style={{
          position: 'absolute',
          left: screen.width - screen.margin - SIDE_WIDTH,
          top: TOP,
          width: SIDE_WIDTH,
          padding: 30,
          gap: 30,
          borderRadius: radius.card,
          ...glass.panel,
        }}
      >
        <Text style={type.strong}>{t`Discos`}</Text>
        {shown.length === 0 ? (
          <Text style={type.small}>{t`La consola no informa de su espacio.`}</Text>
        ) : (
          shown.map((disk) => <DiskUsage key={disk.root} disk={disk} width={SIDE_WIDTH - 62} />)
        )}
        {limited ? (
          <Text style={type.small}>
            {t`Para ver lo que ocupa cada juego y desinstalarlo hace falta ShadowMount+ en marcha.`}
          </Text>
        ) : null}
      </View>
      <Hints
        hints={[
          ...(canRemove ? ([['cross', t`Desinstalar`]] as const) : []),
          ['circle', t`Volver`],
        ]}
      />
      {chosen === null ? null : <UninstallDialog title={chosen} onClose={() => setChosen(null)} />}
    </Overlay>
  );
}
