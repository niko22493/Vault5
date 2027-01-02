import type { GameSort, GameSummary, GenreCount, Platform } from '@vault5/contracts';
import { FocusScope, Pressable, ScrollView, Text, View, VirtualList } from '@ps5-react/core';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ApiClient } from '../domain/api-client.ts';
import { Catalog, SORTS, type Filters } from '../domain/catalog.ts';
import { plural } from '../domain/format.ts';
import { genreName } from '../domain/genres.ts';
import type { InstalledState, InstalledStatus } from '../domain/installed.ts';
import { useFavorites, useInstalled, useProfiles, useServices } from '../services.ts';
import { CARD_TEXT_HEIGHT, GameCard } from '../ui/GameCard.tsx';
import { Icon } from '../ui/icons.tsx';
import { SEARCH_WIDTH, SearchPanel } from '../ui/SearchPanel.tsx';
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
  Backdrop,
  Hints,
  Notice,
  Overlay,
  PLATFORM_LABEL,
  Pill,
  Ring,
  SECTION_HINT,
  coverHeight,
  useFocused,
} from '../ui/widgets.tsx';
import { msg, t, tr } from '../i18n/index.ts';

/** VirtualList mide en una pantalla lógica de 1280 px; el resto de la interfaz, en píxeles. */
const LIST_SCALE = screen.width / 1280;
const COLUMNS = 6;
/** Con el teclado de buscar abierto. */
const SEARCH_COLUMNS = 4;
const GAP = 32;
const CARD_WIDTH = Math.floor((contentWidth - GAP * (COLUMNS - 1)) / COLUMNS);
const HEADING_HEIGHT = 84;
/** Debajo de la cabecera, hasta el final de la pantalla. */
const BACKDROP = { width: screen.width, height: screen.height - screen.header };
/** Al pasar deprisa por los juegos no se carga el fondo de cada uno. */
const SETTLE_MS = 250;
const MENU_WIDTH = 480;
const MENU_ROW = 60;
const MENU_GAP = 8;
const MENU_ROWS = 10;

const SORT_LABEL: Record<GameSort, string> = {
  title: msg`Título`,
  recent: msg`Más recientes`,
  score: msg`Mejor valorados`,
  size: msg`Más grandes`,
};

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

interface Choice<T> {
  value: T;
  label: string;
  detail?: string;
}

function ChoiceRow(props: { choice: Choice<unknown>; selected: boolean; onPress: () => void }) {
  const { choice, selected } = props;
  const [focused, focusProps] = useFocused();
  return (
    <Pressable
      {...focusProps}
      autoFocus={selected}
      onPress={props.onPress}
      style={{
        width: MENU_WIDTH - 40,
        height: MENU_ROW,
        paddingHorizontal: 22,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        borderRadius: radius.card,
        ...(selected ? glass.control : solid('#00000000')),
      }}
    >
      <Text numberOfLines={1} style={[type.label, { flex: 1 }]}>
        {choice.label}
      </Text>
      {choice.detail === undefined ? null : <Text style={type.small}>{choice.detail}</Text>}
      {selected ? <Icon name="check" size={26} /> : null}
      {focused ? <Ring corner={radius.card} /> : null}
    </Pressable>
  );
}

/** Lista de opciones bajo la barra de la biblioteca. Al elegir una, se aplica y se cierra. */
function ChoiceMenu<T extends string | null>(props: {
  title: string;
  choices: Choice<T>[];
  current: T;
  onChoose: (value: T) => void;
  onClose: () => void;
}) {
  const { title, choices, current, onChoose, onClose } = props;
  const rows = Math.min(choices.length, MENU_ROWS);
  return (
    <Overlay onClose={onClose}>
      <View
        style={{
          position: 'absolute',
          left: screen.width - screen.margin - MENU_WIDTH,
          top: screen.header + HEADING_HEIGHT,
          width: MENU_WIDTH,
          paddingVertical: 20,
          gap: 8,
          borderRadius: radius.card,
          ...glass.float,
        }}
      >
        <Text style={[type.small, { marginLeft: 42 }]}>{title}</Text>
        <ScrollView
          style={{
            width: MENU_WIDTH - 2,
            height: rows * (MENU_ROW + MENU_GAP) - MENU_GAP + BLEED * 2,
          }}
        >
          <View style={{ paddingHorizontal: 19, paddingVertical: BLEED, gap: MENU_GAP }}>
            {choices.map((choice) => (
              <ChoiceRow
                key={String(choice.value)}
                choice={choice}
                selected={choice.value === current}
                onPress={() => {
                  onClose();
                  onChoose(choice.value);
                }}
              />
            ))}
          </View>
        </ScrollView>
      </View>
    </Overlay>
  );
}

