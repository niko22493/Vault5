import type { Discover, DiscoverRow, GameSummary } from '@vault5/contracts';
import { FocusScope, Image, Pressable, ScrollView, Text, View } from '@ps5-react/core';
import { memo, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { ApiClient } from '../domain/api-client.ts';
import type { Loader } from '../domain/loader.ts';
import { excerpt } from '../domain/text.ts';
import { useFavorites } from '../services.ts';
import { CARD_TEXT_HEIGHT, GameCard } from '../ui/GameCard.tsx';
import { Countdown, SlideIn } from '../ui/motion.tsx';
import {
  BLEED,
  color,
  contentHeight,
  contentWidth,
  glass,
  radius,
  screen,
  solid,
  type,
} from '../ui/theme.ts';
import {
  Artwork,
  Backdrop,
  Button,
  Hints,
  Notice,
  PLATFORM_LABEL,
  Ring,
  SECTION_HINT,
  coverHeight,
  useFocused,
} from '../ui/widgets.tsx';
import { genreName } from '../domain/genres.ts';
import { msg, t, tr } from '../i18n/index.ts';

/** Las filas que elige el servidor. Las demás son colecciones, con el nombre que les dio alguien. */
const ROW_TITLE: Record<string, string> = {
  recent: msg`Añadidos recientemente`,
  picks: msg`Quizá te guste`,
  rated: msg`Mejor valorados`,
};

function rowTitle({ id, title }: DiscoverRow): string {
  if (id.startsWith('genre:')) return genreName(title);
  return tr(ROW_TITLE[id] ?? '') || title;
}

const HERO_HEIGHT = 570;
const LIST_WIDTH = 440;
const HERO_WIDTH = contentWidth - LIST_WIDTH - 40;
/** Lo que dura cada juego destacado. */
const TURN_MS = 8000;
const THUMB = { width: 132, height: 74 };
const ITEM_PADDING = 14;
const ITEM_GAP = 18;
const ITEM_TEXT = LIST_WIDTH - ITEM_PADDING * 2 - ITEM_GAP - THUMB.width;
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
        fadeRight
        url={game.backdropPath === null ? null : client.url(game.backdropPath)}
        width={HERO_WIDTH}
        height={HERO_HEIGHT}
      />
      <View style={{ width: 780, gap: 14, paddingBottom: 26 }}>
        {/* Los botones quedan fuera: si se volvieran a crear en cada cambio, perderían el foco. */}
        <SlideIn key={game.id} fade axis="y" from={22} duration={520}>
          <View style={{ gap: 14 }}>
            <Text numberOfLines={1} style={type.small}>
              {game.genres.length > 0
                ? game.genres.map(genreName).join(', ')
                : PLATFORM_LABEL[game.platform]}
            </Text>
            <Text numberOfLines={2} style={type.hero}>
              {game.title}
            </Text>
            {game.description === '' ? null : (
              <Text numberOfLines={3} style={[type.body, { color: color.muted }]}>
                {excerpt(game.description)}
              </Text>
            )}
          </View>
        </SlideIn>
        <View style={{ flexDirection: 'row', gap: 26, marginTop: 16 }}>
          <Button
            primary
            autoFocus
            label={t`Ver ficha`}
            onFocus={onFocus}
            onPress={() => onOpen(game)}
          />
          <Button
            icon={favorite ? 'heartFull' : 'heart'}
            label={favorite ? t`En favoritos` : t`Añadir a favoritos`}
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
  /** Si es el actual y el carrusel está en marcha, qué hacer cuando se acabe su tiempo. */
  onTurn: (() => void) | null;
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
        paddingHorizontal: ITEM_PADDING,
        flexDirection: 'row',
        alignItems: 'center',
        gap: ITEM_GAP,
        borderRadius: radius.card,
        ...(selected ? glass.control : solid(color.canvas)),
      }}
    >
      <Artwork
        url={image === null ? null : client.url(image)}
        title={game.title}
        {...THUMB}
        corner={8}
      />
      <View style={{ width: ITEM_TEXT, gap: 9 }}>
        <Text
          numberOfLines={props.onTurn ? 1 : 2}
          style={[type.label, { color: selected ? color.text : color.muted }]}
        >
          {game.title}
        </Text>
        {props.onTurn ? (
          <Countdown width={ITEM_TEXT} duration={TURN_MS} onEnd={props.onTurn} />
        ) : null}
      </View>
      {focused ? <Ring corner={radius.card} /> : null}
    </Pressable>
  );
}

