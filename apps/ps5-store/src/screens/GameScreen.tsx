import type { GameDetail, GameSummary, IntegrityState } from '@vault5/contracts';
import {
  FocusScope,
  Image,
  Pressable,
  ScrollView,
  Text,
  View,
  useController,
} from '@ps5-react/core';
import { useEffect, useState } from 'react';
import type { ApiClient } from '../domain/api-client.ts';
import { toAppError, type AppError } from '../domain/errors.ts';
import { formatBytes, formatDate } from '../domain/format.ts';
import { canCancel, canRetry, type QueueJob } from '../domain/queue.ts';
import { excerpt, paragraphs } from '../domain/text.ts';
import { useFavorites, useJobs, useServices } from '../services.ts';
import { PLATFORM_LABEL } from '../ui/GameCard.tsx';
import { jobFraction, jobText } from '../ui/job-text.ts';
import { BLEED, color, contentWidth, radius, screen, type } from '../ui/theme.ts';
import {
  Artwork,
  Backdrop,
  Button,
  ConfirmDialog,
  Hints,
  Notice,
  Overlay,
  ProgressBar,
  Ring,
  Score,
  useFocused,
} from '../ui/widgets.tsx';

const COVER = { width: 330, height: 440 };
const COLUMN = 1060;
const BACKDROP = { left: 320, width: screen.width - 320, height: 760 };
const SHOT = { width: 480, height: 270 };
const SHOT_GAP = 26;

const INTEGRITY: Record<IntegrityState, string> = {
  verified: 'Verificada',
  unverified: 'Sin verificar',
  mismatch: 'El hash no coincide',
};

/**
 * Aparece antes que los datos completos (`game`) para tener el foco desde el principio. Si se pulsa
 * mientras cargan, la descarga empieza en cuanto llegan.
 */
function Actions(props: {
  summary: GameSummary;
  game: GameDetail | null;
  profileId: string;
  job: QueueJob | null;
}) {
  const { summary, game, profileId, job } = props;
  const { queue } = useServices();
  const [confirming, setConfirming] = useState(false);
  const [wanted, setWanted] = useState(false);
  useEffect(() => {
    if (wanted && game && game.integrity !== 'mismatch') queue.add(profileId, game);
  }, [wanted, game, profileId, queue]);

  if ((game ?? summary).integrity === 'mismatch') return null;
  return (
    <>
      {job && canCancel(job) ? (
        <Button autoFocus label="Cancelar descarga" onPress={() => setConfirming(true)} />
      ) : job && canRetry(job) ? (
        <Button primary autoFocus label="Reintentar" onPress={() => queue.retry(job.id)} />
      ) : job?.state === 'installing' ? null : (
        <Button
          primary
          autoFocus
          icon="download"
          label={
            wanted && !game ? 'Preparando' : job ? 'Instalar de nuevo' : 'Descargar e instalar'
          }
          onPress={() => (game ? queue.add(profileId, game) : setWanted(true))}
        />
      )}
      {confirming && job ? (
        <ConfirmDialog
          title={`¿Cancelar ${summary.title}?`}
          message="Se borrará lo que ya se ha descargado."
          confirmLabel="Cancelar descarga"
          keepLabel="Seguir descargando"
          onConfirm={() => queue.cancel(job.id)}
          onClose={() => setConfirming(false)}
        />
      ) : null}
    </>
  );
}

function JobProgress({ job }: { job: QueueJob }) {
  const fraction = jobFraction(job);
  return (
    <View style={{ width: COLUMN, gap: 12 }}>
      <Text
        numberOfLines={2}
        style={[type.label, job.state === 'failed' ? { color: color.danger } : null]}
      >
        {jobText(job)}
      </Text>
      {fraction === null ? null : <ProgressBar width={COLUMN} fraction={fraction} />}
    </View>
  );
}

function Shot(props: { url: string; onPress: () => void }) {
  const [focused, focusProps] = useFocused();
  return (
    <Pressable {...focusProps} onPress={props.onPress} style={SHOT}>
      <Artwork url={props.url} title="Captura no disponible" {...SHOT} />
      {focused ? <Ring corner={radius.cover} /> : null}
    </Pressable>
  );
}

