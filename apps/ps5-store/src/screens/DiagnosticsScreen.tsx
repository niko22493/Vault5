import type { CheckState, ConsoleCheck } from '@vault5/contracts';
import { Text, View } from '@ps5-react/core';
import { useEffect, useState } from 'react';
import type { ApiClient } from '../domain/api-client.ts';
import { toAppError } from '../domain/errors.ts';
import { useServices } from '../services.ts';
import { Icon, type IconName } from '../ui/icons.tsx';
import { color, contentWidth, glass, radius, screen, type } from '../ui/theme.ts';
import { Button } from '../ui/controls.tsx';
import { Overlay } from '../ui/dialogs.tsx';
import { Hints } from '../ui/pad.tsx';
import { t } from '../i18n/index.ts';

const TOP = 60;
const ROW_HEIGHT = 84;
/** Con muchos discos, para que quepan todos. */
const COMPACT_HEIGHT = 64;
const LABEL_WIDTH = 420;

const LOOK: Record<CheckState, { icon: IconName; tone: string }> = {
  ok: { icon: 'check', tone: color.ok },
  warning: { icon: 'alert', tone: color.warning },
  error: { icon: 'close', tone: color.danger },
};

function CheckRow({ check, height }: { check: ConsoleCheck; height: number }) {
  const { icon, tone } = LOOK[check.state];
  return (
    <View
      style={{
        width: contentWidth,
        height,
        paddingHorizontal: 28,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 24,
        borderRadius: radius.card,
        ...glass.panel,
      }}
    >
      <Icon name={icon} tone={tone} size={32} />
      <Text numberOfLines={1} style={[type.strong, { width: LABEL_WIDTH }]}>
        {check.label}
      </Text>
      <Text
        numberOfLines={2}
        style={[
          type.small,
          {
            width: contentWidth - LABEL_WIDTH - 140,
            color: check.state === 'ok' ? color.muted : color.text,
          },
        ]}
      >
        {check.detail}
      </Text>
    </View>
  );
}

/** Comprueba lo que necesita la tienda y deja el resultado en el panel del servidor. */
export function DiagnosticsScreen(props: { client: ApiClient | null; onClose: () => void }) {
  const { client, onClose } = props;
  const { diagnostics } = useServices();
  const [turn, setTurn] = useState(0);
  const [checks, setChecks] = useState<ConsoleCheck[]>([]);
  const [running, setRunning] = useState(true);
  const [sent, setSent] = useState('');

  useEffect(() => {
    let mounted = true;
    const run = async () => {
      setChecks([]);
      setSent('');
      setRunning(true);
      const all = await diagnostics.run(client, (check) => {
        if (mounted) setChecks((known) => [...known, check]);
      });
      if (!mounted) return;
      setRunning(false);
      if (!client) return;
      const message = await client.report(all).then(
        () => t`El resultado está también en el panel del servidor, en Consolas.`,
        (error: unknown) =>
          toAppError(error).code === 'NOT_FOUND'
            ? t`El servidor es anterior a la 0.13.0 y no guarda el resultado.`
            : t`No se ha podido enviar el resultado al servidor.`,
      );
      if (mounted) setSent(message);
    };
    void run();
    return () => {
      mounted = false;
    };
  }, [diagnostics, client, turn]);

  const problems = checks.filter(({ state }) => state !== 'ok').length;
  return (
    <Overlay solid onClose={onClose}>
      <View style={{ position: 'absolute', left: screen.margin, top: TOP, gap: 24 }}>
        <View
          style={{
            width: contentWidth,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <View style={{ width: 1200, gap: 4 }}>
            <Text style={type.title}>{t`Diagnóstico`}</Text>
            <Text numberOfLines={1} style={type.small}>
              {[
                running
                  ? t`Comprobando`
                  : problems === 0
                    ? t`Todo funciona.`
                    : t`Hay algo que revisar.`,
                sent,
              ]
                .filter(Boolean)
                .join(' ')}
            </Text>
          </View>
          <Button
            primary
            autoFocus
            label={running ? t`Comprobando` : t`Repetir`}
            onPress={() => {
              if (!running) setTurn((value) => value + 1);
            }}
          />
        </View>
        <View style={{ gap: 10 }}>
          {checks.map((check) => (
            <CheckRow
              key={check.label}
              check={check}
              height={checks.length > 8 ? COMPACT_HEIGHT : ROW_HEIGHT}
            />
          ))}
        </View>
      </View>
      <Hints hints={[['circle', t`Volver`]]} />
    </Overlay>
  );
}
