import { Text, View } from '@ps5-react/core';
import type { GameDetail, GameSummary } from '@vault5/contracts';
import type { InstalledStatus } from '../../domain/installed.ts';
import { isBusy, jobFraction, jobText } from '../../domain/job-text.ts';
import {
  canCancel,
  canPause,
  canRetry,
  isFinished,
  type QueueJob,
} from '../../domain/queue-job.ts';
import { t } from '../../i18n/index.ts';
import { useServices } from '../../services.ts';
import { Button } from '../../ui/controls.tsx';
import { ProgressBar } from '../../ui/motion.tsx';
import { color, type } from '../../ui/theme.ts';
import { COLUMN } from '../GameScreen.tsx';

/** Aparece antes que los datos completos (`game`) para tener el foco desde el principio. */
export function InstallButton(props: {
  game: GameSummary | GameDetail;
  status: InstalledStatus | null;
  /** Los de este juego. */
  jobs: QueueJob[];
  /** Se ha pulsado y se espera a que lleguen los datos. */
  waiting: boolean;
  onInstall: () => void;
  onCancel: () => void;
}) {
  const { game, status, jobs, waiting } = props;
  const { queue } = useServices();
  if (game.integrity === 'mismatch') return null;
  const failed = jobs.filter(canRetry);
  if (jobs.some(canCancel)) {
    const active = jobs.filter(canPause);
    return (
      <>
        <Button
          primary
          autoFocus
          label={active.length > 0 ? t`Pausar` : t`Continuar`}
          onPress={() => {
            if (active.length > 0) active.forEach((job) => queue.pause(job.id));
            else jobs.forEach((job) => queue.resume(job.id));
          }}
        />
        <Button label={t`Cancelar descarga`} onPress={props.onCancel} />
      </>
    );
  }
  if (jobs.some((job) => job.state === 'installing')) return null;
  if (failed.length > 0) {
    return (
      <Button
        primary
        autoFocus
        label={t`Reintentar`}
        onPress={() => failed.forEach((job) => queue.retry(job.id))}
      />
    );
  }
  const fresh = jobs.length === 0 && status === null;
  const again = 'addons' in game && game.addons.length > 0 ? t`Instalar más` : t`Instalar de nuevo`;
  return (
    <Button
      // Si ya está al día, lo principal es jugar.
      primary={status !== 'installed'}
      autoFocus={status !== 'installed'}
      icon="download"
      label={
        waiting
          ? t`Preparando`
          : status === 'update'
            ? t`Actualizar`
            : fresh
              ? t`Descargar e instalar`
              : again
      }
      onPress={props.onInstall}
    />
  );
}

const SHOWN_JOBS = 3;

/** Lo que está en marcha o, si ya no queda nada, cómo acabó. */
export function Progress({ jobs }: { jobs: QueueJob[] }) {
  const unfinished = jobs.filter((job) => !isFinished(job));
  const failed = jobs.filter((job) => job.state === 'failed');
  const shown = unfinished.length > 0 ? unfinished : failed.length > 0 ? failed : jobs.slice(-1);
  return (
    <View style={{ gap: 20 }}>
      {shown.slice(0, SHOWN_JOBS).map((job) => (
        <View key={job.id} style={{ width: COLUMN, gap: 12 }}>
          <Text
            numberOfLines={2}
            style={[type.label, job.state === 'failed' ? { color: color.danger } : null]}
          >
            {job.label === null ? jobText(job) : `${job.label}. ${jobText(job)}`}
          </Text>
          {isBusy(job) || job.state === 'waiting' || job.state === 'paused' ? (
            <ProgressBar width={COLUMN} fraction={jobFraction(job)} busy={isBusy(job)} />
          ) : null}
        </View>
      ))}
    </View>
  );
}
