import type { AddonKind, GameDetail, GameSummary, IntegrityState } from '@vault5/contracts';
import {
  FocusScope,
  Image,
  Pressable,
  ScrollView,
  Text,
  View,
  useController,
} from '@ps5-react/core';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ApiClient } from '../domain/api-client.ts';
import { toAppError, type AppError } from '../domain/errors.ts';
import { firmwareFor, needsNewer } from '../domain/firmware.ts';
import { formatBytes, formatDate, plural } from '../domain/format.ts';
import { genreName } from '../domain/genres.ts';
import { isBusy, jobFraction, jobText } from '../domain/job-text.ts';
import type { InstalledStatus } from '../domain/installed.ts';
import {
  canCancel,
  canPause,
  canRetry,
  isFinished,
  type QueueJob,
  type Selection,
} from '../domain/queue.ts';
import { excerpt, paragraphs } from '../domain/text.ts';
import {
  useFavorites,
  useGameJobs,
  useInstalled,
  useInstalledStatus,
  useInstalledTitle,
  useServices,
} from '../services.ts';
import { InstallDialog } from '../ui/InstallDialog.tsx';
import { UninstallDialog } from '../ui/UninstallDialog.tsx';
import { GameRow } from '../ui/GameRow.tsx';
import { ProgressBar } from '../ui/motion.tsx';
import { useRemoteMedia } from '../ui/remote-media.ts';
import { TrailerPlayer } from '../ui/TrailerPlayer.tsx';
import { BLEED, color, contentWidth, glass, radius, screen, type } from '../ui/theme.ts';
import {
  Artwork,
  Backdrop,
  BoxArt,
  Button,
  ConfirmDialog,
  FORMAT_LABEL,
  Hints,
  Notice,
  Overlay,
  PLATFORM_LABEL,
  Ring,
  Score,
  useFocused,
} from '../ui/widgets.tsx';
import { msg, t, tr } from '../i18n/index.ts';

const COVER_WIDTH = 360;
const COVER_GAP = 60;
const COLUMN = 1060;
const SHOT = { width: 480, height: 270 };
const SHOT_GAP = 26;

const INTEGRITY: Record<IntegrityState, string> = {
  verified: msg`Verificada`,
  unverified: msg`Sin verificar`,
  mismatch: msg`El hash no coincide`,
};

