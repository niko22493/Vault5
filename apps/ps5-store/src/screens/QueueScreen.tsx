import type { GameSummary, Platform } from '@vault5/contracts';
import { FocusScope, Pressable, ScrollView, Text, View } from '@ps5-react/core';
import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ApiClient } from '../domain/api-client.ts';
import { diskLabel, type Disk } from '../domain/disks.ts';
import { NO_FILTERS } from '../domain/catalog.ts';
import { formatBytes, formatRemaining, plural } from '../domain/format.ts';
import { isBusy, jobFraction, jobName, jobText } from '../domain/job-text.ts';
import {
  canAdvance,
  canCancel,
  canPause,
  canRetry,
  isFinished,
  type QueueJob,
} from '../domain/queue-job.ts';
import { useJobs, useProfiles, useServices, useSettings } from '../services.ts';
import { DownloadSettings, speedLabel } from '../ui/DownloadSettings.tsx';
import { ProgressBar } from '../ui/motion.tsx';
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
import { Artwork, Backdrop, BoxArt, coverHeight } from '../ui/artwork.tsx';
import { Ring, useFocused } from '../ui/controls.tsx';
import { ConfirmDialog, Notice } from '../ui/dialogs.tsx';
import { Hints, SECTION_HINT, type Hint } from '../ui/pad.tsx';

import { DiskUsage, StorageScreen } from './StorageScreen.tsx';
import { msg, t, tr } from '../i18n/index.ts';

const LIST_WIDTH = 1230;
const SIDE_WIDTH = contentWidth - LIST_WIDTH - 60;
const COVER = { width: 84, height: coverHeight(84) };
const HEADING_HEIGHT = 84;
/** Así caben las tres tarjetas sobre la leyenda de botones, también con dos discos. */
const CARD_PADDING = 24;
/** Los que caben en la tarjeta. */
const SHOWN_DISKS = 2;

/** Debajo de la cabecera, hasta el final de la pantalla. */
const BACKDROP = { width: screen.width, height: screen.height - screen.header };

/** Imágenes de los juegos de la cola. Las direcciones caducan, así que no se guardan con ella. */
function useCovers(jobs: QueueJob[], client: ApiClient | null, profileId: string | null) {
  const [games, setGames] = useState<GameSummary[]>([]);
  const wanted = jobs
    .filter((job) => job.profileId === profileId)
    .map((job) => job.gameId)
    .filter((id, index, ids) => ids.indexOf(id) === index)
    .slice(0, 30)
    .join(',');
  useEffect(() => {
    if (!client || wanted === '') return;
    let mounted = true;
    client.games({ ...NO_FILTERS, ids: wanted.split(','), page: 1 }).then(
      ({ items }) => mounted && setGames(items),
      // Sin carátulas la cola funciona igual.
      () => undefined,
    );
    return () => {
      mounted = false;
    };
  }, [client, wanted]);
  return useMemo(
    () =>
      new Map(
        games.map(({ id, coverPath, coverRatio, backdropPath, platform }): [string, Cover] => [
          id,
          {
            url: client && coverPath !== null ? client.url(coverPath) : null,
            ratio: coverRatio,
            backdrop: client && backdropPath !== null ? client.url(backdropPath) : null,
            platform,
          },
        ]),
      ),
    [games, client],
  );
}

interface Cover {
  url: string | null;
  ratio: number | null;
  backdrop: string | null;
  platform: Platform;
}

/** Avanza una cada vez: las demás no se vuelven a dibujar. */
const JobRow = memo(function JobRow(props: {
  job: QueueJob;
  cover: Cover | null;
  first: boolean;
  onFocus: (id: string) => void;
  onPress: (job: QueueJob) => void;
}) {
  const { job, cover, first } = props;
  const [focused, focusProps] = useFocused();
  const fraction = jobFraction(job);
  const tone =
    job.state === 'failed' ? color.danger : job.state === 'completed' ? color.ok : color.muted;
  return (
    <Pressable
      autoFocus={first}
      onFocus={() => {
        focusProps.onFocus();
        props.onFocus(job.id);
      }}
      onBlur={focusProps.onBlur}
      onPress={() => props.onPress(job)}
      style={{
        width: LIST_WIDTH,
        minHeight: 148,
        padding: 18,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 26,
        borderRadius: radius.card,
        ...glass.panel,
      }}
    >
      {cover === null ? (
        <Artwork url={null} title={job.title} {...COVER} corner={0} />
      ) : (
        <BoxArt
          url={cover.url}
          ratio={cover.ratio}
          platform={cover.platform}
          title={job.title}
          width={COVER.width}
        />
      )}
      <View style={{ flex: 1, gap: 10 }}>
        <View style={{ flexDirection: 'row', gap: 16 }}>
          <Text numberOfLines={1} style={[type.strong, { maxWidth: 640 }]}>
            {job.title}
          </Text>
          {job.label === null ? null : (
            <Text
              numberOfLines={1}
              style={[type.label, { maxWidth: 400, lineHeight: 34, color: color.soft }]}
            >
              {job.label}
            </Text>
          )}
        </View>
        {isBusy(job) || job.state === 'waiting' || job.state === 'paused' ? (
          <ProgressBar width={LIST_WIDTH - 158} fraction={fraction} busy={isBusy(job)} />
        ) : null}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 24 }}>
          <Text numberOfLines={2} style={[type.small, { flex: 1, color: tone }]}>
            {jobText(job)}
          </Text>
          {isFinished(job) ? <Text style={type.small}>{formatBytes(job.sizeBytes)}</Text> : null}
        </View>
      </View>
      {focused ? <Ring corner={radius.card} /> : null}
    </Pressable>
  );
});

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View
      style={{
        width: SIDE_WIDTH,
        padding: CARD_PADDING,
        gap: 10,
        borderRadius: radius.card,
        ...glass.panel,
      }}
    >
      <Text style={[type.strong, { marginBottom: 4 }]}>{title}</Text>
      {children}
    </View>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 20 }}>
      <Text style={type.small}>{label}</Text>
      <Text style={[type.small, { color: color.text }]}>{value}</Text>
    </View>
  );
}

