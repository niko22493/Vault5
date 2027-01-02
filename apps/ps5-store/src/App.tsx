import type { GameSummary } from '@vault5/contracts';
import { FocusScope, Text, View } from '@ps5-react/core';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiClient } from './domain/api-client.ts';
import { Catalog } from './domain/catalog.ts';
import { Loader } from './domain/loader.ts';
import { DiscoverScreen } from './screens/DiscoverScreen.tsx';
import { GameScreen } from './screens/GameScreen.tsx';
import { FavoritesScreen, LibraryScreen } from './screens/LibraryScreen.tsx';
import { QueueScreen } from './screens/QueueScreen.tsx';
import { ServersScreen } from './screens/ServersScreen.tsx';
import {
  ServicesProvider,
  useInstalled,
  useNotice,
  useProfiles,
  useServices,
  useSettings,
  useUpdater,
  type Services,
} from './services.ts';
import { useFeedback } from './ui/feedback.ts';
import { Header, SECTIONS, type Section } from './ui/Header.tsx';
import { MessageDialog } from './ui/dialogs.tsx';
import { SlideIn } from './ui/motion.tsx';
import { Splash } from './ui/Splash.tsx';
import { color, glass, radius, screen, type } from './ui/theme.ts';
import { UpdateDialog } from './ui/UpdateDialog.tsx';
import { t } from './i18n/index.ts';

/** Fichas abiertas una desde otra. Se dibujan todas, y así al volver se ve cada una como estaba. */
const MAX_OPEN = 3;

/** Lo que se desplaza una sección al entrar. */
const SLIDE = 130;

/** Aviso que no interrumpe: se va solo y no toma el foco. */
function Toast() {
  const notice = useNotice();
  if (!notice) return null;
  return (
    <SlideIn
      key={notice.id}
      fade
      axis="y"
      from={30}
      duration={300}
      style={{ position: 'absolute', left: screen.margin, top: screen.height - 132 }}
    >
      <View
        style={{
          // El motor mide la altura del texto sin tener en cuenta `maxWidth`.
          ...(notice.text.length > 70 ? { width: 1000 } : {}),
          paddingHorizontal: 30,
          paddingVertical: 20,
          borderRadius: radius.card,
          ...glass.float,
        }}
      >
        <Text numberOfLines={2} style={type.label}>
          {notice.text}
        </Text>
      </View>
    </SlideIn>
  );
}

/** Una vez por sesión: en la biblioteca se pueden ver todas con el filtro. */
function useUpdatesNotice(ready: boolean): void {
  const { link } = useServices();
  const updates = useInstalled((state) => state.updates);
  const shown = useRef(false);
  useEffect(() => {
    if (!ready || shown.current || updates.size === 0) return;
    shown.current = true;
    const [first = ''] = updates.values();
    const text =
      updates.size === 1
        ? t`Hay una actualización de ${first}`
        : t`Hay actualizaciones de ${updates.size} juegos instalados. Míralas en Biblioteca`;
    link.show({ id: 'updates', text });
  }, [ready, updates, link]);
}

/** Con la tienda abierta, cada cuánto se busca una versión nueva. */
const UPDATE_CHECK_MS = 30 * 60_000;

