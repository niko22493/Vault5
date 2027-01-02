import { parseServerAddress } from '@vault5/contracts';
import { FocusScope, Keyboard, Pressable, ScrollView, Text, View } from '@ps5-react/core';
import { useEffect, useState } from 'react';
import { ApiClient, checkServer } from '../domain/api-client.ts';
import { NO_FILTERS } from '../domain/catalog.ts';
import type { FoundServer } from '../domain/discovery.ts';
import { AppError, toAppError } from '../domain/errors.ts';
import { plural } from '../domain/format.ts';
import type { ServerProfile } from '../domain/profiles.ts';
import { useProfiles, useServices, useUpdater } from '../services.ts';
import { LoginDialog } from '../ui/LoginDialog.tsx';
import { StoreSettings } from '../ui/StoreSettings.tsx';
import {
  BLEED,
  color,
  contentHeight,
  contentWidth,
  glass,
  radius,
  screen,
  type,
} from '../ui/theme.ts';
import { DiagnosticsScreen } from './DiagnosticsScreen.tsx';
import { Button, Ring, useFocused } from '../ui/controls.tsx';
import { ConfirmDialog } from '../ui/dialogs.tsx';
import { Hints, SECTION_HINT } from '../ui/pad.tsx';
import { t, tr } from '../i18n/index.ts';

type Status = { tone: 'busy' | 'ok' | 'error'; text: string } | null;
const TONE = { busy: color.muted, ok: color.ok, error: color.danger } as const;

function Row(props: {
  title: string;
  detail: string;
  badge?: string;
  status?: Status;
  autoFocus: boolean;
  onFocus: () => void;
  onPress: () => void;
}) {
  const { status = null } = props;
  const [focused, focusProps] = useFocused();
  return (
    <Pressable
      autoFocus={props.autoFocus}
      onFocus={() => {
        focusProps.onFocus();
        props.onFocus();
      }}
      onBlur={focusProps.onBlur}
      onPress={props.onPress}
      style={{
        width: contentWidth,
        paddingHorizontal: 32,
        paddingVertical: 26,
        gap: 6,
        borderRadius: radius.card,
        ...glass.panel,
      }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 24 }}>
        <Text numberOfLines={1} style={type.strong}>
          {props.title}
        </Text>
        {props.badge === undefined ? null : (
          <Text style={[type.small, { color: color.ok }]}>{props.badge}</Text>
        )}
      </View>
      <Text style={type.small}>{props.detail}</Text>
      {status === null ? null : (
        <Text style={[type.small, { color: TONE[status.tone] }]}>{status.text}</Text>
      )}
      {focused ? <Ring corner={radius.card} /> : null}
    </Pressable>
  );
}

/** Busca servidores al entrar en la pantalla y cada vez que se pide. */
function useDiscovery(): { found: FoundServer[]; searching: boolean; search: () => void } {
  const { discover } = useServices();
  const [found, setFound] = useState<FoundServer[]>([]);
  const [turn, setTurn] = useState({ count: 0, searching: true });
  useEffect(() => {
    let mounted = true;
    // Sin red o sin permiso no se encuentra nada, pero la dirección se puede escribir.
    discover()
      .catch(() => [])
      .then((servers) => {
        if (!mounted) return;
        setFound(servers);
        setTurn((current) => ({ ...current, searching: false }));
      });
    return () => {
      mounted = false;
    };
  }, [discover, turn.count]);
  const search = () =>
    setTurn((current) =>
      current.searching ? current : { count: current.count + 1, searching: true },
    );
  return { found, searching: turn.searching, search };
}

