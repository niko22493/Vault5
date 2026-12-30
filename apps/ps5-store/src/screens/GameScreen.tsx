import type { GameDetail, GameSummary, IntegrityState } from '@vault5/contracts';
import { Image, Text, View } from '@ps5-react/core';
import { useEffect, useState } from 'react';
import type { ApiClient } from '../domain/api-client.ts';
import { toAppError, type AppError } from '../domain/errors.ts';
import { formatBytes, formatDate } from '../domain/format.ts';
import { canCancel, canRetry, type QueueJob } from '../domain/queue.ts';
import { useJobs, useServices } from '../services.ts';
import { jobFraction, jobText } from '../ui/job-text.ts';
import { color, screen, type } from '../ui/theme.ts';
import { Button, ConfirmDialog, Hints, Notice, Overlay, ProgressBar } from '../ui/widgets.tsx';

const COVER = 620;
const TEXT_WIDTH = screen.width - screen.margin * 2 - COVER - 80;

const INTEGRITY: Record<IntegrityState, string> = {
  verified: 'Verificada',
  unverified: 'Sin verificar',
  mismatch: 'El hash no coincide',
};

function Fact({ label, value }: { label: string; value: string | null }) {
  return (
    <View style={{ width: 340, gap: 2 }}>
      <Text style={type.small}>{label}</Text>
      <Text style={type.strong}>{value ?? 'Desconocido'}</Text>
    </View>
  );
}

function Actions(props: { game: GameDetail; profileId: string; job: QueueJob | null }) {
  const { game, profileId, job } = props;
  const { queue } = useServices();
  const [confirming, setConfirming] = useState(false);

  if (game.integrity === 'mismatch') {
    return (
      <Text style={[type.body, { color: color.rust }]}>
        El fichero no coincide con su hash de referencia y no se puede instalar. Revísalo en el
        panel del servidor.
      </Text>
    );
  }
  const fraction = job ? jobFraction(job) : null;
  return (
    <View style={{ gap: 20 }}>
      {job ? (
        <Text
          numberOfLines={2}
          style={[type.body, job.state === 'failed' ? { color: color.rust } : null]}
        >
          {jobText(job)}
        </Text>
      ) : null}
      {fraction === null ? null : <ProgressBar width={TEXT_WIDTH} fraction={fraction} />}
      {job && canCancel(job) ? (
        <Button label="Cancelar descarga" onPress={() => setConfirming(true)} />
      ) : job && canRetry(job) ? (
        <Button label="Reintentar" onPress={() => queue.retry(job.id)} />
      ) : job?.state === 'installing' ? null : (
        <Button
          autoFocus
          label={job ? 'Instalar de nuevo' : 'Descargar e instalar'}
          onPress={() => queue.add(profileId, game)}
        />
      )}
      {confirming && job ? (
        <ConfirmDialog
          title={`¿Cancelar ${game.title}?`}
          message="Se borrará lo que ya se ha descargado."
          confirmLabel="Cancelar descarga"
          keepLabel="Seguir descargando"
          onConfirm={() => queue.cancel(job.id)}
          onClose={() => setConfirming(false)}
        />
      ) : null}
    </View>
  );
}

type Load =
  | { status: 'loading' }
  | { status: 'ready'; game: GameDetail }
  | { status: 'error'; error: AppError };

export function GameScreen(props: {
  summary: GameSummary;
  profileId: string;
  client: ApiClient;
  onClose: () => void;
}) {
  const { summary, profileId, client, onClose } = props;
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const jobs = useJobs();
  const job = jobs.find((item) => item.gameId === summary.id && item.profileId === profileId);

  useEffect(() => {
    let mounted = true;
    client.game(summary.id).then(
      (game) => mounted && setLoad({ status: 'ready', game }),
      (error: unknown) => mounted && setLoad({ status: 'error', error: toAppError(error) }),
    );
    return () => {
      mounted = false;
    };
  }, [client, summary.id, attempt]);

  const retry = () => {
    setLoad({ status: 'loading' });
    setAttempt((value) => value + 1);
  };

  return (
    <Overlay solid onClose={onClose}>
      <View
        style={{
          position: 'absolute',
          left: screen.margin,
          top: 120,
          width: screen.width - screen.margin * 2,
          flexDirection: 'row',
          gap: 80,
        }}
      >
        <View
          style={{
            width: COVER,
            height: COVER,
            borderRadius: 8,
            overflow: 'hidden',
            backgroundColor: color.steel,
          }}
        >
          {summary.coverPath === null ? null : (
            <Image
              source={{ uri: client.url(summary.coverPath) }}
              style={{ width: COVER, height: COVER }}
            />
          )}
        </View>
        <View style={{ width: TEXT_WIDTH, gap: 32 }}>
          <Text numberOfLines={3} style={type.hero}>
            {summary.title}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 20 }}>
            <Fact label="Plataforma" value={summary.platform === 'ps5' ? 'PS5' : 'PS4'} />
            <Fact label="ID" value={summary.titleId} />
            <Fact label="Versión" value={summary.version} />
            <Fact label="Tamaño" value={formatBytes(summary.sizeBytes)} />
            <Fact label="Añadido" value={formatDate(summary.addedAt)} />
            <Fact label="Integridad" value={INTEGRITY[summary.integrity]} />
          </View>
          {load.status === 'loading' ? <Text style={type.body}>Cargando la ficha</Text> : null}
          {load.status === 'error' ? (
            <Notice
              title="No se pudo cargar la ficha"
              message={load.error.message}
              action={{ label: 'Reintentar', onPress: retry }}
            />
          ) : null}
          {load.status === 'ready' ? (
            <>
              {load.game.notes === '' ? null : (
                <Text numberOfLines={5} style={type.body}>
                  {load.game.notes}
                </Text>
              )}
              <Actions game={load.game} profileId={profileId} job={job ?? null} />
            </>
          ) : null}
          {/* Siempre presente: garantiza que haya foco mientras carga o si no se puede instalar. */}
          <Button autoFocus label="Volver al catálogo" onPress={onClose} />
        </View>
      </View>
      <Hints
        hints={[
          ['cross', 'Elegir'],
          ['circle', 'Volver'],
        ]}
      />
    </Overlay>
  );
}