const STATE_LABEL: Partial<Record<QueueJob['state'], string>> = {
  downloading: msg`Descargando`,
  verifying: msg`Comprobando`,
  waiting: msg`Sin conexión`,
  installing: msg`Instalando`,
};

/** Con el foco en las tarjetas no hay ninguna descarga elegida. */
const CARD = 'tarjeta';

/** Tarjeta que abre algo. */
function CardButton(props: { onFocus: () => void; onPress: () => void; children: ReactNode }) {
  const [focused, focusProps] = useFocused();
  return (
    <Pressable
      onFocus={() => {
        focusProps.onFocus();
        props.onFocus();
      }}
      onBlur={focusProps.onBlur}
      onPress={props.onPress}
    >
      {props.children}
      {focused ? <Ring corner={radius.card} /> : null}
    </Pressable>
  );
}

const StorageCard = memo(function StorageCard({ disks }: { disks: Disk[] }) {
  return (
    <Card title={t`Almacenamiento`}>
      {disks.length === 0 ? (
        <Text style={type.small}>{t`Ver los juegos instalados`}</Text>
      ) : (
        <View style={{ gap: 20 }}>
          {disks.slice(0, SHOWN_DISKS).map((disk) => (
            <DiskUsage key={disk.root} disk={disk} width={SIDE_WIDTH - CARD_PADDING * 2 - 2} />
          ))}
        </View>
      )}
    </Card>
  );
});

const SettingsCard = memo(function SettingsCard() {
  const { canInstallLive } = useServices();
  const { live, maxBytesPerSecond, disk } = useSettings();
  return (
    <Card title={t`Ajustes`}>
      <Fact label={t`Límite`} value={speedLabel(maxBytesPerSecond)} />
      <Fact label={t`Se guarda en`} value={diskLabel(disk)} />
      {canInstallLive ? <Fact label={t`Modo directo`} value={live ? t`Activado` : t`No`} /> : null}
    </Card>
  );
});

function Activity(props: {
  jobs: QueueJob[];
  disks: Disk[];
  onFocus: () => void;
  onOpen: (panel: 'storage' | 'settings') => void;
}) {
  const { jobs, disks, onFocus, onOpen } = props;
  const active = jobs.find((job) => STATE_LABEL[job.state] !== undefined);
  const downloading = active?.state === 'downloading' ? active : null;
  const remaining = downloading
    ? formatRemaining(
        (downloading.sizeBytes ?? 0) - downloading.receivedBytes,
        downloading.bytesPerSecond,
      )
    : null;
  return (
    <View style={{ width: SIDE_WIDTH, gap: 20 }}>
      <Card title={t`Actividad`}>
        <Fact
          label={t`Estado`}
          value={tr((active && STATE_LABEL[active.state]) ?? msg`En reposo`)}
        />
        <Fact
          label={t`Velocidad`}
          value={downloading ? `${formatBytes(downloading.bytesPerSecond)}/s` : t`Ninguna`}
        />
        <Fact label={t`Tiempo restante`} value={remaining ?? t`Ninguno`} />
        <Fact
          label={t`En cola`}
          value={String(jobs.filter((job) => job.state === 'queued').length)}
        />
      </Card>
      <CardButton onFocus={onFocus} onPress={() => onOpen('storage')}>
        <StorageCard disks={disks} />
      </CardButton>
      <CardButton onFocus={onFocus} onPress={() => onOpen('settings')}>
        <SettingsCard />
      </CardButton>
    </View>
  );
}