/** Versión de la tienda y búsqueda de otra más nueva. */
function VersionInfo(props: { client: ApiClient; onUpdate: () => void; onFocus: () => void }) {
  const { client, onUpdate, onFocus } = props;
  const { updater, version } = useServices();
  const { phase, update, current, missed, error } = useUpdater((state) => state);
  const [asked, setAsked] = useState(false);
  let status: Status = null;
  if (phase === 'checking') status = { tone: 'busy', text: t`Buscando una versión nueva` };
  else if (error !== null) status = { tone: 'error', text: error };
  else if (asked && current) status = { tone: 'ok', text: t`Tienes la última versión.` };
  else if (missed !== null && !update) {
    status = { tone: 'error', text: t`No se ha podido buscar una versión nueva. ${missed}` };
  }
  return (
    <View style={{ marginTop: 36, gap: 20 }}>
      <Text style={type.section}>{`Vault5 ${version}`}</Text>
      <Button
        label={update ? t`Actualizar a la ${update.version}` : t`Buscar actualizaciones`}
        onFocus={onFocus}
        onPress={() => {
          if (update) return onUpdate();
          setAsked(true);
          void updater.check(client, true);
        }}
      />
      {status === null ? null : (
        <Text style={[type.body, { color: TONE[status.tone] }]}>{status.text}</Text>
      )}
    </View>
  );
}

