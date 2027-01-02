import { Text, View } from '@ps5-react/core';
import type { AddonKind, GameDetail, IntegrityState } from '@vault5/contracts';
import { memo } from 'react';
import { formatBytes, formatDate, plural } from '../../domain/format.ts';
import { excerpt, paragraphs } from '../../domain/text.ts';
import { msg, t, tr } from '../../i18n/index.ts';
import { FORMAT_LABEL } from '../../ui/artwork.tsx';
import { Ring, useFocused } from '../../ui/controls.tsx';
import { color, contentWidth, glass, radius, screen, type } from '../../ui/theme.ts';

const INTEGRITY: Record<IntegrityState, string> = {
  verified: msg`Verificada`,
  unverified: msg`Sin verificar`,
  mismatch: msg`El hash no coincide`,
};

function Fact({ label, value }: { label: string; value: string | null }) {
  return (
    <View style={{ width: 250, gap: 2 }}>
      <Text style={[type.small, { color: color.subtle }]}>{label}</Text>
      <Text numberOfLines={2} style={type.label}>
        {value ?? t`Desconocido`}
      </Text>
    </View>
  );
}

function count(game: GameDetail, kind: AddonKind, one: string, many: string): string {
  const { length } = game.addons.filter((addon) => addon.kind === kind);
  return length === 0 ? '' : plural(length, one, many);
}

/** Enfocable aunque no haga nada: así la pantalla baja hasta aquí. */
export const About = memo(function About({ game }: { game: GameDetail }) {
  const [focused, focusProps] = useFocused();
  // Arriba ya se lee la descripción si cabe entera.
  const long = excerpt(game.description) !== game.description.replace(/\s+/g, ' ').trim();
  const texts = [...(long ? paragraphs(game.description) : []), ...paragraphs(game.notes)];
  return (
    <View
      {...focusProps}
      focusable
      scrollAnchor
      style={{
        marginLeft: screen.margin,
        marginTop: 34,
        width: contentWidth,
        padding: 36,
        gap: 26,
        borderRadius: radius.card,
        ...glass.panel,
      }}
    >
      <Text style={type.section}>{t`Información`}</Text>
      {texts.length === 0 ? null : (
        // Con `maxWidth`, el motor mide el texto a todo lo ancho, y el panel se queda corto.
        <View style={{ width: 1240, gap: 12 }}>
          {texts.map((text, index) => (
            <Text key={index} style={[type.body, { color: color.muted }]}>
              {text}
            </Text>
          ))}
        </View>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 22, columnGap: 36 }}>
        <Fact label={t`Compañía`} value={game.developer} />
        <Fact label="ID" value={game.titleId} />
        <Fact label={t`Versión`} value={game.version} />
        <Fact label={t`Tamaño`} value={formatBytes(game.sizeBytes)} />
        {game.minFirmware === null ? null : (
          <Fact label={t`Firmware mínimo`} value={game.minFirmware} />
        )}
        {game.format === 'pkg' ? null : (
          <Fact label={t`Formato`} value={tr(FORMAT_LABEL[game.format])} />
        )}
        <Fact label={t`Añadido`} value={formatDate(game.addedAt)} />
        <Fact label={t`Integridad`} value={tr(INTEGRITY[game.integrity])} />
        {game.addons.length === 0 ? null : (
          <Fact
            label={t`Extras`}
            value={[
              count(game, 'update', t`actualización`, t`actualizaciones`),
              count(game, 'dlc', 'DLC', 'DLC'),
            ]
              .filter(Boolean)
              .join(', ')}
          />
        )}
      </View>
      {focused ? <Ring corner={radius.card} /> : null}
    </View>
  );
});
