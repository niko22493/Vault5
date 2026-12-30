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
import { ServicesProvider, useProfiles, useServices, type Services } from './services.ts';
import { Header, SECTIONS, type Section } from './ui/Header.tsx';
import { color, screen } from './ui/theme.ts';

function Store() {
  const { request, profiles } = useServices();
  const { activeId } = useProfiles();
  const active = profiles.active;
  const token = activeId === null ? null : profiles.tokenOf(activeId);
  const [chosen, setSection] = useState<Section>('discover');
  const [open, setOpen] = useState<GameSummary | null>(null);

  const baseUrl = active?.baseUrl ?? null;
  const client = useMemo(
    () => (baseUrl === null ? null : new ApiClient(request, baseUrl, token ?? '')),
    [request, baseUrl, token],
  );
  // Viven aquí y no en las pantallas: así conservan lo cargado al cambiar de sección.
  const discover = useMemo(() => client && new Loader(() => client.discover()), [client]);
  const catalog = useMemo(() => client && new Catalog(client), [client]);
  useEffect(() => void catalog?.reload(), [catalog]);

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
  } else content = <ServersScreen onConnected={() => setSection('discover')} />;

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
        <Header section={section} serverName={active?.name ?? null} onSelect={setSection} />
        {content}
        {open && client && activeId ? (
          <GameScreen
            summary={open}
            client={client}
            profileId={activeId}
            onClose={() => setOpen(null)}
          />
        ) : null}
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
