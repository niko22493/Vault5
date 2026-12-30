import type { GameSort, GameSummary, GenreCount } from '@vault5/contracts';
import { FocusScope, Keyboard, ScrollView, Text, View, VirtualList } from '@ps5-react/core';
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { ApiClient } from '../domain/api-client.ts';
import { Catalog, SORT_CYCLE, type Filters } from '../domain/catalog.ts';
import { plural } from '../domain/format.ts';
import { useFavorites } from '../services.ts';
import { CARD_TEXT_HEIGHT, GameCard, PLATFORM_LABEL, coverHeight } from '../ui/GameCard.tsx';
import { BLEED, color, contentHeight, contentWidth, screen, type } from '../ui/theme.ts';
import { Button, Hints, Notice, Overlay, Pill, SECTION_HINT } from '../ui/widgets.tsx';

/** VirtualList mide en una pantalla lógica de 1280 px; el resto de la interfaz, en píxeles. */
const LIST_SCALE = screen.width / 1280;
const COLUMNS = 6;
const GAP = 32;
const CARD_WIDTH = Math.floor((contentWidth - GAP * (COLUMNS - 1)) / COLUMNS);
const HEADING_HEIGHT = 84;
const DRAWER_WIDTH = 720;

const SORT_LABEL: Record<GameSort, string> = {
  title: 'Título',
  recent: 'Más recientes',
  score: 'Mejor valorados',
  size: 'Más grandes',
};

/** Ejemplo: «juegos de PS5 de Aventura con «noche»». */
function describeFilters({ platform, genre, search }: Filters): string {
  return [
    'juegos',
    platform === null ? '' : ` de ${PLATFORM_LABEL[platform]}`,
    genre === null ? '' : ` de ${genre}`,
    search === '' ? '' : ` con «${search}»`,
  ].join('');
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ gap: 16 }}>
      <Text style={type.small}>{title}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>{children}</View>
    </View>
  );
}

/** Los cambios se aplican al momento: la cuenta de juegos y la cuadrícula de detrás responden. */
function FilterDrawer(props: { catalog: Catalog; client: ApiClient; onClose: () => void }) {
  const { catalog, client, onClose } = props;
  const { filters, total, status } = useSyncExternalStore(catalog.subscribe, () => catalog.state);
  const [genres, setGenres] = useState<GenreCount[]>([]);
  useEffect(() => {
    let mounted = true;
    // Sin géneros se puede filtrar igual por lo demás; un servidor 0.1 no los tiene.
    client.genres().then(
      (found) => mounted && setGenres(found.slice(0, 18)),
      () => undefined,
    );
    return () => {
      mounted = false;
    };
  }, [client]);

  const search = async () => {
    if (!Keyboard.available || Keyboard.isOpen) return;
    const result = await Keyboard.open({
      title: 'Buscar juegos',
      placeholder: 'Título o ID',
      text: filters.search,
      maxLength: 60,
      enter: 'search',
    });
    if (result.status === 'done') void catalog.filter({ search: result.text.trim() });
  };

  return (
    <Overlay onClose={onClose}>
      <View
        style={{
          position: 'absolute',
          left: screen.width - DRAWER_WIDTH,
          top: 0,
          width: DRAWER_WIDTH,
          height: screen.height,
          backgroundColor: '#0c0c0e',
        }}
      >
        <ScrollView style={{ width: DRAWER_WIDTH, height: screen.height - screen.footer }}>
          <View style={{ padding: 56, gap: 40 }}>
            <Text style={type.title}>Filtros</Text>
            <Group title="Buscar">
              <Pill
                autoFocus
                icon="search"
                label={filters.search === '' ? 'Título o ID' : filters.search}
                selected={filters.search !== ''}
                onPress={() => void search()}
              />
            </Group>
            <Group title="Ordenar por">
              {SORT_CYCLE.map((sort) => (
                <Pill
                  key={sort}
                  label={SORT_LABEL[sort]}
                  selected={filters.sort === sort}
                  onPress={() => void catalog.filter({ sort })}
                />
              ))}
            </Group>
            <Group title="Plataforma">
              {([null, 'ps5', 'ps4'] as const).map((platform) => (
                <Pill
                  key={platform ?? 'all'}
                  label={platform === null ? 'Todas' : PLATFORM_LABEL[platform]}
                  selected={filters.platform === platform}
                  onPress={() => void catalog.filter({ platform })}
                />
              ))}
            </Group>
            {genres.length === 0 ? null : (
              <Group title="Género">
                <Pill
                  label="Todos"
                  selected={filters.genre === null}
                  onPress={() => void catalog.filter({ genre: null })}
                />
                {genres.map(({ name }) => (
                  <Pill
                    key={name}
                    label={name}
                    selected={filters.genre === name}
                    onPress={() => void catalog.filter({ genre: name })}
                  />
                ))}
              </Group>
            )}
            <View style={{ flexDirection: 'row', gap: 26 }}>
              <Button
                primary
                label={
                  status === 'ready' ? `Ver ${plural(total, 'juego', 'juegos')}` : 'Ver juegos'
                }
                onPress={onClose}
              />
              <Button label="Quitar filtros" onPress={() => void catalog.clearFilters()} />
            </View>
          </View>
        </ScrollView>
      </View>
      <Hints
        hints={[
          ['cross', 'Elegir'],
          ['circle', 'Cerrar'],
        ]}
      />
    </Overlay>
  );
}