function Store() {
  const { request, profiles, updater, link, installed, queue } = useServices();
  const { launchFailure, syncFavorites } = useServices();
  const { activeId } = useProfiles();
  // Al cambiar de idioma se vuelve a dibujar todo.
  useSettings();
  useFeedback();
  const active = profiles.active;
  const token = activeId === null ? null : profiles.tokenOf(activeId);
  /** `side` es por dónde entra: 1 por la derecha y -1 por la izquierda. */
  const [{ chosen, side }, setPlace] = useState<{ chosen: Section; side: number }>({
    chosen: 'discover',
    side: 0,
  });
  const [open, setOpen] = useState<GameSummary[]>([]);
  const openGame = useCallback(
    (game: GameSummary) =>
      setOpen((games) => {
        // Si ya estaba abierta debajo, se vuelve a ella.
        const index = games.findIndex(({ id }) => id === game.id);
        return index < 0 ? [...games, game].slice(-MAX_OPEN) : games.slice(0, index + 1);
      }),
    [],
  );
  const [started, setStarted] = useState(false);
  const newVersion = useUpdater(({ update }) => update?.version ?? null);
  // Si la actualización que cerró la tienda no salió bien, se explica nada más abrirla.
  const [updating, setUpdating] = useState(() => updater.state.error !== null);
  const [failure, setFailure] = useState(launchFailure);

  const baseUrl = active?.baseUrl ?? null;
  const client = useMemo(
    () => (baseUrl === null ? null : new ApiClient(request, baseUrl, token ?? '')),
    [request, baseUrl, token],
  );
  // Viven aquí y no en las pantallas: así conservan lo cargado al cambiar de sección.
  const discover = useMemo(() => client && new Loader(() => client.discover()), [client]);
  const catalog = useMemo(() => client && new Catalog(client), [client]);
  useEffect(() => void catalog?.reload(), [catalog]);
  // Se pide ya, y no al mostrar la sección, para aprovechar la pantalla de inicio.
  useEffect(() => void discover?.reload(), [discover]);
  useEffect(() => {
    if (!client) return;
    void updater.check(client);
    const timer = setInterval(() => void updater.check(client), UPDATE_CHECK_MS);
    return () => clearInterval(timer);
  }, [client, updater]);

  useEffect(() => void installed.connect(client), [client, installed]);
  useEffect(() => {
    if (client && activeId !== null) syncFavorites(activeId);
  }, [client, activeId, syncFavorites]);
  useEffect(() => queue.start(), [queue]);
  useUpdatesNotice(started);

  useEffect(
    () => (client && activeId !== null ? link.connect(client, activeId) : undefined),
    [client, activeId, link],
  );

  if (!started) return <Splash onEnd={() => setStarted(true)} />;

  // Sin servidor solo tienen sentido la cola y los servidores.
  const section: Section = client || chosen === 'queue' ? chosen : 'servers';
  const turn = (step: number) => {
    const next = SECTIONS[(SECTIONS.indexOf(section) + step + SECTIONS.length) % SECTIONS.length];
    if (next) setPlace({ chosen: next, side: step });
  };
  const setSection = (next: Section) => {
    const step = SECTIONS.indexOf(next) - SECTIONS.indexOf(section);
    if (step !== 0) setPlace({ chosen: next, side: Math.sign(step) });
  };

  let content: ReactNode;
  if (section === 'queue') content = <QueueScreen client={client} />;
  else if (section === 'discover' && client && discover) {
    content = (
      <DiscoverScreen
        loader={discover}
        client={client}
        active={open.length === 0 && !updating}
        onOpen={openGame}
      />
    );
  } else if (section === 'library' && client && catalog) {
    content = <LibraryScreen catalog={catalog} client={client} onOpen={openGame} />;
  } else if (section === 'favorites' && client) {
    content = <FavoritesScreen key={activeId} client={client} onOpen={openGame} />;
  } else {
    content = (
      <ServersScreen
        client={client}
        onConnected={() => setSection('discover')}
        onUpdate={() => setUpdating(true)}
      />
    );
  }

  return (
    <FocusScope
      onAction={(action) => {
        if (action === 'l1') turn(-1);
        else if (action === 'r1') turn(1);
        else return false;
        return true;
      }}
    >
      <View
        style={{
          width: screen.width,
          height: screen.height,
          overflow: 'hidden',
          backgroundColor: color.canvas,
        }}
      >
        <Header
          section={section}
          serverName={active?.name ?? null}
          newVersion={newVersion}
          onSelect={setSection}
          onUpdate={() => setUpdating(true)}
        />
        <SlideIn
          key={section}
          axis="x"
          from={side * SLIDE}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: screen.width,
            height: screen.height,
          }}
        >
          {content}
        </SlideIn>
        {client && activeId
          ? open.map((game) => (
              <GameScreen
                key={game.id}
                summary={game}
                client={client}
                profileId={activeId}
                onOpen={openGame}
                onClose={() => setOpen((games) => games.slice(0, -1))}
              />
            ))
          : null}
        <Toast />
        {updating ? <UpdateDialog client={client} onClose={() => setUpdating(false)} /> : null}
        {failure === null || updating ? null : (
          <MessageDialog
            title={t`No se ha abierto el juego`}
            message={failure}
            onClose={() => setFailure(null)}
          />
        )}
      </View>
    </FocusScope>
  );
}

export function App({ services }: { services: Services }) {
  return (
    <ServicesProvider value={services}>
      <Store />
    </ServicesProvider>
  );
}