/** Aparece antes que los datos completos (`game`) para tener el foco desde el principio. */
function InstallButton(props: {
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
function Progress({ jobs }: { jobs: QueueJob[] }) {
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

function Shot(props: { url: string; onPress: () => void }) {
  const [focused, focusProps] = useFocused();
  return (
    <Pressable {...focusProps} onPress={props.onPress} style={SHOT}>
      <Artwork url={props.url} title={t`Captura no disponible`} {...SHOT} />
      {focused ? <Ring corner={radius.cover} /> : null}
    </Pressable>
  );
}

const Screenshots = memo(function Screenshots(props: {
  urls: string[];
  onOpen: (index: number) => void;
}) {
  const { urls, onOpen } = props;
  return (
    <View scrollAnchor style={{ paddingTop: 30 }}>
      <Text
        style={[type.section, { marginLeft: screen.margin, marginBottom: 4 }]}
      >{t`Capturas`}</Text>
      <FocusScope row>
        <ScrollView
          horizontal
          style={{
            width: screen.width - screen.margin + BLEED,
            marginLeft: screen.margin - BLEED,
            height: SHOT.height + BLEED * 2,
          }}
        >
          <View
            style={{
              // Sin un ancho explícito, la consola no sabe que hay más que desplazar.
              width: urls.length * (SHOT.width + SHOT_GAP) - SHOT_GAP + BLEED + screen.margin,
              flexDirection: 'row',
              gap: SHOT_GAP,
              padding: BLEED,
            }}
          >
            {urls.map((url, index) => (
              <Shot key={url} url={url} onPress={() => onOpen(index)} />
            ))}
          </View>
        </ScrollView>
      </FocusScope>
    </View>
  );
});

/** Capturas a pantalla completa. Izquierda y derecha pasan de una a otra. */
function Viewer(props: { urls: string[]; first: number; onClose: () => void }) {
  const { urls, first, onClose } = props;
  const [index, setIndex] = useState(first);
  useController((action) => {
    if (action !== 'left' && action !== 'right') return;
    const next = index + (action === 'right' ? 1 : -1);
    setIndex(Math.min(urls.length - 1, Math.max(0, next)));
  });
  const { uri, onLoad, onError } = useRemoteMedia(urls[index] ?? null);
  return (
    <Overlay solid onClose={onClose}>
      <View focusable autoFocus style={{ width: screen.width, height: screen.height }}>
        {uri === null ? null : (
          <Image
            key={uri}
            source={{ uri }}
            resizeMode="contain"
            style={{ width: screen.width, height: screen.height }}
            onLoad={onLoad}
            onError={onError}
          />
        )}
      </View>
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: screen.height - 160,
          width: screen.width,
          height: 160,
          backgroundGradient: {
            type: 'linear',
            angle: 180,
            stops: [
              { color: '#00000000', offset: 0 },
              { color: '#000000e6', offset: 1 },
            ],
          },
        }}
      />
      <Text
        style={[
          type.small,
          { position: 'absolute', left: screen.margin, top: screen.height - 51, color: color.text },
        ]}
      >
        {t`${index + 1} de ${urls.length}`}
      </Text>
      <Hints
        hints={[
          ['leftRight', t`Cambiar`],
          ['circle', t`Cerrar`],
        ]}
      />
    </Overlay>
  );
}

function Fact({ label, value }: { label: string; value: string | null }) {
  return (
    <View style={{ width: 250, gap: 2 }}>
      <Text style={[type.small, { color: color.subtle }]}>{label}</Text>
      <Text numberOfLines={2} style={type.label}>
        {value ?? t`Desconocido`}
      </Text>
    </View>
  );
}

function count(game: GameDetail, kind: AddonKind, one: string, many: string): string {
  const { length } = game.addons.filter((addon) => addon.kind === kind);
  return length === 0 ? '' : plural(length, one, many);
}

/** Enfocable aunque no haga nada: así la pantalla baja hasta aquí. */
const About = memo(function About({ game }: { game: GameDetail }) {
  const [focused, focusProps] = useFocused();
  // Arriba ya se lee la descripción si cabe entera.
  const long = excerpt(game.description) !== game.description.replace(/\s+/g, ' ').trim();
  const texts = [...(long ? paragraphs(game.description) : []), ...paragraphs(game.notes)];
  return (
    <View
      {...focusProps}
      focusable
      scrollAnchor
      style={{
        marginLeft: screen.margin,
        marginTop: 34,
        width: contentWidth,
        padding: 36,
        gap: 26,
        borderRadius: radius.card,
        ...glass.panel,
      }}
    >
      <Text style={type.section}>{t`Información`}</Text>
      {texts.length === 0 ? null : (
        // Con `maxWidth`, el motor mide el texto a todo lo ancho, y el panel se queda corto.
        <View style={{ width: 1240, gap: 12 }}>
          {texts.map((text, index) => (
            <Text key={index} style={[type.body, { color: color.muted }]}>
              {text}
            </Text>
          ))}
        </View>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 22, columnGap: 36 }}>
        <Fact label={t`Compañía`} value={game.developer} />
        <Fact label="ID" value={game.titleId} />
        <Fact label={t`Versión`} value={game.version} />
        <Fact label={t`Tamaño`} value={formatBytes(game.sizeBytes)} />
        {game.minFirmware === null ? null : (
          <Fact label={t`Firmware mínimo`} value={game.minFirmware} />
        )}
        {game.format === 'pkg' ? null : (
          <Fact label={t`Formato`} value={tr(FORMAT_LABEL[game.format])} />
        )}
        <Fact label={t`Añadido`} value={formatDate(game.addedAt)} />
        <Fact label={t`Integridad`} value={tr(INTEGRITY[game.integrity])} />
        {game.addons.length === 0 ? null : (
          <Fact
            label={t`Extras`}
            value={[
              count(game, 'update', t`actualización`, t`actualizaciones`),
              count(game, 'dlc', 'DLC', 'DLC'),
            ]
              .filter(Boolean)
              .join(', ')}
          />
        )}
      </View>
      {focused ? <Ring corner={radius.card} /> : null}
    </View>
  );
});

type Load =
  | { status: 'loading' }
  | { status: 'ready'; game: GameDetail }
  | { status: 'error'; error: AppError };

export function GameScreen(props: {
  summary: GameSummary;
  profileId: string;
  client: ApiClient;
  /** Otro juego desde esta ficha. */
  onOpen: (game: GameSummary) => void;
  onClose: () => void;
}) {
  const { summary, profileId, client, onClose } = props;
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [viewing, setViewing] = useState<number | null>(null);
  const [trailer, setTrailer] = useState(false);
  const [similar, setSimilar] = useState<GameSummary[]>([]);
  const [dialog, setDialog] = useState<'choose' | 'cancel' | 'uninstall' | 'play' | null>(null);
  /** Elegido, a la espera de que se confirme: pide un firmware que la consola no tiene. */
  const [doubtful, setDoubtful] = useState<{ selection: Selection; firmware: string } | null>(null);
  const [wanted, setWanted] = useState(false);
  const pressed = useRef(false);
  const { queue, play, firmware } = useServices();
  const favorites = useFavorites();
  const favorite = favorites.ids.includes(summary.id);
  const status = useInstalledStatus(summary.titleId);
  const installedTitle = useInstalledTitle(summary.titleId);
  const removing = useInstalled((state) => state.removing.has(summary.titleId ?? ''));
  const jobs = useGameJobs(summary.id, profileId);

  const install = useCallback(
    (game: GameDetail, selection: Selection) => {
      const required = firmwareFor(game, selection);
      if (needsNewer(required, firmware)) setDoubtful({ selection, firmware: required });
      else queue.add(profileId, game, selection);
    },
    [queue, profileId, firmware],
  );
  const start = useCallback(
    (game: GameDetail) => {
      if (game.integrity === 'mismatch') return;
      if (game.addons.length > 0) setDialog('choose');
      else install(game, { game: true, addonIds: [] });
    },
    [install],
  );

  useEffect(() => {
    let mounted = true;
    client.game(summary.id).then(
      (game) => {
        if (!mounted) return;
        setLoad({ status: 'ready', game });
        // Se pulsó instalar mientras cargaba.
        if (pressed.current) start(game);
        pressed.current = false;
      },
      (error: unknown) => mounted && setLoad({ status: 'error', error: toAppError(error) }),
    );
    return () => {
      mounted = false;
    };
  }, [client, summary.id, attempt, start]);

  useEffect(() => {
    let mounted = true;
    void client.similar(summary.id).then((games) => mounted && setSimilar(games));
    return () => {
      mounted = false;
    };
  }, [client, summary.id]);

  const retry = () => {
    setLoad({ status: 'loading' });
    setAttempt((value) => value + 1);
  };

  const game = load.status === 'ready' ? load.game : null;
  const urls = useMemo(
    () => game?.screenshots.map((path) => client.url(path)) ?? [],
    [game, client],
  );
  const playButton =
    summary.titleId !== null && status !== null && !removing && jobs.every(isFinished) ? (
      <Button
        primary={status === 'installed'}
        autoFocus={status === 'installed'}
        icon="play"
        label={t`Jugar`}
        onPress={() => {
          // Con la tienda cerrada no se descarga nada.
          const active = queue.snapshot.some((job) => !isFinished(job) && job.state !== 'paused');
          if (active) setDialog('play');
          else play(summary.titleId ?? '');
        }}
      />
    ) : null;
  const imageUrl = (path: string | null) => (path === null ? null : client.url(path));
  const credits = [game?.developer, summary.year, summary.genres.map(genreName).join(', ')].filter(
    Boolean,
  );

  return (
    <Overlay
      solid
      onClose={onClose}
      onAction={(action) => {
        if (action === 'square') favorites.toggle(summary.id);
      }}
    >
      {/* No se desplaza con lo demás: así se ve siempre a través de los paneles. */}
      <Backdrop
        url={imageUrl(summary.backdropPath)}
        width={screen.width}
        height={screen.height}
        floor="#000000b0"
      />
      <ScrollView style={{ width: screen.width, height: screen.height - screen.footer }}>
        <View
          scrollAnchor
          style={{
            minHeight: 610,
            paddingTop: 80,
            paddingLeft: screen.margin,
            flexDirection: 'row',
            gap: COVER_GAP,
          }}
        >
          <BoxArt
            url={imageUrl(summary.coverPath)}
            ratio={summary.coverRatio}
            title={summary.title}
            platform={summary.platform}
            width={COVER_WIDTH}
          />
          <View style={{ width: COLUMN, gap: 20 }}>
            <Text numberOfLines={2} style={type.hero}>
              {summary.title}
            </Text>
            {credits.length === 0 ? null : (
              <View style={{ flexDirection: 'row', gap: 32 }}>
                {credits.map((credit) => (
                  <Text key={credit} style={[type.label, { color: color.muted }]}>
                    {credit}
                  </Text>
                ))}
              </View>
            )}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 24 }}>
              {summary.score === null ? null : <Score value={summary.score} />}
              <Text style={type.label}>{PLATFORM_LABEL[summary.platform]}</Text>
              <Text style={type.label}>{formatBytes(summary.sizeBytes)}</Text>
              {summary.version === null ? null : (
                <Text style={type.label}>{t`Versión ${summary.version}`}</Text>
              )}
              {status === null ? null : (
                <Text style={[type.label, { color: color.ok }]}>
                  {status === 'installed'
                    ? t`Instalado`
                    : t`Actualización ${summary.newestVersion ?? ''} disponible`}
                </Text>
              )}
            </View>
            {summary.description === '' ? null : (
              <Text numberOfLines={5} style={[type.body, { color: color.soft }]}>
                {excerpt(summary.description)}
              </Text>
            )}
            {game?.integrity === 'mismatch' ? (
              <Text style={[type.label, { color: color.danger }]}>
                {t`El fichero no coincide con su hash de referencia y no se puede instalar. Revísalo en el panel del servidor.`}
              </Text>
            ) : null}
            {game && status === null && needsNewer(game.minFirmware, firmware) ? (
              <Text style={[type.label, { color: color.warning }]}>
                {t`Pide el firmware ${game.minFirmware} y esta consola tiene el ${firmware ?? ''}.`}
              </Text>
            ) : null}
            {jobs.length > 0 ? <Progress jobs={jobs} /> : null}
            {load.status === 'error' ? (
              <Notice
                title={t`No se pudo cargar la ficha`}
                message={load.error.message}
                action={{ label: t`Reintentar`, onPress: retry }}
              />
            ) : (
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  columnGap: 26,
                  rowGap: 20,
                  marginTop: 14,
                  width: contentWidth - COVER_WIDTH - COVER_GAP,
                }}
              >
                {status === 'installed' ? playButton : null}
                <InstallButton
                  game={game ?? summary}
                  status={status}
                  jobs={jobs}
                  waiting={wanted && !game}
                  onCancel={() => setDialog('cancel')}
                  onInstall={() => {
                    if (game) return start(game);
                    pressed.current = true;
                    setWanted(true);
                  }}
                />
                {status === 'installed' ? null : playButton}
                {game?.trailerPath ? (
                  <Button icon="film" label={t`Ver tráiler`} onPress={() => setTrailer(true)} />
                ) : null}
                {/* Siempre presente: garantiza que haya foco cuando no se puede instalar. */}
                <Button
                  autoFocus
                  icon={favorite ? 'heartFull' : 'heart'}
                  label={favorite ? t`En favoritos` : t`Añadir a favoritos`}
                  onPress={() => favorites.toggle(summary.id)}
                />
                {installedTitle?.canUninstall === true && jobs.every(isFinished) ? (
                  <Button
                    label={removing ? t`Desinstalando` : t`Desinstalar`}
                    onPress={() => {
                      if (!removing) setDialog('uninstall');
                    }}
                  />
                ) : null}
              </View>
            )}
          </View>
        </View>
        {urls.length === 0 ? null : <Screenshots urls={urls} onOpen={setViewing} />}
        {game ? <About game={game} /> : null}
        {game && similar.length > 0 ? (
          <View style={{ marginLeft: screen.margin - BLEED, marginTop: 40 }}>
            <GameRow
              title={t`Juegos parecidos`}
              games={similar}
              client={client}
              onOpen={props.onOpen}
            />
          </View>
        ) : null}
        <View style={{ height: 48 }} />
      </ScrollView>
      <Hints
        hints={[
          ['cross', t`Elegir`],
          ['square', t`Favorito`],
          ['circle', t`Volver`],
        ]}
      />
      {dialog === 'cancel' ? (
        <ConfirmDialog
          title={t`¿Cancelar ${summary.title}?`}
          message={t`Se borrará lo que ya se ha descargado.`}
          confirmLabel={t`Cancelar descarga`}
          keepLabel={t`Seguir descargando`}
          onConfirm={() => jobs.filter(canCancel).forEach((job) => queue.cancel(job.id))}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'play' ? (
        <ConfirmDialog
          title={t`¿Abrir ${summary.title}?`}
          message={t`Hay descargas en marcha. Se detienen al cerrar la tienda y siguen donde estaban cuando la vuelvas a abrir.`}
          confirmLabel={t`Jugar`}
          keepLabel={t`Seguir descargando`}
          onConfirm={() => play(summary.titleId ?? '')}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {doubtful && game ? (
        <ConfirmDialog
          title={t`Puede que no funcione en esta consola`}
          message={t`Lo que has elegido pide el firmware ${doubtful.firmware} y esta consola tiene el ${firmware ?? ''}. Si no está adaptado, se instalará pero no se abrirá.`}
          confirmLabel={t`Descargar igualmente`}
          keepLabel={t`No descargar`}
          onConfirm={() => queue.add(profileId, game, doubtful.selection)}
          onClose={() => setDoubtful(null)}
        />
      ) : null}
      {dialog === 'uninstall' && installedTitle ? (
        <UninstallDialog title={installedTitle} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === 'choose' && game ? (
        <InstallDialog
          game={game}
          status={status}
          jobs={jobs}
          firmware={firmware}
          onInstall={(selection) => install(game, selection)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {viewing === null ? null : (
        <Viewer urls={urls} first={viewing} onClose={() => setViewing(null)} />
      )}
      {trailer && game?.trailerPath ? (
        <TrailerPlayer
          url={client.url(game.trailerPath)}
          title={summary.title}
          onClose={() => setTrailer(false)}
        />
      ) : null}
    </Overlay>
  );
}
