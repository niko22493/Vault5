import { Text, Video, View, useController, type VideoHandle } from '@ps5-react/core';
import { useEffect, useRef, useState } from 'react';
import { formatClock } from '../domain/format.ts';
import { t } from '../i18n/index.ts';
import { useQuiet } from './feedback.ts';
import { Icon } from './icons.tsx';
import { ProgressBar } from './motion.tsx';
import { useRemoteMedia } from './remote-media.ts';
import { color, contentWidth, screen, type } from './theme.ts';
import { Notice, Overlay } from './dialogs.tsx';
import { Hints } from './pad.tsx';

const STEP_SECONDS = 10;
/** Al mantener pulsado se salta una sola vez, cuando se suelta. */
const SEEK_DELAY_MS = 300;
/** Lo que tardan en irse los controles si no se toca nada. */
const HIDE_MS = 3500;
const PANEL = 260;

/** El tráiler a pantalla completa y con sonido. Se cierra solo al terminar. */
export function TrailerPlayer(props: { url: string; title: string; onClose: () => void }) {
  const { title, onClose } = props;
  const { uri, onLoad, onError } = useRemoteMedia(props.url);
  const video = useRef<VideoHandle>(null);
  const [paused, setPaused] = useState(false);
  const [waiting, setWaiting] = useState(true);
  const [duration, setDuration] = useState(0);
  const [position, setPosition] = useState(0);
  const [start, setStart] = useState(0);
  /** A dónde se quiere saltar, hasta que se llega. */
  const [target, setTarget] = useState<number | null>(null);
  /** Cambia con cada botón, para volver a contar el tiempo de los controles. */
  const [touched, setTouched] = useState(0);
  const [idle, setIdle] = useState(false);
  useQuiet();

  const busy = paused || waiting || target !== null;
  useEffect(() => {
    if (busy) return;
    const timer = setTimeout(() => setIdle(true), HIDE_MS);
    return () => clearTimeout(timer);
  }, [busy, touched]);
  useEffect(() => {
    if (target === null) return;
    const timer = setTimeout(() => video.current?.seek(target), SEEK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [target]);

  useController((action) => {
    setIdle(false);
    setTouched((value) => value + 1);
    if ((action !== 'left' && action !== 'right') || duration === 0) return;
    const next = (target ?? position) + (action === 'right' ? STEP_SECONDS : -STEP_SECONDS);
    setTarget(Math.min(Math.max(0, duration - 1), Math.max(0, next)));
  });

  if (uri === null) {
    return (
      <Overlay solid onClose={onClose}>
        <Notice
          style={{ marginLeft: screen.margin, marginTop: 360 }}
          title={t`No se ha podido ver el tráiler`}
          message={t`Ni la consola ni el servidor han podido traerlo de PlayStation Store. Comprueba la conexión a internet.`}
          action={{ label: t`Volver`, onPress: onClose }}
        />
      </Overlay>
    );
  }

  const shown = target ?? position;
  const controls = busy || !idle;
  return (
    <Overlay solid onClose={onClose}>
      <View
        focusable
        autoFocus
        onPress={() => setPaused((value) => !value)}
        style={{ width: screen.width, height: screen.height }}
      >
        <Video
          // Por otro camino se empieza de nuevo, donde se hubiera quedado.
          key={uri}
          ref={video}
          source={{ uri }}
          startTime={start}
          paused={paused}
          progressUpdateInterval={500}
          style={{ width: screen.width, height: screen.height }}
          onLoad={(event) => {
            setDuration(event.duration);
            setWaiting(false);
            onLoad();
          }}
          onProgress={(event) => setPosition(event.currentTime)}
          onBuffer={(event) => setWaiting(event.isBuffering)}
          onSeek={(event) => {
            setPosition(event.currentTime);
            setTarget(null);
          }}
          onEnd={onClose}
          onError={() => {
            setWaiting(true);
            setTarget(null);
            setStart(position);
            onError();
          }}
        />
      </View>
      {controls ? (
        <>
          <View
            style={{
              position: 'absolute',
              left: 0,
              top: screen.height - PANEL,
              width: screen.width,
              height: PANEL,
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
          <View
            style={{
              position: 'absolute',
              left: screen.margin,
              top: screen.height - 166,
              width: contentWidth,
              gap: 20,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                {paused ? <Icon name="pause" /> : null}
                <Text numberOfLines={1} style={[type.section, { width: 1200 }]}>
                  {title}
                </Text>
              </View>
              <Text style={[type.label, { color: color.soft }]}>
                {waiting && duration === 0
                  ? t`Cargando el tráiler`
                  : `${formatClock(shown)} / ${formatClock(duration)}`}
              </Text>
            </View>
            <ProgressBar
              width={contentWidth}
              fraction={duration === 0 ? null : shown / duration}
              busy={waiting}
            />
          </View>
          <Hints
            hints={[
              ['cross', paused ? t`Continuar` : t`Pausar`],
              ['leftRight', t`Saltar ${STEP_SECONDS} segundos`],
              ['circle', t`Cerrar`],
            ]}
          />
        </>
      ) : null}
    </Overlay>
  );
}
