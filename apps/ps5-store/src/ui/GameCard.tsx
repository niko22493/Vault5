import type { GameSummary } from '@vault5/contracts';
import { Pressable, Text, View } from '@ps5-react/core';
import { memo } from 'react';
import { formatBytes } from '../domain/format.ts';
import { genreName } from '../domain/genres.ts';
import { useInstalledStatus } from '../services.ts';
import { color, type } from './theme.ts';
import { BoxArt, Score, coverHeight } from './artwork.tsx';
import { Ring, useFocused } from './controls.tsx';
import { t } from '../i18n/index.ts';

/** Alto de lo que va bajo la carátula: género, dos líneas de título y tamaño. */
export const CARD_TEXT_HEIGHT = 148;

export const GameCard = memo(function GameCard(props: {
  game: GameSummary;
  coverUrl: string | null;
  width: number;
  autoFocus: boolean;
  onFocus?: (game: GameSummary) => void;
  onOpen: (game: GameSummary) => void;
}) {
  const { game, width } = props;
  const status = useInstalledStatus(game.titleId);
  const [focused, focusProps] = useFocused();
  return (
    <Pressable
      autoFocus={props.autoFocus}
      onFocus={() => {
        focusProps.onFocus();
        props.onFocus?.(game);
      }}
      onBlur={focusProps.onBlur}
      onPress={() => props.onOpen(game)}
      style={{ width }}
    >
      <View style={{ width, height: coverHeight(width) }}>
        <BoxArt
          url={props.coverUrl}
          ratio={game.coverRatio}
          title={game.title}
          platform={game.platform}
          width={width}
        />
        {focused ? <Ring corner={0} /> : null}
      </View>
      <View style={{ height: CARD_TEXT_HEIGHT, paddingTop: 14 }}>
        <Text numberOfLines={1} style={[type.small, { color: color.subtle }]}>
          {game.genres[0] === undefined ? t`Sin género` : genreName(game.genres[0])}
        </Text>
        <Text numberOfLines={2} style={[type.label, { color: focused ? color.text : color.soft }]}>
          {game.title}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 5 }}>
          {game.score === null ? null : <Score value={game.score} />}
          <Text
            numberOfLines={1}
            style={[type.small, { color: status === 'update' ? color.ok : color.subtle }]}
          >
            {status === 'update'
              ? t`Hay actualización`
              : status === 'installed'
                ? t`Instalado`
                : formatBytes(game.sizeBytes)}
          </Text>
        </View>
      </View>
    </Pressable>
  );
});
