import type { GameSummary } from '@vault5/contracts';
import { Pressable, Text, View } from '@ps5-react/core';
import { memo } from 'react';
import { formatBytes } from '../domain/format.ts';
import { color, radius, type } from './theme.ts';
import { Artwork, Ring, Score, useFocused } from './widgets.tsx';

export const PLATFORM_LABEL = { ps4: 'PS4', ps5: 'PS5' } as const;

/** Alto de lo que va bajo la carátula: género, dos líneas de título y tamaño. */
export const CARD_TEXT_HEIGHT = 148;
export const coverHeight = (width: number) => Math.round((width * 4) / 3);

export const GameCard = memo(function GameCard(props: {
  game: GameSummary;
  coverUrl: string | null;
  width: number;
  autoFocus: boolean;
  onFocus?: (game: GameSummary) => void;
  onOpen: (game: GameSummary) => void;
}) {
  const { game, width } = props;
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
        <Artwork
          url={props.coverUrl}
          title={game.title}
          width={width}
          height={coverHeight(width)}
        />
        {focused ? <Ring corner={radius.cover} /> : null}
      </View>
      <View style={{ height: CARD_TEXT_HEIGHT, paddingTop: 14 }}>
        <Text numberOfLines={1} style={[type.small, { color: color.subtle }]}>
          {game.genres[0] ?? PLATFORM_LABEL[game.platform]}
        </Text>
        <Text numberOfLines={2} style={[type.label, { color: focused ? color.text : color.soft }]}>
          {game.title}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 5 }}>
          {game.score === null ? null : <Score value={game.score} />}
          <Text style={[type.small, { color: color.subtle }]}>{formatBytes(game.sizeBytes)}</Text>
        </View>
      </View>
    </Pressable>
  );
});
