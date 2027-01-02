import { FocusScope, Pressable, Text, View } from '@ps5-react/core';
import type { ReactNode } from 'react';
import { diskLabel, type Disk } from '../domain/disks.ts';
import { formatBytes } from '../domain/format.ts';
import { SPEED_LIMITS } from '../domain/settings.ts';
import { useServices, useSettings } from '../services.ts';
import { BLEED, glass, radius, type } from './theme.ts';
import { Button, CheckBox, Pill, Ring, useFocused } from './controls.tsx';
import { Dialog } from './dialogs.tsx';
import { t } from '../i18n/index.ts';

export const WIDTH = 1120;
const INNER = WIDTH - 104 - 2;

export const speedLabel = (limit: number): string =>
  limit === 0 ? t`Sin límite` : `${formatBytes(limit)}/s`;

/** Una fila de opciones con su explicación. Al bajar se pasa a la siguiente, no a otra opción. */
export function Choices(props: { title: string; note: string; children: ReactNode }) {
  return (
    <View style={{ width: INNER, gap: 12, marginTop: 14 }}>
      <Text style={type.strong}>{props.title}</Text>
      <FocusScope row>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: BLEED + 6 }}>
          {props.children}
        </View>
      </FocusScope>
      <Text style={type.small}>{props.note}</Text>
    </View>
  );
}

/** Algo que se activa o no, con su explicación. */
export function Toggle(props: {
  title: string;
  note: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { title, note, checked, onChange } = props;
  const [focused, focusProps] = useFocused();
  return (
    <Pressable
      {...focusProps}
      onPress={() => onChange(!checked)}
      style={{
        width: INNER,
        marginTop: 20,
        padding: 22,
        flexDirection: 'row',
        gap: 22,
        borderRadius: radius.card,
        ...glass.control,
      }}
    >
      <CheckBox checked={checked} />
      <View style={{ width: INNER - 110, gap: 4 }}>
        <Text style={type.label}>{title}</Text>
        <Text style={type.small}>{note}</Text>
      </View>
      {focused ? <Ring corner={radius.card} /> : null}
    </Pressable>
  );
}

/** Velocidad, disco y modo de las descargas. Los cambios se aplican al momento. */
export function DownloadSettings({ disks, onClose }: { disks: Disk[]; onClose: () => void }) {
  const { settings, canInstallLive } = useServices();
  const { maxBytesPerSecond, disk, live } = useSettings();
  // El elegido aparece aunque se haya desconectado: si no, no se sabría dónde se iban a guardar.
  const options = [
    ...disks.map(({ root, label, free }) => ({
      root,
      label: t`${label}: ${formatBytes(free)} libres`,
    })),
    ...(disks.some(({ root }) => root === disk)
      ? []
      : [{ root: disk, label: t`${diskLabel(disk)}: no conectado` }]),
  ];
  return (
    <Dialog width={WIDTH} onClose={onClose}>
      <Text style={type.title}>{t`Ajustes de las descargas`}</Text>
      <Choices
        title={t`Límite de velocidad`}
        note={t`Deja parte de la red libre para los demás aparatos de casa.`}
      >
        {SPEED_LIMITS.map((limit) => (
          <Pill
            key={limit}
            label={speedLabel(limit)}
            selected={limit === maxBytesPerSecond}
            autoFocus={limit === maxBytesPerSecond}
            onPress={() => settings.change({ maxBytesPerSecond: limit })}
          />
        ))}
      </Choices>
      <Choices
        title={t`Guardar las descargas en`}
        note={t`Vale para lo que añadas desde ahora. Los paquetes se instalan después donde diga la consola; las imágenes y carpetas se quedan en ese disco.`}
      >
        {options.map(({ root, label }) => (
          <Pill
            key={root}
            label={label}
            selected={root === disk}
            onPress={() => settings.change({ disk: root })}
          />
        ))}
      </Choices>
      {canInstallLive ? (
        <Toggle
          title={t`Modo directo (en pruebas)`}
          note={t`Instalar los paquetes mientras se descargan, sin guardarlos antes. No se pueden pausar ni cancelar desde aquí, y no les afecta el límite de velocidad.`}
          checked={live}
          onChange={(checked) => settings.change({ live: checked })}
        />
      ) : null}
      <View style={{ marginTop: 20 }}>
        <Button primary label={t`Listo`} onPress={onClose} />
      </View>
    </Dialog>
  );
}
