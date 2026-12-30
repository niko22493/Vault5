import type { GameSort, GameSummary, Platform } from '@vault5/contracts';
import {
  FocusScope,
  Image,
  Keyboard,
  Pressable,
  ScrollView,
  Text,
  View,
  VirtualList,
  type ScopeAction,
} from '@ps5-react/core';
import { useCallback, useState, useSyncExternalStore } from 'react';
import type { ApiClient } from '../domain/api-client.ts';
import type { Catalog, Filters } from '../domain/catalog.ts';
import { formatBytes, formatDate } from '../domain/format.ts';
import { useJobs, useProfiles } from '../services.ts';
import { jobText } from '../ui/job-text.ts';
import { color, contentHeight, contentWidth, screen, type } from '../ui/theme.ts';
import { Hints, Notice, useFocused } from '../ui/widgets.tsx';

const COLUMNS = 5;
const GAP = 14;
const TILE = 236;
const GRID_WIDTH = COLUMNS * TILE + (COLUMNS - 1) * GAP;
const PLATE_WIDTH = contentWidth - GRID_WIDTH - 56;

const PLATFORM_LABEL: Record<Platform, string> = { ps4: 'PS4', ps5: 'PS5' };
const SORT_LABEL: Record<GameSort, string> = {
  title: 'por título',
  recent: 'los más recientes primero',
  size: 'los más grandes primero',
};

/** Ejemplo: «juegos de PS5 con «noche»». */
function describeFilters(filters: Filters, games = 'juegos'): string {
  const platform = filters.platform === null ? '' : ` de ${PLATFORM_LABEL[filters.platform]}`;
  const search = filters.search === '' ? '' : ` con «${filters.search}»`;
  return `${games}${platform}${search}`;
}

function describe(filters: Filters, total: number): string {
  const games = total === 1 ? '1 juego' : `${total} juegos`;
  return `${describeFilters(filters, games)}, ${SORT_LABEL[filters.sort]}`;
}

function Tile(props: {
  game: GameSummary;
  coverUrl: string | null;
  first: boolean;
  onFocus: (game: GameSummary) => void;
  onOpen: (game: GameSummary) => void;
}) {
  const { game, coverUrl } = props;
  const [focused, focusProps] = useFocused();
  const [broken, setBroken] = useState(false);
  const inner = TILE - 16;
  return (
    <Pressable
      autoFocus={props.first}
      onFocus={() => {
        focusProps.onFocus();
        props.onFocus(game);
      }}
      onBlur={focusProps.onBlur}
      onPress={() => props.onOpen(game)}
      style={{
        width: TILE,
        height: TILE,
        borderRadius: 6,
        borderWidth: 8,
        borderColor: focused ? color.brass : color.steel,
        backgroundColor: color.steel,
      }}
    >
      {coverUrl === null || broken ? (
        <View style={{ width: inner, height: inner, padding: 14, justifyContent: 'flex-end' }}>
          <Text numberOfLines={4} style={[type.small, { color: color.paper }]}>
            {game.title}
          </Text>
        </View>
      ) : (
        <Image
          source={{ uri: coverUrl }}
          style={{ width: inner, height: inner }}
          onError={() => setBroken(true)}
        />
      )}
    </Pressable>
  );
}

function Fact({ label, value }: { label: string; value: string | null }) {
  if (value === null) return null;
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16 }}>
      <Text style={[type.small, { color: color.vault }]}>{label}</Text>
      <Text style={[type.small, { color: color.vault, fontFamily: type.strong.fontFamily }]}>
        {value}
      </Text>
    </View>
  );
}

/** Placa de latón con los datos del juego que tiene el foco. */
function Plate({ game, status }: { game: GameSummary; status: string | null }) {
  return (
    <View
      style={{
        width: PLATE_WIDTH,
        height: contentHeight - 64,
        padding: 40,
        justifyContent: 'space-between',
        borderRadius: 8,
        backgroundColor: color.brass,
      }}
    >
      <Text numberOfLines={6} style={[type.hero, { color: color.vault }]}>
        {game.title}
      </Text>
      <View style={{ gap: 12 }}>
        {status === null ? null : (
          <Text numberOfLines={3} style={[type.strong, { color: color.vault, marginBottom: 12 }]}>
            {status}
          </Text>
        )}
        <Fact label="Plataforma" value={PLATFORM_LABEL[game.platform]} />
        <Fact label="ID" value={game.titleId} />
        <Fact label="Versión" value={game.version} />
        <Fact label="Tamaño" value={formatBytes(game.sizeBytes)} />
        <Fact label="Añadido" value={formatDate(game.addedAt)} />
      </View>
    </View>
  );
}

