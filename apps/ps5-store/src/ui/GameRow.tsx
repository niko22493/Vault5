import type { GameSummary } from '@vault5/contracts';
import { FocusScope, ScrollView, Text, View } from '@ps5-react/core';
import { memo } from 'react';
import type { ApiClient } from '../domain/api-client.ts';
import { CARD_TEXT_HEIGHT, GameCard } from './GameCard.tsx';
import { BLEED, contentWidth, type } from './theme.ts';
import { coverHeight } from './artwork.tsx';

const CARD_WIDTH = 214;
const CARD_GAP = 28;

/**
 * Fila de juegos que se recorre de lado. Sobresale `BLEED` por cada lado del margen. No se vuelve a
 * dibujar con cada movimiento del foco, aunque lo haga la pantalla.
 */
export const GameRow = memo(function GameRow(props: {
  title: string;
  games: GameSummary[];
  client: ApiClient;
  onOpen: (game: GameSummary) => void;
  onFocus?: (game: GameSummary) => void;
}) {
  const { title, games, client, onFocus } = props;
  return (
    <View scrollAnchor style={{ paddingBottom: 36 }}>
      <Text numberOfLines={1} style={[type.section, { marginLeft: BLEED, marginBottom: 6 }]}>
        {title}
      </Text>
      <FocusScope row>
        <ScrollView
          horizontal
          style={{
            width: contentWidth + BLEED * 2,
            height: coverHeight(CARD_WIDTH) + CARD_TEXT_HEIGHT + BLEED * 2,
          }}
        >
          <View
            style={{
              // Sin un ancho explícito, la consola no sabe que hay más que desplazar.
              width: games.length * (CARD_WIDTH + CARD_GAP) - CARD_GAP + BLEED * 2,
              flexDirection: 'row',
              gap: CARD_GAP,
              padding: BLEED,
            }}
          >
            {games.map((game) => (
              <GameCard
                key={game.id}
                game={game}
                coverUrl={game.coverPath === null ? null : client.url(game.coverPath)}
                width={CARD_WIDTH}
                autoFocus={false}
                {...(onFocus ? { onFocus } : {})}
                onOpen={props.onOpen}
              />
            ))}
          </View>
        </ScrollView>
      </FocusScope>
    </View>
  );
});
