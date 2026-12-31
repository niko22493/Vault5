import { Text, View } from '@ps5-react/core';
import type { ApiClient } from '../domain/api-client.ts';
import { formatBytes, formatPercent } from '../domain/format.ts';
import { isFinished } from '../domain/queue.ts';
import { useJobs, useServices, useUpdater } from '../services.ts';
import { color, type } from './theme.ts';
import { ProgressBar } from './motion.tsx';
import { Button, Dialog } from './widgets.tsx';

const WIDTH = 1040;
const PADDING = 52;

/** Novedades, descarga y aviso de cierre de una versión nueva de la tienda. */
export function UpdateDialog({
  client,
  onClose,
}: {
  client: ApiClient | null;
  onClose: () => void;
}) {
  const { updater, version } = useServices();
  const { phase, update, receivedBytes, error } = useUpdater();
  const waiting = useJobs().some((job) => !isFinished(job));
  const downloading = phase === 'downloading' || phase === 'verifying';
  const fraction = update ? receivedBytes / update.sizeBytes : 0;

  const close = () => {
    // Al terminar la descarga la tienda se cierra: no puede seguir sin que se vea.
    updater.cancel();
    if (phase !== 'closing') onClose();
  };

  let status: string;
  if (phase === 'closing') {
    status = 'Vault5 se va a cerrar y se abrirá al terminar. No apagues la consola.';
  } else if (phase === 'verifying') {
    status = 'Comprobando el paquete';
  } else if (downloading) {
    status = `Descargando, ${formatPercent(fraction)}`;
  } else if (!update) {
    status = `Sigues en la versión ${version}. Puedes volver a buscarla en Servidores.`;
  } else if (waiting) {
    status = 'Espera a que terminen tus descargas: para actualizar hay que cerrar la aplicación.';
  } else {
    status = `Tienes la ${version}. Son ${formatBytes(update.sizeBytes)}, y Vault5 se cerrará y se volverá a abrir.`;
  }

  return (
    <Dialog width={WIDTH} onClose={close}>
      <Text style={type.title}>
        {update ? `Vault5 ${update.version}` : 'No se pudo actualizar'}
      </Text>
      {update?.notes.map((note) => (
        <Text key={note} numberOfLines={2} style={[type.body, { color: color.soft }]}>
          {note}
        </Text>
      ))}
      {error === null ? null : <Text style={[type.body, { color: color.danger }]}>{error}</Text>}
      <Text style={[type.body, { color: color.muted }]}>{status}</Text>
      {downloading ? (
        <ProgressBar
          busy
          width={WIDTH - PADDING * 2 - 2}
          fraction={phase === 'verifying' ? null : fraction}
        />
      ) : null}
      {phase === 'closing' ? (
        // Algo debe tener el foco, o el mando dejaría de responder si la tienda no se cierra.
        <View focusable autoFocus style={{ height: 1 }} />
      ) : (
        <View style={{ flexDirection: 'row', gap: 26, marginTop: 22 }}>
          {update && client && !downloading && !waiting ? (
            <Button
              primary
              autoFocus
              label={error === null ? 'Actualizar' : 'Reintentar'}
              onPress={() => void updater.start(client)}
            />
          ) : null}
          <Button
            key={downloading ? 'cancelar' : 'cerrar'}
            autoFocus={downloading || !update || waiting}
            label={downloading ? 'Cancelar' : update ? 'Ahora no' : 'Cerrar'}
            onPress={close}
          />
        </View>
      )}
    </Dialog>
  );
}
