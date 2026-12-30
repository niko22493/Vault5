import type { Discover, DiscoverRow, GameSummary } from '@vault5/contracts';
import { FocusScope, Pressable, ScrollView, Text, View } from '@ps5-react/core';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ApiClient } from '../domain/api-client.ts';
import type { Loader } from '../domain/loader.ts';
import { excerpt } from '../domain/text.ts';
import { useFavorites } from '../services.ts';
import { CARD_TEXT_HEIGHT, GameCard, PLATFORM_LABEL, coverHeight } from '../ui/GameCard.tsx';
import { BLEED, color, contentHeight, contentWidth, radius, screen, type } from '../ui/theme.ts';
import {
  Artwork,
  Backdrop,
  Button,
  Hints,
  Notice,
  Ring,
  SECTION_HINT,
  useFocused,
} from '../ui/widgets.tsx';

const HERO_HEIGHT = 570;
const LIST_WIDTH = 440;
const HERO_WIDTH = contentWidth - LIST_WIDTH - 40;
const CARD_WIDTH = 214;
const CARD_GAP = 28;

type Open = (game: GameSummary) => void;

function Hero(props: { game: GameSummary; client: ApiClient; onOpen: Open; onFocus: Open }) {
  const { game, client, onOpen } = props;
  const onFocus = () => props.onFocus(game);
  const favorites = useFavorites();
  const favorite = favorites.ids.includes(game.id);
  return (
    <View style={{ width: HERO_WIDTH, height: HERO_HEIGHT, justifyContent: 'flex-end' }}>
      <Backdrop
        url={game.backdropPath === null ? null : client.url(game.backdropPath)}
        width={HERO_WIDTH}
        height={HERO_HEIGHT}
      />
      <View style={{ width: 780, gap: 14, paddingBottom: 26 }}>
        <Text numberOfLines={1} style={type.small}>
          {game.genres.length > 0 ? game.genres.join(', ') : PLATFORM_LABEL[game.platform]}
        </Text>
        <Text numberOfLines={2} style={type.hero}>
          {game.title}
        </Text>
        {game.description === '' ? null : (
          <Text numberOfLines={3} style={[type.body, { color: color.muted }]}>
            {excerpt(game.description)}
          </Text>
        )}
        <View style={{ flexDirection: 'row', gap: 26, marginTop: 16 }}>
          <Button
            primary
            autoFocus
            label="Ver ficha"
            onFocus={onFocus}
            onPress={() => onOpen(game)}
          />
          <Button
            icon={favorite ? 'heartFull' : 'heart'}
            label={favorite ? 'En favoritos' : 'Añadir a favoritos'}
            onFocus={onFocus}
            onPress={() => favorites.toggle(game.id)}
          />
        </View>
      </View>
    </View>
  );
}

function FeaturedItem(props: {
  game: GameSummary;
  client: ApiClient;
  selected: boolean;
  onFocus: () => void;
  onOpen: Open;
}) {
  const { game, client, selected } = props;
  const [focused, focusProps] = useFocused();
  const image = game.backdropPath ?? game.coverPath;
  return (
    <Pressable
      onFocus={() => {
        focusProps.onFocus();
        props.onFocus();
      }}
      onBlur={focusProps.onBlur}
      onPress={() => props.onOpen(game)}
      style={{
        width: LIST_WIDTH,
        height: 102,
        paddingHorizontal: 14,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 18,
        borderRadius: radius.card,
        backgroundColor: selected ? color.raised : color.canvas,
      }}
    >
      <Artwork
        url={image === null ? null : client.url(image)}
        title={game.title}
        width={132}
        height={74}
        corner={8}
      />
      <Text
        numberOfLines={2}
        style={[type.label, { flex: 1, color: selected ? color.text : color.muted }]}
      >
        {game.title}
      </Text>
      {focused ? <Ring corner={radius.card} /> : null}
    </Pressable>
  );
}

