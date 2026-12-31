import type { GameSummary } from '@vault5/contracts';
import { FocusScope, View } from '@ps5-react/core';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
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
  useProfiles,
  useServices,
  useUpdater,
  type Services,
} from './services.ts';
import { Header, SECTIONS, type Section } from './ui/Header.tsx';
import { color, screen } from './ui/theme.ts';
import { UpdateDialog } from './ui/UpdateDialog.tsx';

function Store() {
  const { request, profiles, updater } = useServices();
  const { activeId } = useProfiles();
  const active = profiles.active;
  const token = activeId === null ? null : profiles.tokenOf(activeId);
  const [chosen, setSection] = useState<Section>('discover');
  const [open, setOpen] = useState<GameSummary | null>(null);
  const { update, error } = useUpdater();
  // Si la actualización que cerró la tienda no salió bien, se explica nada más abrirla.
  const [updating, setUpdating] = useState(error !== null);

  const baseUrl = active?.baseUrl ?? null;
  const client = useMemo(
    () => (baseUrl === null ? null : new ApiClient(request, baseUrl, token ?? '')),
    [request, baseUrl, token],
  );
  // Viven aquí y no en las pantallas: así conservan lo cargado al cambiar de sección.
  const discover = useMemo(() => client && new Loader(() => client.discover()), [client]);
  const catalog = useMemo(() => client && new Catalog(client), [client]);
  useEffect(() => void catalog?.reload(), [catalog]);
  useEffect(() => {
    if (client) void updater.check(client);
  }, [client, updater]);

  // Sin servidor solo tienen sentido la cola y los servidores.
  const section: Section = client || chosen === 'queue' ? chosen : 'servers';
  const turn = (step: number) => {
    const next = SECTIONS[(SECTIONS.indexOf(section) + step + SECTIONS.length) % SECTIONS.length];
    if (next) setSection(next);
  };

  let content: ReactNode;
  if (section === 'queue') content = <QueueScreen client={client} />;
  else if (section === 'discover' && client && discover) {
    content = <DiscoverScreen loader={discover} client={client} onOpen={setOpen} />;
  } else if (section === 'library' && client && catalog) {
    content = <LibraryScreen catalog={catalog} client={client} onOpen={setOpen} />;
  } else if (section === 'favorites' && client) {
    content = <FavoritesScreen key={activeId} client={client} onOpen={setOpen} />;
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
          newVersion={update?.version ?? null}
          onSelect={setSection}
          onUpdate={() => setUpdating(true)}
        />
        {content}
        {open && client && activeId ? (
          <GameScreen
            summary={open}
            client={client}
            profileId={activeId}
            onClose={() => setOpen(null)}
          />
        ) : null}
        {updating ? <UpdateDialog client={client} onClose={() => setUpdating(false)} /> : null}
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
