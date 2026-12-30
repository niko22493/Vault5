import type { GameSummary } from '@vault5/contracts';
import { FocusScope, Text, View } from '@ps5-react/core';
import { useEffect, useMemo, useState } from 'react';
import { ApiClient } from './domain/api-client.ts';
import { Catalog } from './domain/catalog.ts';
import { isFinished } from './domain/queue.ts';
import { CatalogScreen } from './screens/CatalogScreen.tsx';
import { GameScreen } from './screens/GameScreen.tsx';
import { QueueScreen } from './screens/QueueScreen.tsx';
import { ServersScreen } from './screens/ServersScreen.tsx';
import { ServicesProvider, useJobs, useProfiles, useServices, type Services } from './services.ts';
import { color, screen, type } from './ui/theme.ts';

const SECTIONS = ['catalog', 'queue', 'servers'] as const;
type Section = (typeof SECTIONS)[number];

function Header({ section, serverName }: { section: Section; serverName: string | null }) {
  const pending = useJobs().filter((job) => !isFinished(job)).length;
  const labels: Record<Section, string> = {
    catalog: 'Catálogo',
    queue: pending > 0 ? `Descargas (${pending})` : 'Descargas',
    servers: 'Servidores',
  };
  return (
    <View
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: screen.width,
        height: screen.header,
        paddingHorizontal: screen.margin,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 48,
      }}
    >
      {SECTIONS.map((item) => (
        <Text key={item} style={item === section ? type.title : type.tab}>
          {labels[item]}
        </Text>
      ))}
      <View style={{ flex: 1 }} />
      <Text numberOfLines={1} style={[type.small, { maxWidth: 700 }]}>
        {serverName ?? 'Sin servidor'}
      </Text>
    </View>
  );
}

function Store() {
  const { request, profiles } = useServices();
  const { activeId } = useProfiles();
  const active = profiles.active;
  const token = activeId === null ? null : profiles.tokenOf(activeId);
  const [section, setSection] = useState<Section>(active ? 'catalog' : 'servers');
  const [open, setOpen] = useState<GameSummary | null>(null);

  const baseUrl = active?.baseUrl ?? null;
  const client = useMemo(
    () => (baseUrl === null ? null : new ApiClient(request, baseUrl, token ?? '')),
    [request, baseUrl, token],
  );
  // Vive aquí y no en la pantalla: así conserva filtros y páginas al cambiar de sección.
  const catalog = useMemo(() => (client === null ? null : new Catalog(client)), [client]);
  useEffect(() => void catalog?.reload(), [catalog]);

  const turn = (step: number) => {
    const next = SECTIONS[(SECTIONS.indexOf(section) + step + SECTIONS.length) % SECTIONS.length];
    if (next) setSection(next);
  };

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
          backgroundColor: color.vault,
        }}
      >
        <Header section={section} serverName={active?.name ?? null} />
        {section === 'queue' ? (
          <QueueScreen />
        ) : section === 'catalog' && client && catalog ? (
          <CatalogScreen catalog={catalog} client={client} onOpen={setOpen} />
        ) : (
          <ServersScreen onConnected={() => setSection('catalog')} />
        )}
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
