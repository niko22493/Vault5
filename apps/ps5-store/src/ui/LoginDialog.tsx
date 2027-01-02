import type { ConsoleAccess, LoginRequest } from '@vault5/contracts';
import { Keyboard, Text, View } from '@ps5-react/core';
import { useEffect, useRef, useState } from 'react';
import { claimLogin, loginConsole, requestLogin } from '../domain/api-client.ts';
import type { FoundServer } from '../domain/discovery.ts';
import { toAppError } from '../domain/errors.ts';
import { useServices } from '../services.ts';
import { QrCode } from './QrCode.tsx';
import { color, type } from './theme.ts';
import { Button } from './controls.tsx';
import { Dialog } from './dialogs.tsx';
import { t } from '../i18n/index.ts';

const WIDTH = 1240;
const QR_SIZE = 400;
const COLUMN = WIDTH - 104 - QR_SIZE - 60 - 2;
const POLL_MS = 2000;

/** Entrar en un servidor: con el móvil, o escribiendo el usuario y la contraseña. */
export function LoginDialog(props: {
  server: FoundServer;
  onDone: (access: ConsoleAccess) => void;
  onClose: () => void;
}) {
  const { server, onClose } = props;
  const { baseUrl } = server;
  const { request, deviceName, delay } = useServices();
  const [asked, setAsked] = useState<LoginRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const onDone = useRef(props.onDone);
  useEffect(() => {
    onDone.current = props.onDone;
  });

  useEffect(() => {
    let open = true;
    const wait = async () => {
      const created = await requestLogin(request, baseUrl, deviceName);
      if (open) setAsked(created);
      while (open) {
        await delay(POLL_MS);
        if (!open) return;
        const state = await claimLogin(request, baseUrl, created.id).catch((failure: unknown) => {
          // Un corte momentáneo no invalida el código que ya se ha escaneado.
          if (toAppError(failure).transient) return { status: 'pending' } as const;
          throw failure;
        });
        if (!open) return;
        if (state.status === 'approved') return onDone.current(state);
        if (state.status === 'denied') {
          setAsked(null);
          setError(t`El código ha caducado o se ha rechazado.`);
          return;
        }
      }
    };
    wait().catch((failure: unknown) => {
      if (open) setError(toAppError(failure).message);
    });
    return () => {
      open = false;
    };
  }, [request, baseUrl, deviceName, delay, attempt]);

  const typeCredentials = async () => {
    if (busy || !Keyboard.available || Keyboard.isOpen) return;
    const username = await Keyboard.open({ title: t`Usuario`, maxLength: 40, enter: 'go' });
    if (username.status !== 'done' || username.text.trim() === '') return;
    const password = await Keyboard.open({
      title: t`Contraseña de ${username.text.trim()}`,
      maxLength: 200,
      enter: 'go',
    });
    if (password.status !== 'done') return;
    setBusy(true);
    setError(null);
    try {
      const credentials = { username: username.text.trim(), password: password.text, deviceName };
      onDone.current(await loginConsole(request, baseUrl, credentials));
    } catch (failure) {
      setError(toAppError(failure).message);
      setBusy(false);
    }
  };

  return (
    <Dialog width={WIDTH} onClose={onClose}>
      <View style={{ flexDirection: 'row', gap: 60 }}>
        <View
          style={{
            width: QR_SIZE,
            height: QR_SIZE,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 12,
            backgroundColor: asked ? '#ffffff' : color.raised,
          }}
        >
          {asked ? (
            <QrCode text={baseUrl + asked.path} maxSize={QR_SIZE} />
          ) : (
            <Text style={type.small}>
              {error === null ? t`Preparando el código` : t`Sin código`}
            </Text>
          )}
        </View>
        <View style={{ width: COLUMN, gap: 18 }}>
          <Text numberOfLines={2} style={type.title}>
            {t`Entrar en ${server.name}`}
          </Text>
          <Text style={[type.body, { color: color.muted }]}>
            {t`Escanea el código con el móvil y entra con tu cuenta. La consola se conectará sola.`}
          </Text>
          {asked ? (
            <View style={{ gap: 4 }}>
              <Text style={type.small}>{t`O abre ${baseUrl}/admin y escribe`}</Text>
              <Text style={[type.title, { letterSpacing: 4 }]}>
                {`${asked.code.slice(0, 4)} ${asked.code.slice(4)}`}
              </Text>
            </View>
          ) : null}
          {error === null ? null : (
            <Text style={[type.body, { color: color.danger }]}>{error}</Text>
          )}
          <View style={{ flexDirection: 'row', gap: 26, marginTop: 14 }}>
            <Button
              primary
              autoFocus
              label={busy ? t`Entrando` : t`Usuario y contraseña`}
              onPress={() => void typeCredentials()}
            />
            {asked || error === null ? null : (
              <Button
                label={t`Otro código`}
                onPress={() => {
                  setError(null);
                  setAttempt((value) => value + 1);
                }}
              />
            )}
            <Button label={t`Cancelar`} onPress={onClose} />
          </View>
        </View>
      </View>
    </Dialog>
  );
}
