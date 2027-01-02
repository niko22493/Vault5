import { ScrollView, Text, View } from '@ps5-react/core';
import type { GameDetail, GameSummary } from '@vault5/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ApiClient } from '../domain/api-client.ts';
import { type AppError, toAppError } from '../domain/errors.ts';
import { firmwareFor, needsNewer } from '../domain/firmware.ts';
import { formatBytes } from '../domain/format.ts';
import { genreName } from '../domain/genres.ts';
import { canCancel, isFinished } from '../domain/queue-job.ts';
import type { Selection } from '../domain/queue.ts';
import { excerpt } from '../domain/text.ts';
import { t } from '../i18n/index.ts';
import {
  useFavorites,
  useGameJobs,
  useInstalled,
  useInstalledStatus,
  useInstalledTitle,
  useServices,
} from '../services.ts';
import { GameRow } from '../ui/GameRow.tsx';
import { InstallDialog } from '../ui/InstallDialog.tsx';
import { TrailerPlayer } from '../ui/TrailerPlayer.tsx';
import { UninstallDialog } from '../ui/UninstallDialog.tsx';
import { Backdrop, BoxArt, PLATFORM_LABEL, Score } from '../ui/artwork.tsx';
import { Button } from '../ui/controls.tsx';
import { ConfirmDialog, Notice, Overlay } from '../ui/dialogs.tsx';
import { Hints } from '../ui/pad.tsx';
import { BLEED, color, contentWidth, screen, type } from '../ui/theme.ts';
import { About } from './game/About.tsx';
import { InstallButton, Progress } from './game/InstallButton.tsx';
import { Screenshots, Viewer } from './game/Screenshots.tsx';

const COVER_WIDTH = 360;

const COVER_GAP = 60;

export const COLUMN = 1060;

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