const INSTALLED_LABEL: Record<InstalledStatus, string> = {
  installed: msg`Instalados`,
  update: msg`Con actualización`,
};

/** El servidor admite 5000 caracteres: unos 450 juegos. */
const MAX_TITLE_IDS = 450;

function installedFilter(installed: InstalledStatus | null, state: InstalledState) {
  if (installed === null) return { installed, titleIds: null };
  const titleIds = installed === 'update' ? state.updates.keys() : state.titles.keys();
  return { installed, titleIds: [...titleIds].slice(0, MAX_TITLE_IDS) };
}

/** Sin géneros se puede filtrar igual por lo demás. */
function useGenres(client: ApiClient): GenreCount[] {
  const [genres, setGenres] = useState<GenreCount[]>([]);
  useEffect(() => {
    let mounted = true;
    client.genres().then(
      (found) => mounted && setGenres(found),
      () => undefined,
    );
    return () => {
      mounted = false;
    };
  }, [client]);
  return genres;
}

type Menu = 'platform' | 'genre' | 'installed' | 'sort';

/** Buscar, filtrar y ordenar. Lo que está puesto se ve en blanco. */
function Toolbar(props: {
  catalog: Catalog;
  hasGenres: boolean;
  hasInstalled: boolean;
  onSearch: () => void;
  onOpen: (menu: Menu) => void;
}) {
  const { catalog, onOpen } = props;
  const { search, platform, genre, installed, sort } = catalog.state.filters;
  return (
    <FocusScope row>
      <Pill
        icon="search"
        label={search === '' ? t`Buscar` : search.length > 18 ? `${search.slice(0, 17)}…` : search}
        selected={search !== ''}
        button="triangle"
        onPress={props.onSearch}
      />
      <Pill
        label={platform === null ? t`PS5 y PS4` : PLATFORM_LABEL[platform]}
        selected={platform !== null}
        onPress={() => onOpen('platform')}
      />
      {props.hasGenres ? (
        <Pill
          icon="sliders"
          label={genre === null ? t`Género` : genreName(genre)}
          selected={genre !== null}
          onPress={() => onOpen('genre')}
        />
      ) : null}
      {props.hasInstalled || installed !== null ? (
        <Pill
          label={installed === null ? t`En la consola` : tr(INSTALLED_LABEL[installed])}
          selected={installed !== null}
          onPress={() => onOpen('installed')}
        />
      ) : null}
      <Pill icon="sort" label={tr(SORT_LABEL[sort])} onPress={() => onOpen('sort')} />
      {catalog.filtered ? (
        <Pill icon="close" label={t`Quitar`} onPress={() => void catalog.clearFilters()} />
      ) : null}
    </FocusScope>
  );
}

function FilterMenu(props: {
  menu: Menu;
  catalog: Catalog;
  genres: GenreCount[];
  onClose: () => void;
}) {
  const { menu, catalog, genres, onClose: close } = props;
  const { platform, genre, installed, sort } = catalog.state.filters;
  const state = useInstalled((current) => current);
  return (
    <>
      {menu === 'platform' ? (
        <ChoiceMenu<Platform | null>
          title={t`Plataforma`}
          current={platform}
          choices={[
            { value: null, label: t`PS5 y PS4` },
            { value: 'ps5', label: 'PS5' },
            { value: 'ps4', label: 'PS4' },
          ]}
          onChoose={(value) => void catalog.filter({ platform: value })}
          onClose={close}
        />
      ) : menu === 'genre' ? (
        <ChoiceMenu
          title={t`Género`}
          current={genre}
          choices={[
            { value: null, label: t`Todos` },
            ...genres.map(({ name, count }) => ({
              value: name,
              label: genreName(name),
              detail: String(count),
            })),
          ]}
          onChoose={(value) => void catalog.filter({ genre: value })}
          onClose={close}
        />
      ) : menu === 'installed' ? (
        <ChoiceMenu<InstalledStatus | null>
          title={t`En la consola`}
          current={installed}
          choices={[
            { value: null, label: t`Todos` },
            { value: 'installed', label: tr(INSTALLED_LABEL.installed) },
            {
              value: 'update',
              label: tr(INSTALLED_LABEL.update),
              detail: String(state.updates.size),
            },
          ]}
          onChoose={(value) => void catalog.filter(installedFilter(value, state))}
          onClose={close}
        />
      ) : (
        <ChoiceMenu
          title={t`Ordenar por`}
          current={sort}
          choices={SORTS.map((value) => ({ value, label: tr(SORT_LABEL[value]) }))}
          onChoose={(value) => void catalog.filter({ sort: value })}
          onClose={close}
        />
      )}
    </>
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