export function ServersScreen({
  client,
  onConnected,
  onUpdate,
}: {
  /** Del servidor en uso. */
  client: ApiClient | null;
  onConnected: () => void;
  onUpdate: () => void;
}) {
  const { request, profiles, favorites } = useServices();
  const { profiles: saved, activeId } = useProfiles();
  const [adding, setAdding] = useState<Status>(null);
  const [test, setTest] = useState<{ id: string; status: Status } | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ServerProfile | null>(null);
  const [entering, setEntering] = useState<FoundServer | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const { found, searching, search } = useDiscovery();
  const others = found.filter(
    ({ baseUrl }) => !saved.some((profile) => profile.baseUrl === baseUrl),
  );
  const focused = saved.find((profile) => profile.id === focusedId) ?? null;

  /** Con la dirección escrita se comprueba que hay un servidor antes de pedir la cuenta. */
  const typeAddress = async () => {
    if (adding?.tone === 'busy' || Keyboard.isOpen) return;
    try {
      if (!Keyboard.available) {
        throw new AppError('UNKNOWN', t`El teclado de la consola no está disponible.`);
      }
      const typed = await Keyboard.open({
        title: t`Dirección del servidor`,
        placeholder: '192.168.1.20:8787, vault.example.com',
        type: 'url',
        maxLength: 253,
      });
      if (typed.status !== 'done') return;
      const address = parseServerAddress(typed.text);
      if (!address.ok) return setAdding({ tone: 'error', text: tr(address.message) });
      setAdding({ tone: 'busy', text: t`Buscando un servidor en ${address.baseUrl}` });
      const { name } = await checkServer(request, address.baseUrl);
      setAdding(null);
      setEntering({ name, baseUrl: address.baseUrl });
    } catch (error) {
      setAdding({ tone: 'error', text: toAppError(error).message });
    }
  };

  const testServer = async (profile: ServerProfile) => {
    const show = (status: Status) => setTest({ id: profile.id, status });
    show({ tone: 'busy', text: t`Probando la conexión` });
    try {
      const health = await checkServer(request, profile.baseUrl);
      const tested = new ApiClient(request, profile.baseUrl, profiles.tokenOf(profile.id) ?? '');
      const { total } = await tested.games({ ...NO_FILTERS, page: 1 });
      const games = plural(total, t`juego`, t`juegos`);
      show({
        tone: 'ok',
        text: t`Conectado. Vault5 ${health.version}, ${games}.`,
      });
    } catch (error) {
      const { code, message } = toAppError(error);
      show({ tone: 'error', text: message });
      // Se le ha quitado el acceso: con entrar otra vez se arregla.
      if (code === 'AUTH') setEntering(profile);
    }
  };

  return (
    <FocusScope
      onAction={(action) => {
        if (!focused) return false;
        if (action === 'triangle') void testServer(focused);
        else if (action === 'square') setRemoving(focused);
        else return false;
        return true;
      }}
    >
      <View
        style={{
          position: 'absolute',
          left: screen.margin - BLEED,
          top: screen.header,
          width: contentWidth + BLEED * 2,
          height: contentHeight,
        }}
      >
        <ScrollView style={{ width: contentWidth + BLEED * 2, height: contentHeight }}>
          <View style={{ gap: 20, padding: BLEED }}>
            {saved.length > 0 ? (
              <Text style={[type.title, { marginTop: 5, marginBottom: 12 }]}>{t`Servidores`}</Text>
            ) : (
              <View style={{ marginTop: 60, gap: 20, width: 1100, marginBottom: 24 }}>
                <Text style={type.hero}>{t`Conecta esta consola a tu servidor`}</Text>
                <Text style={[type.body, { color: color.muted }]}>
                  {t`Elige el servidor y entra con tu cuenta, desde aquí o con el móvil. La consola se queda conectada.`}
                </Text>
              </View>
            )}
            {saved.map((profile, index) => (
              <Row
                key={profile.id}
                title={profile.name}
                detail={profile.baseUrl}
                {...(profile.id === activeId ? { badge: t`En uso` } : {})}
                autoFocus={index === 0}
                status={test?.id === profile.id ? test.status : null}
                onFocus={() => setFocusedId(profile.id)}
                onPress={() => {
                  profiles.activate(profile.id);
                  onConnected();
                }}
              />
            ))}
            <Text style={[type.section, { marginTop: 20 }]}>
              {searching
                ? t`Buscando en tu red`
                : others.length > 0
                  ? t`Encontrados en tu red`
                  : saved.length > 0
                    ? t`No hay más servidores en tu red`
                    : t`No se ha encontrado ningún servidor en tu red`}
            </Text>
            {others.map((server, index) => (
              <Row
                key={server.baseUrl}
                title={server.name}
                detail={server.baseUrl}
                autoFocus={saved.length === 0 && index === 0}
                onFocus={() => setFocusedId(null)}
                onPress={() => setEntering(server)}
              />
            ))}
            <FocusScope>
              <View style={{ marginTop: 8, gap: 20 }}>
                <View style={{ flexDirection: 'row', gap: 26 }}>
                  <Button
                    // Al terminar la búsqueda se vuelve a crear, para dejar el foco al que aparezca.
                    key={searching ? 'buscando' : 'buscar'}
                    autoFocus={saved.length === 0 && (searching || others.length === 0)}
                    label={searching ? t`Buscando` : t`Buscar otra vez`}
                    onPress={search}
                    onFocus={() => setFocusedId(null)}
                  />
                  <Button
                    label={t`Escribir la dirección`}
                    onPress={() => void typeAddress()}
                    onFocus={() => setFocusedId(null)}
                  />
                  <Button
                    icon="sliders"
                    label={t`Ajustes de la tienda`}
                    onPress={() => setSettingsOpen(true)}
                    onFocus={() => setFocusedId(null)}
                  />
                  <Button
                    icon="check"
                    label={t`Diagnóstico`}
                    onPress={() => setChecking(true)}
                    onFocus={() => setFocusedId(null)}
                  />
                </View>
                {adding === null ? null : (
                  <Text style={[type.body, { color: TONE[adding.tone] }]}>{adding.text}</Text>
                )}
                {client === null ? null : (
                  <VersionInfo
                    client={client}
                    onUpdate={onUpdate}
                    onFocus={() => setFocusedId(null)}
                  />
                )}
              </View>
            </FocusScope>
          </View>
        </ScrollView>
      </View>
      <Hints
        hints={
          focused
            ? [
                ['cross', t`Usar este servidor`],
                ['triangle', t`Probar conexión`],
                ['square', t`Olvidar`],
                ...SECTION_HINT,
              ]
            : [['cross', t`Elegir`], ...SECTION_HINT]
        }
      />
      {entering === null ? null : (
        <LoginDialog
          server={entering}
          onClose={() => setEntering(null)}
          onDone={({ token }) => {
            profiles.save(entering.name, entering.baseUrl, token);
            setEntering(null);
            onConnected();
          }}
        />
      )}
      {checking ? <DiagnosticsScreen client={client} onClose={() => setChecking(false)} /> : null}
      {settingsOpen ? <StoreSettings onClose={() => setSettingsOpen(false)} /> : null}
      {removing === null ? null : (
        <ConfirmDialog
          title={t`¿Olvidar ${removing.name}?`}
          message={t`Para volver a usarlo tendrás que entrar con tu cuenta. En el panel del servidor también puedes desconectar esta consola.`}
          confirmLabel={t`Olvidar servidor`}
          keepLabel={t`Conservar`}
          onConfirm={() => {
            favorites.forget(removing.id);
            profiles.remove(removing.id);
          }}
          onClose={() => setRemoving(null)}
        />
      )}
    </FocusScope>
  );
}