function Row(props: { row: DiscoverRow; client: ApiClient; onOpen: Open; onFocus: Open }) {
  const { row, client } = props;
  return (
    <View scrollAnchor style={{ paddingBottom: 36 }}>
      <Text numberOfLines={1} style={[type.section, { marginLeft: BLEED, marginBottom: 6 }]}>
        {row.title}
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
              width: row.items.length * (CARD_WIDTH + CARD_GAP) - CARD_GAP + BLEED * 2,
              flexDirection: 'row',
              gap: CARD_GAP,
              padding: BLEED,
            }}
          >
            {row.items.map((game) => (
              <GameCard
                key={game.id}
                game={game}
                coverUrl={game.coverPath === null ? null : client.url(game.coverPath)}
                width={CARD_WIDTH}
                autoFocus={false}
                onFocus={props.onFocus}
                onOpen={props.onOpen}
              />
            ))}
          </View>
        </ScrollView>
      </FocusScope>
    </View>
  );
}

function Showcase(props: { discover: Discover; client: ApiClient; onOpen: Open; onFocus: Open }) {
  const { discover, client, onOpen, onFocus } = props;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { featured, rows } = discover;
  const selected = featured.find((game) => game.id === selectedId) ?? featured[0];
  if (!selected) return null;
  return (
    <ScrollView
      style={{
        position: 'absolute',
        left: screen.margin - BLEED,
        top: screen.header - BLEED,
        width: contentWidth + BLEED * 2,
        height: contentHeight + BLEED,
      }}
    >
      <View
        scrollAnchor
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          padding: BLEED,
          // Lo que un ScrollView deja por encima al alinear un bloque: aquí no debe haber nada.
          marginBottom: 36,
        }}
      >
        <FocusScope>
          <Hero game={selected} client={client} onOpen={onOpen} onFocus={onFocus} />
        </FocusScope>
        <FocusScope>
          <View style={{ width: LIST_WIDTH, justifyContent: 'center', gap: 13 }}>
            {featured.map((game) => (
              <FeaturedItem
                key={game.id}
                game={game}
                client={client}
                selected={game.id === selected.id}
                onFocus={() => {
                  setSelectedId(game.id);
                  onFocus(game);
                }}
                onOpen={onOpen}
              />
            ))}
          </View>
        </FocusScope>
      </View>
      {rows.map((row) => (
        <Row key={row.id} row={row} client={client} onOpen={onOpen} onFocus={onFocus} />
      ))}
    </ScrollView>
  );
}

export function DiscoverScreen(props: {
  loader: Loader<Discover>;
  client: ApiClient;
  onOpen: Open;
}) {
  const { loader, client, onOpen } = props;
  const { data, error } = useSyncExternalStore(loader.subscribe, () => loader.state);
  const { toggle } = useFavorites();
  const [focused, setFocused] = useState<GameSummary | null>(null);
  // Al volver a la sección se piden las novedades sin quitar lo que ya se ve.
  useEffect(() => void loader.reload(), [loader]);

  const notice = { marginLeft: screen.margin, marginTop: screen.header + 60 };
  return (
    <FocusScope
      onAction={(action) => {
        if (action !== 'square' || !focused) return false;
        toggle(focused.id);
        return true;
      }}
    >
      {data && data.featured.length > 0 ? (
        <Showcase discover={data} client={client} onOpen={onOpen} onFocus={setFocused} />
      ) : data ? (
        <Notice
          style={notice}
          title="Todavía no hay juegos"
          message="Añade un origen y escanéalo desde el panel web del servidor."
          action={{ label: 'Volver a mirar', onPress: () => void loader.reload() }}
        />
      ) : error ? (
        <Notice
          style={notice}
          title="No se pudo abrir Descubrir"
          message={
            error.code === 'NOT_FOUND'
              ? 'Este servidor es anterior a Descubrir. Actualízalo a la 0.2 o entra en Biblioteca con R1.'
              : error.message
          }
          action={{ label: 'Reintentar', onPress: () => void loader.reload() }}
        />
      ) : (
        <Notice style={notice} title="Buscando novedades" />
      )}
      <Hints
        hints={[
          ['cross', 'Elegir'],
          ...(focused ? ([['square', 'Favorito']] as const) : []),
          ...SECTION_HINT,
        ]}
      />
    </FocusScope>
  );
}
