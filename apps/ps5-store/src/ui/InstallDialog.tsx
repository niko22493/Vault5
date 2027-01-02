import { compareVersions, type GameDetail } from '@vault5/contracts';
import { FocusScope, Pressable, ScrollView, Text, View } from '@ps5-react/core';
import { useState } from 'react';
import { needsNewer } from '../domain/firmware.ts';
import { formatBytes } from '../domain/format.ts';
import type { InstalledStatus } from '../domain/installed.ts';
import { addonLabel, isFinished, type QueueJob } from '../domain/queue-job.ts';
import type { Selection } from '../domain/queue.ts';
import { BLEED, color, glass, radius, type } from './theme.ts';
import { Button, CheckBox, Ring, useFocused } from './controls.tsx';
import { Dialog } from './dialogs.tsx';
import { t } from '../i18n/index.ts';

const WIDTH = 980;
const ROW_WIDTH = WIDTH - 104 - 2;
const ROW_HEIGHT = 76;
const ROW_GAP = 14;
const VISIBLE_ROWS = 6;

function Option(props: {
  label: string;
  detail: string;
  /** El servidor sabe que el fichero está mal: no se puede elegir. */
  broken: boolean;
  checked: boolean;
  autoFocus: boolean;
  onPress: () => void;
}) {
  const { label, detail, broken, checked } = props;
  const [focused, focusProps] = useFocused();
  return (
    <Pressable
      {...focusProps}
      autoFocus={props.autoFocus}
      onPress={props.onPress}
      style={{
        width: ROW_WIDTH,
        height: ROW_HEIGHT,
        paddingHorizontal: 24,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 22,
        borderRadius: radius.card,
        ...glass.control,
      }}
    >
      <CheckBox checked={checked} />
      <Text
        numberOfLines={1}
        style={[type.label, { flex: 1 }, broken ? { color: color.muted } : null]}
      >
        {label}
      </Text>
      <Text style={[type.small, broken ? { color: color.danger } : null]}>{detail}</Text>
      {focused ? <Ring corner={radius.card} /> : null}
    </Pressable>
  );
}

/** Lo que falta en la consola. De las actualizaciones basta la más nueva, que es la primera. */
function suggested(game: GameDetail, status: InstalledStatus | null): string[] {
  const update = game.addons.find(
    ({ kind, integrity }) => kind === 'update' && integrity !== 'mismatch',
  );
  if (status === null) return [game.id, ...(update ? [update.id] : [])];
  if (status === 'installed') return [];
  const patched = update && compareVersions(update.version ?? '', game.version ?? '') > 0;
  return [patched ? update.id : game.id];
}

/** Elige entre el juego, sus actualizaciones y sus DLC. */
export function InstallDialog(props: {
  game: GameDetail;
  status: InstalledStatus | null;
  /** Los de este juego. */
  jobs: QueueJob[];
  /** El de la consola, si se sabe. */
  firmware: string | null;
  onInstall: (selection: Selection) => void;
  onClose: () => void;
}) {
  const { game, status, jobs } = props;
  const files = [
    {
      id: game.id,
      label: t`Juego`,
      sizeBytes: game.sizeBytes,
      broken: false,
      minFirmware: game.minFirmware,
    },
    ...game.addons.map((addon) => ({
      id: addon.id,
      label: addon.kind === 'dlc' ? `DLC: ${addonLabel(addon)}` : addonLabel(addon),
      sizeBytes: addon.sizeBytes,
      broken: addon.integrity === 'mismatch',
      minFirmware: addon.minFirmware,
    })),
  ];
  const stateOf = (id: string) => jobs.find((job) => job.id.endsWith(`:${id}`));
  const [chosen, setChosen] = useState<string[]>(() =>
    suggested(game, status).filter((id) => stateOf(id)?.state !== 'completed'),
  );
  const toggle = (id: string) =>
    setChosen((ids) => (ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]));
  const total = files
    .filter(({ id }) => chosen.includes(id))
    .reduce((sum, { sizeBytes }) => sum + (sizeBytes ?? 0), 0);
  const rows = Math.min(files.length, VISIBLE_ROWS);

  const detail = (id: string, sizeBytes: number | null) => {
    const job = stateOf(id);
    const present = job === undefined && id === game.id && status !== null;
    if (job?.state === 'completed' || present) return t`Instalado, ${formatBytes(sizeBytes)}`;
    return job && !isFinished(job) ? t`En la cola` : formatBytes(sizeBytes);
  };

  return (
    <Dialog width={WIDTH} onClose={props.onClose}>
      <Text numberOfLines={2} style={type.title}>
        {t`Instalar ${game.title}`}
      </Text>
      <ScrollView
        style={{
          width: ROW_WIDTH + BLEED * 2,
          height: rows * (ROW_HEIGHT + ROW_GAP) - ROW_GAP + BLEED * 2,
          marginLeft: -BLEED,
        }}
      >
        <View style={{ padding: BLEED, gap: ROW_GAP }}>
          {files.map(({ id, label, sizeBytes, broken, minFirmware }, index) => (
            <Option
              key={id}
              label={label}
              detail={
                broken
                  ? t`El hash no coincide`
                  : needsNewer(minFirmware, props.firmware)
                    ? t`${detail(id, sizeBytes)}, pide el firmware ${minFirmware}`
                    : detail(id, sizeBytes)
              }
              broken={broken}
              checked={chosen.includes(id)}
              autoFocus={index === 0}
              onPress={() => {
                if (!broken) toggle(id);
              }}
            />
          ))}
        </View>
      </ScrollView>
      {/* Como fila, al bajar desde la lista se llega a «Instalar». */}
      <FocusScope row>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 26, marginTop: 10 }}>
          <Button
            primary
            label={chosen.length === 0 ? t`Elige algún paquete` : t`Instalar ${formatBytes(total)}`}
            onPress={() => {
              if (chosen.length === 0) return;
              props.onClose();
              props.onInstall({
                game: chosen.includes(game.id),
                addonIds: chosen.filter((id) => id !== game.id),
              });
            }}
          />
          <Button label={t`Cancelar`} onPress={props.onClose} />
        </View>
      </FocusScope>
    </Dialog>
  );
}
