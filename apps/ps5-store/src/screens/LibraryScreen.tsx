import { FocusScope, ScrollView, Text, View, VirtualList } from '@ps5-react/core';
import type { GameSummary } from '@vault5/contracts';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ApiClient } from '../domain/api-client.ts';
import { Catalog, type Filters } from '../domain/catalog.ts';
import { plural } from '../domain/format.ts';
import { genreName } from '../domain/genres.ts';
import { t, tr } from '../i18n/index.ts';
import { useFavorites, useInstalled, useProfiles, useServices } from '../services.ts';
import { CARD_TEXT_HEIGHT, GameCard } from '../ui/GameCard.tsx';
import { SEARCH_WIDTH, SearchPanel } from '../ui/SearchPanel.tsx';
import { Backdrop, coverHeight, PLATFORM_LABEL } from '../ui/artwork.tsx';
import { Notice } from '../ui/dialogs.tsx';
import { Hints, SECTION_HINT } from '../ui/pad.tsx';
import { BLEED, color, contentHeight, contentWidth, screen, type } from '../ui/theme.ts';
import {
  FilterMenu,
  HEADING_HEIGHT,
  INSTALLED_LABEL,
  type Menu,
  Toolbar,
  useGenres,
} from './library/filters.tsx';

/** VirtualList mide en una pantalla lógica de 1280 px; el resto de la interfaz, en píxeles. */
const LIST_SCALE = screen.width / 1280;

const COLUMNS = 6;

/** Con el teclado de buscar abierto. */
const SEARCH_COLUMNS = 4;

const GAP = 32;

const CARD_WIDTH = Math.floor((contentWidth - GAP * (COLUMNS - 1)) / COLUMNS);

/** Debajo de la cabecera, hasta el final de la pantalla. */
const BACKDROP = { width: screen.width, height: screen.height - screen.header };

/** Al pasar deprisa por los juegos no se carga el fondo de cada uno. */
const SETTLE_MS = 250;

/** Ejemplo: «noche», PS5, Aventura. */
function describeFilters({ platform, genre, search, installed }: Filters): string {
  return [
    search === '' ? '' : t`«${search}»`,
    platform === null ? '' : PLATFORM_LABEL[platform],
    genre === null ? '' : genreName(genre),
    installed === null ? '' : tr(INSTALLED_LABEL[installed]),
  ]
    .filter(Boolean)
    .join(', ');
}

