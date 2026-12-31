import { parseServerAddress } from '@vault5/contracts';
import { FocusScope, Keyboard, Pressable, ScrollView, Text, View } from '@ps5-react/core';
import { useState } from 'react';
import { ApiClient, checkServer, pairConsole } from '../domain/api-client.ts';
import { NO_FILTERS } from '../domain/catalog.ts';
import { AppError, toAppError } from '../domain/errors.ts';
import { plural } from '../domain/format.ts';
import type { ServerProfile } from '../domain/profiles.ts';
import { useProfiles, useServices, useUpdater } from '../services.ts';
import { BLEED, color, contentHeight, contentWidth, radius, screen, type } from '../ui/theme.ts';
import { Button, ConfirmDialog, Hints, Ring, SECTION_HINT, useFocused } from '../ui/widgets.tsx';

type Status = { tone: 'busy' | 'ok' | 'error'; text: string } | null;
const TONE = { busy: color.muted, ok: color.ok, error: color.danger } as const;

function ServerRow(props: {
  profile: ServerProfile;
  active: boolean;
  first: boolean;
  status: Status;
  onFocus: () => void;
  onPress: () => void;
}) {
  const { profile, active, status } = props;
  const [focused, focusProps] = useFocused();
  return (
    <Pressable
      autoFocus={props.first}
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
        backgroundColor: color.surface,
      }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 24 }}>
        <Text numberOfLines={1} style={type.strong}>
          {profile.name}
        </Text>
        {active ? <Text style={[type.small, { color: color.ok }]}>En uso</Text> : null}
      </View>
      <Text style={type.small}>{profile.baseUrl}</Text>
      {status === null ? null : (
        <Text style={[type.small, { color: TONE[status.tone] }]}>{status.text}</Text>
      )}
      {focused ? <Ring corner={radius.card} /> : null}
    </Pressable>
  );
}

/** Versión de la tienda y búsqueda de otra más nueva. */
function VersionInfo(props: { client: ApiClient; onUpdate: () => void; onFocus: () => void }) {
  const { client, onUpdate, onFocus } = props;
  const { updater, version } = useServices();
  const { phase, update, current, error } = useUpdater();
  const [asked, setAsked] = useState(false);
  let status: Status = null;
  if (phase === 'checking') status = { tone: 'busy', text: 'Buscando una versión nueva' };
  else if (error !== null) status = { tone: 'error', text: error };
  else if (asked && current) status = { tone: 'ok', text: 'Tienes la última versión.' };
  return (
    <View style={{ marginTop: 36, gap: 20 }}>
      <Text style={type.section}>{`Vault5 ${version}`}</Text>
      <Button
        label={update ? `Actualizar a la ${update.version}` : 'Buscar actualizaciones'}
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
  const { request, profiles, favorites, deviceName } = useServices();
  const { profiles: saved, activeId } = useProfiles();
  const [adding, setAdding] = useState<Status>(null);
  const [test, setTest] = useState<{ id: string; status: Status } | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ServerProfile | null>(null);
  const focused = saved.find((profile) => profile.id === focusedId) ?? null;

  /** Dirección, comprobación, código y emparejado. Se puede cancelar en cada teclado. */
  const addServer = async () => {
    if (adding?.tone === 'busy' || Keyboard.isOpen) return;
    try {
      if (!Keyboard.available) {
        throw new AppError('UNKNOWN', 'El teclado de la consola no está disponible.');
      }
      const typed = await Keyboard.open({
        title: 'Dirección del servidor',
        placeholder: '192.168.1.20:8787 o vault.midominio.com',
        type: 'url',
        maxLength: 253,
      });
      if (typed.status !== 'done') return;
      const address = parseServerAddress(typed.text);
      if (!address.ok) return setAdding({ tone: 'error', text: address.message });

      setAdding({ tone: 'busy', text: `Buscando un servidor en ${address.baseUrl}` });
      const { name } = await checkServer(request, address.baseUrl);
      setAdding({ tone: 'busy', text: `Encontrado: ${name}. Falta el código de emparejado.` });
      const code = await Keyboard.open({
        title: 'Código del panel web, en Consolas',
        placeholder: 'ABCD 2345',
        maxLength: 12,
        enter: 'go',
      });
      if (code.status !== 'done') return setAdding(null);
      setAdding({ tone: 'busy', text: `Emparejando con ${name}` });
      const token = await pairConsole(request, address.baseUrl, code.text, deviceName);
      profiles.save(name, address.baseUrl, token);
      setAdding(null);
      onConnected();
    } catch (error) {
      setAdding({ tone: 'error', text: toAppError(error).message });
    }
  };

  const testServer = async (profile: ServerProfile) => {
    const show = (status: Status) => setTest({ id: profile.id, status });
    show({ tone: 'busy', text: 'Probando la conexión' });
    try {
      const health = await checkServer(request, profile.baseUrl);
      const tested = new ApiClient(request, profile.baseUrl, profiles.tokenOf(profile.id) ?? '');
      const { total } = await tested.games({ ...NO_FILTERS, page: 1 });
      show({
        tone: 'ok',
        text: `Conectado. Vault5 ${health.version}, ${plural(total, 'juego', 'juegos')}.`,
      });
    } catch (error) {
      show({ tone: 'error', text: toAppError(error).message });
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
              <Text style={[type.title, { marginTop: 5, marginBottom: 12 }]}>Servidores</Text>
            ) : (
              <View style={{ marginTop: 60, gap: 20, maxWidth: 1100, marginBottom: 24 }}>
                <Text style={type.hero}>Conecta esta consola a tu servidor</Text>
                <Text style={[type.body, { color: color.muted }]}>
                  Necesitas la dirección del servidor y un código. El código se genera en su panel
                  web, en la sección Consolas.
                </Text>
              </View>
            )}
            {saved.map((profile, index) => (
              <ServerRow
                key={profile.id}
                profile={profile}
                active={profile.id === activeId}
                first={index === 0}
                status={test?.id === profile.id ? test.status : null}
                onFocus={() => setFocusedId(profile.id)}
                onPress={() => {
                  profiles.activate(profile.id);
                  onConnected();
                }}
              />
            ))}
            <FocusScope>
              <View style={{ marginTop: 24, gap: 20 }}>
                <Button
                  primary={saved.length === 0}
                  autoFocus={saved.length === 0}
                  label="Añadir servidor"
                  onPress={() => void addServer()}
                  onFocus={() => setFocusedId(null)}
                />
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
                ['cross', 'Usar este servidor'],
                ['triangle', 'Probar conexión'],
                ['square', 'Olvidar'],
                ...SECTION_HINT,
              ]
            : [['cross', 'Elegir'], ...SECTION_HINT]
        }
      />
      {removing === null ? null : (
        <ConfirmDialog
          title={`¿Olvidar ${removing.name}?`}
          message="Para volver a usarlo necesitarás otro código. Revoca también esta consola en el panel del servidor."
          confirmLabel="Olvidar servidor"
          keepLabel="Conservar"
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