export function CatalogScreen(props: {
  catalog: Catalog;
  client: ApiClient;
  onOpen: (game: GameSummary) => void;
}) {
  const { catalog, client, onOpen } = props;
  const state = useSyncExternalStore(catalog.subscribe, () => catalog.state);
  const jobs = useJobs();
  const { activeId } = useProfiles();
  const [focusedGame, setFocusedGame] = useState<GameSummary | null>(null);
  const { filters, items, status } = state;
  // Tras filtrar, el juego que tenía el foco puede no estar en la lista.
  const shown = items.find((game) => game.id === focusedGame?.id) ?? items[0] ?? null;
  const job = jobs.find((item) => item.gameId === shown?.id && item.profileId === activeId);

  const search = async () => {
    if (!Keyboard.available || Keyboard.isOpen) return;
    const result = await Keyboard.open({
      title: 'Buscar juegos',
      placeholder: 'Título o ID',
      text: filters.search,
      maxLength: 60,
      enter: 'search',
    });
    if (result.status === 'done') void catalog.search(result.text);
  };

  const onAction = (action: ScopeAction): boolean => {
    if (action === 'triangle') void search();
    else if (action === 'square') void catalog.nextPlatform();
    else if (action === 'l2') void catalog.nextSort();
    else return false;
    return true;
  };

  const renderItem = useCallback(
    ({ item, index }: { item: GameSummary; index: number }) => (
      <Tile
        game={item}
        coverUrl={item.coverPath === null ? null : client.url(item.coverPath)}
        first={index === 0}
        onFocus={setFocusedGame}
        onOpen={onOpen}
      />
    ),
    [client, onOpen],
  );
  const loadMore = useCallback(() => void catalog.loadMore(), [catalog]);
  const filtered = filters.search !== '' || filters.platform !== null;

  return (
    <FocusScope
      onAction={onAction}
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
          height: contentHeight,
          flexDirection: 'row',
          gap: 56,
        }}
      >
        {status === 'loading' ? (
          <Notice title="Abriendo el catálogo" style={{ marginTop: 40 }} />
        ) : status === 'error' ? (
          <Notice
            style={{ marginTop: 40 }}
            title="No se pudo abrir el catálogo"
            message={state.error?.message ?? ''}
            action={{ label: 'Reintentar', onPress: () => void catalog.reload() }}
          />
        ) : shown === null ? (
          filtered ? (
            <Notice
              style={{ marginTop: 40 }}
              title="Ningún juego coincide"
              message={`No hay ${describeFilters(filters)}.`}
              action={{ label: 'Quitar filtros', onPress: () => void catalog.clearFilters() }}
            />
          ) : (
            <Notice
              style={{ marginTop: 40 }}
              title="El catálogo está vacío"
              message="Añade un origen y escanéalo desde el panel web del servidor."
              action={{ label: 'Volver a mirar', onPress: () => void catalog.reload() }}
            />
          )
        ) : (
          <>
            <Plate game={shown} status={job ? jobText(job) : null} />
            <View style={{ width: GRID_WIDTH, height: contentHeight }}>
              <Text style={[type.small, { height: 48 }]}>{describe(filters, state.total)}</Text>
              <ScrollView style={{ width: GRID_WIDTH, height: contentHeight - 48 }}>
                <VirtualList
                  data={items}
                  renderItem={renderItem}
                  keyExtractor={(game) => game.id}
                  itemHeight={TILE}
                  numColumns={COLUMNS}
                  rowGap={GAP}
                  columnGap={GAP}
                  onEndReached={loadMore}
                />
              </ScrollView>
            </View>
          </>
        )}
      </View>
      <Hints
        hints={[
          ['cross', status === 'ready' && shown ? 'Ver ficha' : 'Elegir'],
          ['triangle', 'Buscar'],
          ['square', 'Plataforma'],
          ['L2', 'Ordenar'],
          ...(filtered ? ([['circle', 'Quitar filtros']] as const) : []),
          ['L1', 'Sección anterior'],
          ['R1', 'Sección siguiente'],
        ]}
      />
    </FocusScope>
  );
}