/** El último valor que se ha mantenido un momento. Con `hold` no cambia. */
function useSettled<T>(value: T, hold: boolean): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (hold) return;
    const timer = setTimeout(() => setSettled(value), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [value, hold]);
  return settled;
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
  const [searching, setSearching] = useState(false);
  /** Qué botones se anuncian: los del teclado o los de los juegos. */
  const [typing, setTyping] = useState(false);
  const genres = useGenres(client);
  const hasInstalled = useInstalled(({ titles }) => titles.size > 0);
  const [menu, setMenu] = useState<Menu | null>(null);
  const { filters, status } = state;
  const { filtered } = catalog;
  const items = useMemo(
    () => (only ? state.items.filter(({ id }) => only.includes(id)) : state.items),
    [state.items, only],
  );
  const total = only && !filtered ? items.length : state.total;

  const focusGame = useCallback((game: GameSummary) => {
    setFocusedGame(game);
    setTyping(false);
  }, []);
  const renderItem = useCallback(
    ({ item, index }: { item: GameSummary; index: number }) => (
      <GameCard
        game={item}
        coverUrl={item.coverPath === null ? null : client.url(item.coverPath)}
        width={CARD_WIDTH}
        autoFocus={index === 0}
        onFocus={focusGame}
        onOpen={onOpen}
      />
    ),
    [client, onOpen, focusGame],
  );
  const toggleSearch = () => setSearching((open) => !open);
  const columns = searching ? SEARCH_COLUMNS : COLUMNS;
  const listLeft = searching ? SEARCH_WIDTH + GAP * 1.5 : 0;
  const listWidth = columns * (CARD_WIDTH + GAP) - GAP;
  // Al cambiar los filtros, el fondo espera a la lista nueva; si el juego elegido ya no está, es el del primero.
  const pictured = items.find(({ id }) => id === focusedGame?.id) ?? items[0];
  const backdropPath = useSettled(pictured?.backdropPath ?? null, status === 'loading');
  const loadMore = useCallback(() => void catalog.loadMore(), [catalog]);

  return (
    <FocusScope
      onAction={(action) => {
        if (action === 'triangle') toggleSearch();
        else if (action === 'square' && focusedGame && !typing) favorites.toggle(focusedGame.id);
        else return false;
        return true;
      }}
      onBack={() => {
        if (searching) {
          setSearching(false);
          return true;
        }
        if (!filtered) return false;
        void catalog.clearFilters();
        return true;
      }}
    >
      <View style={{ position: 'absolute', left: 0, top: screen.header }}>
        <Backdrop
          fadeTop
          dim
          drift
          url={backdropPath === null ? null : client.url(backdropPath)}
          {...BACKDROP}
        />
      </View>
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
          {status === 'ready' ? plural(total, t`juego`, t`juegos`) : ''}
        </Text>
        <Toolbar
          catalog={catalog}
          hasGenres={genres.length > 0}
          hasInstalled={hasInstalled}
          onSearch={toggleSearch}
          onOpen={setMenu}
        />
      </View>
      {searching ? (
        <SearchPanel
          text={filters.search}
          top={screen.header + HEADING_HEIGHT + BLEED}
          onChange={(text) => void catalog.search(text)}
          onFocus={() => setTyping(true)}
        />
      ) : null}
      <View
        style={{
          position: 'absolute',
          left: screen.margin - BLEED + listLeft,
          top: screen.header + HEADING_HEIGHT,
          width: listWidth + BLEED * 2,
          height: contentHeight - HEADING_HEIGHT,
        }}
      >
        {status === 'loading' ? (
          <Notice title={t`Abriendo la biblioteca`} style={{ marginLeft: BLEED, marginTop: 40 }} />
        ) : status === 'error' ? (
          <Notice
            style={{ marginLeft: BLEED, marginTop: 40 }}
            title={t`No se pudo abrir la biblioteca`}
            message={state.error?.message ?? ''}
            action={{ label: t`Reintentar`, onPress: () => void catalog.reload() }}
          />
        ) : items.length === 0 ? (
          filtered ? (
            <Notice
              style={{ marginLeft: BLEED, marginTop: 40 }}
              title={t`Ningún juego coincide`}
              message={t`No hay juegos con estos filtros: ${describeFilters(filters)}.`}
              action={{ label: t`Quitar filtros`, onPress: () => void catalog.clearFilters() }}
            />
          ) : only ? (
            <NoFavorites />
          ) : (
            <Notice
              style={{ marginLeft: BLEED, marginTop: 40 }}
              title={t`La biblioteca está vacía`}
              message={t`Añade un origen y escanéalo desde el panel web del servidor.`}
              action={{ label: t`Volver a mirar`, onPress: () => void catalog.reload() }}
            />
          )
        ) : (
          <ScrollView
            key={columns}
            style={{
              width: listWidth + BLEED * 2,
              height: contentHeight - HEADING_HEIGHT,
              padding: BLEED,
            }}
          >
            <VirtualList
              data={items}
              renderItem={renderItem}
              keyExtractor={(game) => game.id}
              itemHeight={(coverHeight(CARD_WIDTH) + CARD_TEXT_HEIGHT) / LIST_SCALE}
              numColumns={columns}
              rowGap={20 / LIST_SCALE}
              columnGap={GAP / LIST_SCALE}
              onEndReached={loadMore}
            />
          </ScrollView>
        )}
      </View>
      <Hints
        hints={
          searching && typing
            ? [
                ['cross', t`Escribir`],
                ['square', t`Borrar`],
                ['triangle', t`Espacio`],
                ['circle', t`Cerrar`],
                ...SECTION_HINT,
              ]
            : [
                ['cross', t`Elegir`],
                ...(searching ? [] : ([['triangle', t`Buscar`]] as const)),
                ...(focusedGame && items.length > 0 ? ([['square', t`Favorito`]] as const) : []),
                ...(searching
                  ? ([['circle', t`Cerrar la búsqueda`]] as const)
                  : filtered
                    ? ([['circle', t`Quitar filtros`]] as const)
                    : []),
                ...SECTION_HINT,
              ]
        }
      />
      {menu === null ? null : (
        <FilterMenu menu={menu} catalog={catalog} genres={genres} onClose={() => setMenu(null)} />
      )}
    </FocusScope>
  );
}

function NoFavorites() {
  return (
    <Notice
      style={{ marginLeft: BLEED, marginTop: 40 }}
      title={t`Aún no tienes favoritos`}
      message={t`Pulsa Cuadrado sobre cualquier juego para guardarlo aquí.`}
    />
  );
}

export function LibraryScreen(props: {
  catalog: Catalog;
  client: ApiClient;
  onOpen: (game: GameSummary) => void;
}) {
  return <GameGrid title={t`Biblioteca`} {...props} />;
}

export function FavoritesScreen(props: { client: ApiClient; onOpen: (game: GameSummary) => void }) {
  const { client } = props;
  const { ids } = useFavorites();
  const { activeId } = useProfiles();
  const { syncFavorites } = useServices();
  useEffect(() => {
    if (activeId !== null) syncFavorites(activeId);
  }, [activeId, syncFavorites]);
  // Se piden una vez; los que se desmarcan después desaparecen sin recargar. Si llega alguno marcado en
  // otra consola, hay que volver a pedirlos.
  const [initial, setInitial] = useState(() => [...ids]);
  if (ids.some((id) => !initial.includes(id))) setInitial([...ids]);
  const catalog = useMemo(() => new Catalog(client, { ids: initial }), [client, initial]);
  useEffect(() => void catalog.reload(), [catalog]);
  return <GameGrid title={t`Favoritos`} catalog={catalog} only={ids} {...props} />;
}