function Screenshots({ urls, onOpen }: { urls: string[]; onOpen: (index: number) => void }) {
  return (
    <View scrollAnchor style={{ paddingTop: 30 }}>
      <Text style={[type.section, { marginLeft: screen.margin, marginBottom: 4 }]}>Capturas</Text>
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
}

/** Capturas a pantalla completa. Izquierda y derecha pasan de una a otra. */
function Viewer(props: { urls: string[]; first: number; onClose: () => void }) {
  const { urls, first, onClose } = props;
  const [index, setIndex] = useState(first);
  useController((action) => {
    if (action !== 'left' && action !== 'right') return;
    const next = index + (action === 'right' ? 1 : -1);
    setIndex(Math.min(urls.length - 1, Math.max(0, next)));
  });
  const url = urls[index];
  return (
    <Overlay solid onClose={onClose}>
      <View focusable autoFocus style={{ width: screen.width, height: screen.height }}>
        {url === undefined ? null : (
          <Image
            key={url}
            source={{ uri: url }}
            resizeMode="contain"
            style={{ width: screen.width, height: screen.height }}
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
        {`${index + 1} de ${urls.length}`}
      </Text>
      <Hints
        hints={[
          ['leftRight', 'Cambiar'],
          ['circle', 'Cerrar'],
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
        {value ?? 'Desconocido'}
      </Text>
    </View>
  );
}

/** Enfocable aunque no haga nada: así la pantalla baja hasta aquí. */
function About({ game }: { game: GameDetail }) {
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
        backgroundColor: color.surface,
      }}
    >
      <Text style={type.section}>Información</Text>
      {texts.length === 0 ? null : (
        <View style={{ maxWidth: 1240, gap: 12 }}>
          {texts.map((text, index) => (
            <Text key={index} style={[type.body, { color: color.muted }]}>
              {text}
            </Text>
          ))}
        </View>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 22, columnGap: 36 }}>
        <Fact label="Desarrollador" value={game.developer} />
        <Fact label="ID" value={game.titleId} />
        <Fact label="Versión" value={game.version} />
        <Fact label="Tamaño" value={formatBytes(game.sizeBytes)} />
        <Fact label="Añadido" value={formatDate(game.addedAt)} />
        <Fact label="Integridad" value={INTEGRITY[game.integrity]} />
      </View>
      {focused ? <Ring corner={radius.card} /> : null}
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
  const [viewing, setViewing] = useState<number | null>(null);
  const favorites = useFavorites();
  const favorite = favorites.ids.includes(summary.id);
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

  const game = load.status === 'ready' ? load.game : null;
  const urls = game?.screenshots.map((path) => client.url(path)) ?? [];
  const imageUrl = (path: string | null) => (path === null ? null : client.url(path));
  const credits = [game?.developer, summary.year, summary.genres.join(', ')].filter(Boolean);

  return (
    <Overlay
      solid
      onClose={onClose}
      onAction={(action) => {
        if (action === 'square') favorites.toggle(summary.id);
      }}
    >
      <ScrollView style={{ width: screen.width, height: screen.height - screen.footer }}>
        <View style={{ position: 'absolute', left: BACKDROP.left, top: 0 }}>
          <Backdrop
            url={imageUrl(summary.backdropPath)}
            width={BACKDROP.width}
            height={BACKDROP.height}
          />
        </View>
        <View
          scrollAnchor
          style={{
            minHeight: 610,
            paddingTop: 80,
            paddingLeft: screen.margin,
            flexDirection: 'row',
            gap: 60,
          }}
        >
          <Artwork url={imageUrl(summary.coverPath)} title={summary.title} {...COVER} />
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
                <Text style={type.label}>{`Versión ${summary.version}`}</Text>
              )}
            </View>
            {summary.description === '' ? null : (
              <Text numberOfLines={5} style={[type.body, { color: color.soft }]}>
                {excerpt(summary.description)}
              </Text>
            )}
            {game?.integrity === 'mismatch' ? (
              <Text style={[type.label, { color: color.danger }]}>
                El fichero no coincide con su hash de referencia y no se puede instalar. Revísalo en
                el panel del servidor.
              </Text>
            ) : null}
            {job ? <JobProgress job={job} /> : null}
            {load.status === 'error' ? (
              <Notice
                title="No se pudo cargar la ficha"
                message={load.error.message}
                action={{ label: 'Reintentar', onPress: retry }}
              />
            ) : (
              <View style={{ flexDirection: 'row', gap: 26, marginTop: 14 }}>
                <Actions summary={summary} game={game} profileId={profileId} job={job ?? null} />
                {/* Siempre presente: garantiza que haya foco cuando no se puede instalar. */}
                <Button
                  autoFocus
                  icon={favorite ? 'heartFull' : 'heart'}
                  label={favorite ? 'En favoritos' : 'Añadir a favoritos'}
                  onPress={() => favorites.toggle(summary.id)}
                />
              </View>
            )}
          </View>
        </View>
        {urls.length === 0 ? null : <Screenshots urls={urls} onOpen={setViewing} />}
        {game ? <About game={game} /> : null}
        <View style={{ height: 48 }} />
      </ScrollView>
      <Hints
        hints={[
          ['cross', 'Elegir'],
          ['square', 'Favorito'],
          ['circle', 'Volver'],
        ]}
      />
      {viewing === null ? null : (
        <Viewer urls={urls} first={viewing} onClose={() => setViewing(null)} />
      )}
    </Overlay>
  );
}
