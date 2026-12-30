import { parseServerAddress } from '@vault5/contracts';
import { FocusScope, Keyboard, Pressable, ScrollView, Text, View } from '@ps5-react/core';
import { useState } from 'react';
import { ApiClient, checkServer, pairConsole } from '../domain/api-client.ts';
import { AppError, toAppError } from '../domain/errors.ts';
import type { ServerProfile } from '../domain/profiles.ts';
import { useProfiles, useServices } from '../services.ts';
import { color, contentHeight, contentWidth, screen, type } from '../ui/theme.ts';
import { Button, ConfirmDialog, Hints, useFocused } from '../ui/widgets.tsx';

type Status = { tone: 'busy' | 'ok' | 'error'; text: string } | null;
const TONE = { busy: color.muted, ok: color.green, error: color.rust } as const;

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
        paddingVertical: 20,
        gap: 6,
        borderRadius: 6,
        borderWidth: 6,
        borderColor: focused ? color.brass : color.steel,
        backgroundColor: color.steel,
      }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 24 }}>
        <Text numberOfLines={1} style={type.title}>
          {profile.name}
        </Text>
        {active ? <Text style={[type.strong, { color: color.green }]}>En uso</Text> : null}
      </View>
      <Text style={type.small}>{profile.baseUrl}</Text>
      {status === null ? null : (
        <Text style={[type.small, { color: TONE[status.tone] }]}>{status.text}</Text>
      )}
    </Pressable>
  );
}

export function ServersScreen({ onConnected }: { onConnected: () => void }) {
  const { request, profiles, deviceName } = useServices();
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
      const client = new ApiClient(request, profile.baseUrl, profiles.tokenOf(profile.id) ?? '');
      const { total } = await client.games({ search: '', platform: null, sort: 'title', page: 1 });
      show({ tone: 'ok', text: `Conectado. Vault5 ${health.version}, ${total} juegos.` });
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
          left: screen.margin,
          top: screen.header,
          width: contentWidth,
          height: contentHeight,
        }}
      >
        <ScrollView style={{ width: contentWidth, height: contentHeight }}>
          <View style={{ gap: 16 }}>
            {saved.length > 0 ? null : (
              <View style={{ marginTop: 40, gap: 20, maxWidth: 1100, marginBottom: 24 }}>
                <Text style={type.hero}>Conecta esta consola a tu servidor</Text>
                <Text style={type.body}>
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
                  autoFocus={saved.length === 0}
                  label="Añadir servidor"
                  onPress={() => void addServer()}
                  onFocus={() => setFocusedId(null)}
                />
                {adding === null ? null : (
                  <Text style={[type.body, { color: TONE[adding.tone] }]}>{adding.text}</Text>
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
                ['L1', 'Sección anterior'],
                ['R1', 'Sección siguiente'],
              ]
            : [
                ['cross', 'Elegir'],
                ['L1', 'Sección anterior'],
                ['R1', 'Sección siguiente'],
              ]
        }
      />
      {removing === null ? null : (
        <ConfirmDialog
          title={`¿Olvidar ${removing.name}?`}
          message="Para volver a usarlo necesitarás otro código. Revoca también esta consola en el panel del servidor."
          confirmLabel="Olvidar servidor"
          keepLabel="Conservar"
          onConfirm={() => profiles.remove(removing.id)}
          onClose={() => setRemoving(null)}
        />
      )}
    </FocusScope>
  );
}
