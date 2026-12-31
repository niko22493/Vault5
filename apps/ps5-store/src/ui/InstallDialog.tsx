import type { GameDetail } from '@vault5/contracts';
import { FocusScope, Pressable, ScrollView, Text, View } from '@ps5-react/core';
import { useState } from 'react';
import { formatBytes } from '../domain/format.ts';
import { addonLabel, isFinished, type QueueJob, type Selection } from '../domain/queue.ts';
import { Icon } from './icons.tsx';
import { BLEED, color, radius, type } from './theme.ts';
import { Button, Dialog, Ring, useFocused } from './widgets.tsx';

const WIDTH = 980;
const ROW_WIDTH = WIDTH - 104 - 2;
const ROW_HEIGHT = 76;
const ROW_GAP = 14;
const VISIBLE_ROWS = 6;

function Option(props: {
  label: string;
  detail: string;
  checked: boolean;
  autoFocus: boolean;
  onPress: () => void;
}) {
  const { label, detail, checked } = props;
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
        backgroundColor: color.raised,
      }}
    >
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
      <Text numberOfLines={1} style={[type.label, { flex: 1 }]}>
        {label}
      </Text>
      <Text style={type.small}>{detail}</Text>
      {focused ? <Ring corner={radius.card} /> : null}
    </Pressable>
  );
}

/** Elige entre el juego, sus actualizaciones y sus DLC. */
export function InstallDialog(props: {
  game: GameDetail;
  /** Los de este juego. */
  jobs: QueueJob[];
  onInstall: (selection: Selection) => void;
  onClose: () => void;
}) {
  const { game, jobs } = props;
  const files = [
    { id: game.id, label: 'Juego', sizeBytes: game.sizeBytes },
    ...game.addons.map((addon) => ({
      id: addon.id,
      label: addon.kind === 'dlc' ? `DLC: ${addonLabel(addon)}` : addonLabel(addon),
      sizeBytes: addon.sizeBytes,
    })),
  ];
  const stateOf = (id: string) => jobs.find((job) => job.id.endsWith(`:${id}`));
  const [chosen, setChosen] = useState<string[]>(() => {
    // Con la actualización más nueva basta: es la primera.
    const newest = game.addons.find(({ kind }) => kind === 'update');
    return [game.id, ...(newest ? [newest.id] : [])].filter(
      (id) => stateOf(id)?.state !== 'completed',
    );
  });
  const toggle = (id: string) =>
    setChosen((ids) => (ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]));
  const total = files
    .filter(({ id }) => chosen.includes(id))
    .reduce((sum, { sizeBytes }) => sum + (sizeBytes ?? 0), 0);
  const rows = Math.min(files.length, VISIBLE_ROWS);

  const detail = (id: string, sizeBytes: number | null) => {
    const job = stateOf(id);
    if (job?.state === 'completed') return `Instalado, ${formatBytes(sizeBytes)}`;
    return job && !isFinished(job) ? 'En la cola' : formatBytes(sizeBytes);
  };

  return (
    <Dialog width={WIDTH} onClose={props.onClose}>
      <Text numberOfLines={2} style={type.title}>
        {`Instalar ${game.title}`}
      </Text>
      <ScrollView
        style={{
          width: ROW_WIDTH + BLEED * 2,
          height: rows * (ROW_HEIGHT + ROW_GAP) - ROW_GAP + BLEED * 2,
          marginLeft: -BLEED,
        }}
      >
        <View style={{ padding: BLEED, gap: ROW_GAP }}>
          {files.map(({ id, label, sizeBytes }, index) => (
            <Option
              key={id}
              label={label}
              detail={detail(id, sizeBytes)}
              checked={chosen.includes(id)}
              autoFocus={index === 0}
              onPress={() => toggle(id)}
            />
          ))}
        </View>
      </ScrollView>
      {/* Como fila, al bajar desde la lista se llega a «Instalar». */}
      <FocusScope row>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 26, marginTop: 10 }}>
          <Button
            primary
            label={chosen.length === 0 ? 'Elige algún paquete' : `Instalar ${formatBytes(total)}`}
            onPress={() => {
              if (chosen.length === 0) return;
              props.onClose();
              props.onInstall({
                game: chosen.includes(game.id),
                addonIds: chosen.filter((id) => id !== game.id),
              });
            }}
          />
          <Button label="Cancelar" onPress={props.onClose} />
        </View>
      </FocusScope>
    </Dialog>
  );
}
