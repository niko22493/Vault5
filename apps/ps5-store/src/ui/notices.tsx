/** Los avisos de la tienda: el que aparece un momento arriba a la derecha y la lista de los últimos. */
import { Pressable, ScrollView, Text, View } from '@ps5-react/core';
import type { GameSummary } from '@vault5/contracts';
import { useEffect, useMemo, useState } from 'react';
import type { ApiClient } from '../domain/api-client.ts';
import { NO_FILTERS } from '../domain/catalog.ts';
import { formatAgo } from '../domain/format.ts';
import { isTrouble, type NoticeKind, type StoreNotice } from '../domain/notices.ts';
import { t } from '../i18n/index.ts';
import { useNotices, useServices } from '../services.ts';
import { artHeight, PlainArt } from './artwork.tsx';
import { Ring, useFocused } from './controls.tsx';
import { Notice, Overlay, SIDE_SLIDE } from './dialogs.tsx';
import { useNoticeSound } from './feedback.ts';
import { Icon, type IconName } from './icons.tsx';
import { EdgeSlide } from './motion.tsx';
import { Hints, type Hint } from './pad.tsx';
import { BLEED, color, glass, radius, screen, type } from './theme.ts';

const LOOK: Record<NoticeKind, [icon: IconName, tone: string]> = {
  installed: ['check', color.ok],
  removed: ['trash', color.muted],
  failed: ['alert', color.danger],
  download: ['download', color.soft],
  update: ['download', color.soft],
  new: ['library', color.soft],
  space: ['alert', color.warning],
  offline: ['server', color.warning],
  online: ['server', color.ok],
};

/** Sin repetidos ni vacíos, y en una sola cadena para saber si ha cambiado. */
const keysOf = (values: (string | null)[]) => [...new Set(values.filter(Boolean))].join(',');

const split = (keys: string) => (keys === '' ? [] : keys.split(','));