function GameGrid(props: {
  title: string;
  catalog: Catalog;
  client: ApiClient;
  onOpen: (game: GameSummary) => void;
  /** Solo en Favoritos: los que siguen marcados. */
  only?: readonly string[];
}) {
  const { title, catalog, client, onOpen, only } = props;
  const state = useSyncExternalStore(catalog.subscribe, () => catalog.state);
  const favorites = useFavorites();
  const [focusedGame, setFocusedGame] = useState<GameSummary | null>(null);
  const [filtering, setFiltering] = useState(false);
  const { filters, status } = state;
  const { filtered } = catalog;
  const items = useMemo(
    () => (only ? state.items.filter(({ id }) => only.includes(id)) : state.items),
    [state.items, only],
  );
  const total = only && !filtered ? items.length : state.total;

  const renderItem = useCallback(
    ({ item, index }: { item: GameSummary; index: number }) => (
      <GameCard
        game={item}
        coverUrl={item.coverPath === null ? null : client.url(item.coverPath)}
        width={CARD_WIDTH}
        autoFocus={index === 0}
        onFocus={setFocusedGame}
        onOpen={onOpen}
      />
    ),
    [client, onOpen],
  );
  const loadMore = useCallback(() => void catalog.loadMore(), [catalog]);

  return (
    <FocusScope
      onAction={(action) => {
        if (action === 'triangle') setFiltering(true);
        else if (action === 'square' && focusedGame) favorites.toggle(focusedGame.id);
        else return false;
        return true;
      }}
      onBack={() => {
        if (!filtered) return false;
        void catalog.clearFilters();
        return true;
      }}
    >
      <View
        style={{
          position: 'absolute',
          left: screen.margin,
          top: screen.header,
          width: contentWidth,
          height: HEADING_HEIGHT,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 20,
        }}
      >
        <Text style={type.title}>{title}</Text>
        <Text numberOfLines={1} style={[type.label, { flex: 1, color: color.subtle }]}>
          {status === 'ready' ? plural(total, 'juego', 'juegos') : ''}
        </Text>
        <Pill
          icon="sliders"
          label={filtered ? 'Filtros activos' : 'Filtros'}
          button="triangle"
          onPress={() => setFiltering(true)}
        />
        <Pill
          icon="sort"
          label={SORT_LABEL[filters.sort]}
          onPress={() => void catalog.nextSort()}
        />
      </View>
      <View
        style={{
          position: 'absolute',
          left: screen.margin - BLEED,
          top: screen.header + HEADING_HEIGHT,
          width: contentWidth + BLEED * 2,
          height: contentHeight - HEADING_HEIGHT,
        }}
      >
        {status === 'loading' ? (
          <Notice title="Abriendo la biblioteca" style={{ marginLeft: BLEED, marginTop: 40 }} />
        ) : status === 'error' ? (
          <Notice
            style={{ marginLeft: BLEED, marginTop: 40 }}
            title="No se pudo abrir la biblioteca"
            message={state.error?.message ?? ''}
            action={{ label: 'Reintentar', onPress: () => void catalog.reload() }}
          />
        ) : items.length === 0 ? (
          filtered ? (
            <Notice
              style={{ marginLeft: BLEED, marginTop: 40 }}
              title="Ningún juego coincide"
              message={`No hay ${describeFilters(filters)}.`}
              action={{ label: 'Quitar filtros', onPress: () => void catalog.clearFilters() }}
            />
          ) : only ? (
            <NoFavorites />
          ) : (
            <Notice
              style={{ marginLeft: BLEED, marginTop: 40 }}
              title="La biblioteca está vacía"
              message="Añade un origen y escanéalo desde el panel web del servidor."
              action={{ label: 'Volver a mirar', onPress: () => void catalog.reload() }}
            />
          )
        ) : (
          <ScrollView
            style={{
              width: contentWidth + BLEED * 2,
              height: contentHeight - HEADING_HEIGHT,
              padding: BLEED,
            }}
          >
            <VirtualList
              data={items}
              renderItem={renderItem}
              keyExtractor={(game) => game.id}
              itemHeight={(coverHeight(CARD_WIDTH) + CARD_TEXT_HEIGHT) / LIST_SCALE}
              numColumns={COLUMNS}
              rowGap={20 / LIST_SCALE}
              columnGap={GAP / LIST_SCALE}
              onEndReached={loadMore}
            />
          </ScrollView>
        )}
      </View>
      <Hints
        hints={[
          ['cross', 'Elegir'],
          ['triangle', 'Filtros'],
          ...(focusedGame && items.length > 0 ? ([['square', 'Favorito']] as const) : []),
          ...(filtered ? ([['circle', 'Quitar filtros']] as const) : []),
          ...SECTION_HINT,
        ]}
      />
      {filtering ? (
        <FilterDrawer catalog={catalog} client={client} onClose={() => setFiltering(false)} />
      ) : null}
    </FocusScope>
  );
}

function NoFavorites() {
  return (
    <Notice
      style={{ marginLeft: BLEED, marginTop: 40 }}
      title="Aún no tienes favoritos"
      message="Pulsa Cuadrado sobre cualquier juego para guardarlo aquí."
    />
  );
}

export function LibraryScreen(props: {
  catalog: Catalog;
  client: ApiClient;
  onOpen: (game: GameSummary) => void;
}) {
  return <GameGrid title="Biblioteca" {...props} />;
}

export function FavoritesScreen(props: { client: ApiClient; onOpen: (game: GameSummary) => void }) {
  const { client } = props;
  const { ids } = useFavorites();
  // Se piden una vez al entrar; los que se desmarcan después desaparecen sin recargar.
  const [initial] = useState(() => [...ids]);
  const catalog = useMemo(() => new Catalog(client, { ids: initial }), [client, initial]);
  useEffect(() => void catalog.reload(), [catalog]);
  return <GameGrid title="Favoritos" catalog={catalog} only={ids} {...props} />;
}