export function QueueScreen({ client }: { client: ApiClient | null }) {
  const { queue, disks: readDisks } = useServices();
  const { activeId } = useProfiles();
  const jobs = useJobs();
  const covers = useCovers(jobs, client, activeId);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<QueueJob | null>(null);
  const [open, setOpen] = useState<'storage' | 'settings' | null>(null);
  const finished = jobs.filter(isFinished).length;
  // Se vuelve a medir cuando termina algo o se abre un panel, no en cada avance.
  const disks = useMemo(() => {
    void [finished, open];
    return readDisks();
  }, [readDisks, finished, open]);
  const focused = jobs.find((job) => job.id === focusedId) ?? null;
  const shown = focused ?? jobs[0];
  const backdrop = (shown && covers.get(shown.gameId)?.backdrop) ?? null;
  const groups = [
    { title: t`En curso`, items: jobs.filter((job) => !isFinished(job)) },
    { title: t`Terminadas`, items: jobs.filter(isFinished) },
  ].filter(({ items }) => items.length > 0);

  const press = useCallback(
    (job: QueueJob) => {
      if (canPause(job)) queue.pause(job.id);
      else if (job.state === 'paused') queue.resume(job.id);
      else if (canRetry(job)) queue.retry(job.id);
    },
    [queue],
  );

  const hints: Hint[] = focusedId === CARD ? [['cross', t`Abrir`]] : [];
  if (focused && canPause(focused)) hints.push(['cross', t`Pausar`]);
  if (focused?.state === 'paused') hints.push(['cross', t`Continuar`]);
  if (focused && canAdvance(jobs, focused.id)) hints.push(['triangle', t`Adelantar`]);
  if (focused && canCancel(focused)) hints.push(['square', t`Cancelar`]);
  if (focused && canRetry(focused)) hints.push(['cross', t`Reintentar`]);
  if (focused && isFinished(focused)) hints.push(['square', t`Quitar de la lista`]);
  hints.push(...SECTION_HINT);

  return (
    <FocusScope
      onAction={(action) => {
        if (!focused) return false;
        if (action === 'triangle') {
          queue.advance(focused.id);
          return true;
        }
        if (action !== 'square') return false;
        if (isFinished(focused)) queue.remove(focused.id);
        else if (canCancel(focused)) setCancelling(focused);
        return true;
      }}
    >
      <View style={{ position: 'absolute', left: 0, top: screen.header }}>
        <Backdrop fadeTop drift url={backdrop} {...BACKDROP} />
      </View>
      <View
        style={{
          position: 'absolute',
          left: screen.margin,
          top: screen.header,
          height: HEADING_HEIGHT,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 20,
        }}
      >
        <Text style={type.title}>{t`Descargas`}</Text>
        <Text style={[type.label, { color: color.subtle }]}>
          {jobs.length === 0 ? '' : plural(jobs.length, t`paquete`, t`paquetes`)}
        </Text>
      </View>
      {jobs.length === 0 ? (
        <Notice
          style={{
            position: 'absolute',
            left: screen.margin,
            top: screen.header + HEADING_HEIGHT + 40,
            width: LIST_WIDTH,
          }}
          title={t`No hay descargas`}
          message={t`Abre la ficha de un juego y pulsa Descargar e instalar.`}
        />
      ) : (
        <ScrollView
          style={{
            position: 'absolute',
            left: screen.margin - BLEED,
            top: screen.header + HEADING_HEIGHT,
            width: LIST_WIDTH + BLEED * 2,
            height: contentHeight - HEADING_HEIGHT,
          }}
        >
          <View style={{ padding: BLEED, gap: 22 }}>
            {groups.map(({ title, items }) => (
              <View key={title} style={{ gap: 18, marginBottom: 14 }}>
                <Text style={type.small}>{title}</Text>
                {items.map((job) => (
                  <JobRow
                    key={job.id}
                    job={job}
                    cover={covers.get(job.gameId) ?? null}
                    first={job === groups[0]?.items[0]}
                    onFocus={setFocusedId}
                    onPress={press}
                  />
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      )}
      <View
        style={{
          position: 'absolute',
          left: screen.width - screen.margin - SIDE_WIDTH,
          top: screen.header + HEADING_HEIGHT + BLEED,
        }}
      >
        {/* Los botones dejan de referirse a la última descarga por la que se pasó. */}
        <Activity jobs={jobs} disks={disks} onFocus={() => setFocusedId(CARD)} onOpen={setOpen} />
      </View>
      <Hints hints={hints} />
      {open === 'storage' ? <StorageScreen onClose={() => setOpen(null)} /> : null}
      {open === 'settings' ? (
        <DownloadSettings disks={disks} onClose={() => setOpen(null)} />
      ) : null}
      {cancelling === null ? null : (
        <ConfirmDialog
          title={t`¿Cancelar ${jobName(cancelling)}?`}
          message={t`Se borrará lo que ya se ha descargado.`}
          confirmLabel={t`Cancelar descarga`}
          keepLabel={t`Seguir descargando`}
          onConfirm={() => queue.cancel(cancelling.id)}
          onClose={() => setCancelling(null)}
        />
      )}
    </FocusScope>
  );
}