/** Los juegos de los que hablan. Si el servidor no responde o no los tiene, se ven sin carátula. */
function useNoticeGames(notices: readonly StoreNotice[], client: ApiClient | null) {
  const [games, setGames] = useState<GameSummary[]>([]);
  const ids = keysOf(notices.map(({ gameId }) => gameId));
  // De lo que se desinstala solo se conoce el ID de la consola.
  const titleIds = keysOf(notices.map(({ gameId, titleId }) => (gameId === null ? titleId : null)));
  useEffect(() => {
    if (!client) return;
    let mounted = true;
    const queries = [
      ...(ids === '' ? [] : [{ ids: split(ids) }]),
      ...(titleIds === '' ? [] : [{ titleIds: split(titleIds) }]),
    ];
    const load = async () => {
      const pages = await Promise.all(
        queries.map((query) => client.games({ ...NO_FILTERS, ...query, page: 1 })),
      );
      if (mounted) setGames(pages.flatMap(({ items }) => items));
    };
    load().catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, [client, ids, titleIds]);
  return useMemo(
    () => (notice: StoreNotice) =>
      games.find(({ id, titleId }) =>
        notice.gameId === null
          ? notice.titleId !== null && notice.titleId === titleId
          : notice.gameId === id,
      ) ?? null,
    [games],
  );
}

const isAboutGame = ({ gameId, titleId }: StoreNotice) => gameId !== null || titleId !== null;

/** La carátula del juego o, si el aviso no va de ninguno, su icono en grande. */
function Subject(props: {
  notice: StoreNotice;
  game: GameSummary | null;
  client: ApiClient | null;
  width: number;
}) {
  const { notice, game, client, width } = props;
  if (client !== null && game !== null && game.coverPath !== null) {
    const url = client.url(game.coverPath);
    return <PlainArt url={url} ratio={game.coverRatio} title={notice.title} width={width} />;
  }
  const about = isAboutGame(notice);
  const [icon, tone] = LOOK[notice.kind];
  return (
    <View
      style={{
        width,
        height: artHeight(width),
        alignItems: 'center',
        justifyContent: 'center',
        // El hueco de la carátula, mientras llega o si no la hay.
        ...(about ? { borderRadius: 8, backgroundColor: color.raised } : {}),
      }}
    >
      <Icon
        name={about ? 'library' : icon}
        size={Math.round(width * (about ? 0.42 : 0.62))}
        tone={about ? color.subtle : tone}
      />
    </View>
  );
}

/** Título y debajo qué ha pasado, con su color. */
function Message(props: { notice: StoreNotice; width: number; lines: number; ago?: string }) {
  const { notice, width, lines, ago } = props;
  const [icon, tone] = LOOK[notice.kind];
  const about = isAboutGame(notice);
  const mark = about ? 36 : 0;
  return (
    <View style={{ width, gap: 4 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 20 }}>
        <Text
          numberOfLines={1}
          style={[type.strong, { maxWidth: ago === undefined ? width : width - 180 }]}
        >
          {notice.title}
        </Text>
        {ago === undefined ? null : (
          <Text style={[type.small, { lineHeight: 34, color: color.subtle }]}>{ago}</Text>
        )}
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {about ? (
          <View style={{ marginTop: 2 }}>
            <Icon name={icon} size={26} tone={tone} />
          </View>
        ) : null}
        <Text
          numberOfLines={lines}
          style={[
            type.small,
            { width: width - mark, color: isTrouble(notice) ? tone : color.muted },
          ]}
        >
          {notice.text}
        </Text>
      </View>
    </View>
  );
}

const TOAST = { width: 620, cover: 76, padding: 18, gap: 22, right: 40, top: screen.header };

/** No interrumpe: se va solo y no toma el foco. */
export function Toast({ client }: { client: ApiClient | null }) {
  const { toast, leaving } = useNotices((state) => state);
  const shown = useMemo(() => (toast === null ? [] : [toast]), [toast]);
  const gameOf = useNoticeGames(shown, client);
  useNoticeSound(toast);
  if (toast === null) return null;
  const { width, cover, padding, gap, right, top } = TOAST;
  return (
    <EdgeSlide
      key={toast.id}
      distance={width + right}
      leaving={leaving}
      style={{ position: 'absolute', left: screen.width - width - right, top, width }}
    >
      <View
        style={{
          width,
          padding,
          flexDirection: 'row',
          alignItems: 'center',
          gap,
          borderRadius: radius.card,
          ...glass.toast,
        }}
      >
        <Subject notice={toast} game={gameOf(toast)} client={client} width={cover} />
        <Message notice={toast} width={width - padding * 2 - 2 - cover - gap} lines={3} />
      </View>
    </EdgeSlide>
  );
}

/** De arriba abajo y pegado a la derecha. */
const PANEL = { width: 900, top: 36, padding: 46 };
const ROW = { width: PANEL.width - PANEL.padding * 2 - 2, cover: 60, padding: 16, gap: 20 };
const HEADING_HEIGHT = 74;

function NoticeRow(props: {
  notice: StoreNotice;
  game: GameSummary | null;
  client: ApiClient | null;
  first: boolean;
  now: number;
  onFocus: () => void;
  onPress: () => void;
}) {
  const { notice, game, client, first, now } = props;
  const [focused, focusProps] = useFocused();
  const { width, cover, padding, gap } = ROW;
  return (
    <Pressable
      autoFocus={first}
      onFocus={() => {
        focusProps.onFocus();
        props.onFocus();
      }}
      onBlur={focusProps.onBlur}
      onPress={props.onPress}
      style={{
        width,
        padding,
        flexDirection: 'row',
        alignItems: 'center',
        gap,
        borderRadius: radius.card,
        ...glass.control,
      }}
    >
      <Subject notice={notice} game={game} client={client} width={cover} />
      <Message
        notice={notice}
        width={width - padding * 2 - 2 - cover - gap}
        lines={4}
        ago={formatAgo(notice.at, now)}
      />
      {focused ? <Ring corner={radius.card} /> : null}
    </Pressable>
  );
}

/** Los últimos avisos, para lo que pasó sin que nadie mirara. */
export function NoticesPanel(props: {
  client: ApiClient | null;
  onOpen: (game: GameSummary) => void;
  onClose: () => void;
}) {
  const { client, onOpen, onClose } = props;
  const { notices } = useServices();
  const recent = useNotices((state) => state.recent);
  const gameOf = useNoticeGames(recent, client);
  const [focusedId, setFocusedId] = useState<number | null>(null);
  // Mientras está abierta no cambia: las horas no bailan al recorrerla.
  const [now] = useState(() => Date.now());
  useEffect(() => notices.markSeen(), [notices, recent]);
  const focused = recent.find(({ id }) => id === focusedId);
  const hints: Hint[] = [];
  if (focused && gameOf(focused) !== null) hints.push(['cross', t`Ver ficha`]);
  if (recent.length > 0) hints.push(['square', t`Vaciar`]);
  hints.push(['circle', t`Cerrar`]);
  return (
    <Overlay
      side
      onClose={onClose}
      onAction={(action) => {
        if (action === 'square') notices.clear();
      }}
    >
      <View
        style={{
          position: 'absolute',
          left: screen.width - PANEL.width,
          top: 0,
          // Sobresale lo que se desliza al entrar, para que no se vea un hueco en el borde.
          width: PANEL.width + SIDE_SLIDE,
          height: screen.height,
          paddingLeft: PANEL.padding,
          paddingTop: PANEL.top,
          ...glass.float,
        }}
      >
        <View style={{ height: HEADING_HEIGHT }}>
          <Text style={type.title}>{t`Avisos`}</Text>
        </View>
        {recent.length === 0 ? (
          <Notice
            style={{ width: ROW.width, marginTop: 20 }}
            title={t`No hay avisos`}
            message={t`Aquí se guardan las instalaciones, los fallos y los juegos nuevos del servidor.`}
          />
        ) : (
          <ScrollView
            style={{
              width: ROW.width + BLEED * 2,
              height: screen.height - PANEL.top - HEADING_HEIGHT - screen.footer,
              marginLeft: -BLEED,
            }}
          >
            <View style={{ padding: BLEED, gap: 18 }}>
              {recent.map((notice, index) => {
                const game = gameOf(notice);
                return (
                  <NoticeRow
                    key={notice.id}
                    notice={notice}
                    game={game}
                    client={client}
                    first={index === 0}
                    now={now}
                    onFocus={() => setFocusedId(notice.id)}
                    onPress={() => {
                      if (game === null) return;
                      onClose();
                      onOpen(game);
                    }}
                  />
                );
              })}
            </View>
          </ScrollView>
        )}
      </View>
      <Hints hints={hints} />
    </Overlay>
  );
}