/** Con cada movimiento del foco cambia la pantalla, pero no las filas. */
const Row = memo(function Row(props: {
  row: DiscoverRow;
  client: ApiClient;
  onOpen: Open;
  onFocus: Open;
}) {
  const { row, client } = props;
  return (
    <View scrollAnchor style={{ paddingBottom: 36 }}>
      <Text numberOfLines={1} style={[type.section, { marginLeft: BLEED, marginBottom: 6 }]}>
        {rowTitle(row)}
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
});

function Showcase(props: {
  discover: Discover;
  client: ApiClient;
  /** Falso cuando algo tapa la pantalla. */
  active: boolean;
  onOpen: Open;
  onFocus: Open;
}) {
  const { discover, client, onOpen, onFocus } = props;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Mientras se elige en la lista o se miran las filas, el carrusel espera.
  const [onHero, setOnHero] = useState(true);
  const { featured, rows } = discover;
  const index = Math.max(
    0,
    featured.findIndex((game) => game.id === selectedId),
  );
  const selected = featured[index];
  const next = featured[(index + 1) % featured.length];
  const nextImage = next?.backdropPath ? client.url(next.backdropPath) : null;
  useEffect(() => {
    if (nextImage === null) return;
    // Si no se puede adelantar, se cargará al mostrarla.
    Image.prefetch(nextImage, { width: HERO_WIDTH, height: HERO_HEIGHT }).catch(() => undefined);
  }, [nextImage]);
  const focusCard = useCallback(
    (game: GameSummary) => {
      setOnHero(false);
      onFocus(game);
    },
    [onFocus],
  );
  if (!selected || !next) return null;
  const turning = props.active && onHero && featured.length > 1;
  const turn = () => {
    setSelectedId(next.id);
    onFocus(next);
  };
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
          <Hero
            game={selected}
            client={client}
            onOpen={onOpen}
            onFocus={(game) => {
              setOnHero(true);
              onFocus(game);
            }}
          />
        </FocusScope>
        <FocusScope>
          <View style={{ width: LIST_WIDTH, justifyContent: 'center', gap: 13 }}>
            {featured.map((game) => (
              <FeaturedItem
                key={game.id}
                game={game}
                client={client}
                selected={game.id === selected.id}
                onTurn={turning && game.id === selected.id ? turn : null}
                onFocus={() => {
                  setOnHero(false);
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
        <Row key={row.id} row={row} client={client} onOpen={onOpen} onFocus={focusCard} />
      ))}
    </ScrollView>
  );
}

export function DiscoverScreen(props: {
  loader: Loader<Discover>;
  client: ApiClient;
  active: boolean;
  onOpen: Open;
}) {
  const { loader, client, active, onOpen } = props;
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
        <Showcase
          discover={data}
          client={client}
          active={active}
          onOpen={onOpen}
          onFocus={setFocused}
        />
      ) : data ? (
        <Notice
          style={notice}
          title={t`Todavía no hay juegos`}
          message={t`Añade un origen y escanéalo desde el panel web del servidor.`}
          action={{ label: t`Volver a mirar`, onPress: () => void loader.reload() }}
        />
      ) : error ? (
        <Notice
          style={notice}
          title={t`No se pudo abrir Descubrir`}
          message={
            error.code === 'NOT_FOUND'
              ? t`Este servidor es anterior a Descubrir. Actualízalo a la 0.2 o entra en Biblioteca con R1.`
              : error.message
          }
          action={{ label: t`Reintentar`, onPress: () => void loader.reload() }}
        />
      ) : (
        <Notice style={notice} title={t`Buscando novedades`} />
      )}
      <Hints
        hints={[
          ['cross', t`Elegir`],
          ...(focused ? ([['square', t`Favorito`]] as const) : []),
          ...SECTION_HINT,
        ]}
      />
    </FocusScope>
  );
}
