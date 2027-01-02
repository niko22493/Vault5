/** Animaciones comunes. Las ejecuta el motor; React solo las arranca. */
import { Animated, Easing, Image, View, useAnimatedValue } from '@ps5-react/core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BLACK } from '../assets.ts';
import { LEAVE_MS } from '../domain/notices.ts';
import { useRemoteMedia } from './remote-media.ts';
import { color, glass } from './theme.ts';

/** Sale rápido y frena al final. */
const SETTLE = Easing.bezier(0.22, 1, 0.36, 1);
/** Al revés: para lo que se va. */
const DEPART = Easing.bezier(0.64, 0, 0.78, 0);

/**
 * Lo que aparece llega deslizándose. Mover es barato en la consola a cualquier tamaño; `fade` no lo
 * es, así que se reserva para elementos pequeños.
 */
export function SlideIn(props: {
  axis: 'x' | 'y';
  /** Distancia en píxeles; negativa si entra por la izquierda o desde arriba. */
  from: number;
  duration?: number;
  fade?: boolean;
  style?: { position?: 'absolute'; left?: number; top?: number; width?: number; height?: number };
  children: ReactNode;
}) {
  const { axis, duration = 420, fade = false } = props;
  const [from] = useState(props.from);
  const offset = useAnimatedValue(from);
  const opacity = useAnimatedValue(fade ? 0 : 1);
  useEffect(() => {
    if (from === 0 && !fade) return;
    const moves = [Animated.timing(offset, { toValue: 0, duration, easing: SETTLE })];
    if (fade) moves.push(Animated.timing(opacity, { toValue: 1, duration, easing: SETTLE }));
    for (const move of moves) move.start();
    return () => moves.forEach((move) => move.stop());
  }, [offset, opacity, from, fade, duration]);
  return (
    <Animated.View
      style={{
        ...props.style,
        ...(fade ? { opacity } : {}),
        transform: [axis === 'x' ? { translateX: offset } : { translateY: offset }],
      }}
    >
      {props.children}
    </Animated.View>
  );
}

/** Entra desde el borde de la pantalla, a `distance`, y se va por el mismo sitio. */
export function EdgeSlide(props: {
  distance: number;
  leaving: boolean;
  style: { position: 'absolute'; left: number; top: number; width: number };
  children: ReactNode;
}) {
  const { distance, leaving } = props;
  const offset = useAnimatedValue(distance);
  useEffect(() => {
    const move = Animated.timing(offset, {
      toValue: leaving ? distance : 0,
      duration: leaving ? LEAVE_MS : 420,
      easing: leaving ? DEPART : SETTLE,
    });
    move.start();
    return () => move.stop();
  }, [offset, distance, leaving]);
  return (
    <Animated.View style={{ ...props.style, transform: [{ translateX: offset }] }}>
      {props.children}
    </Animated.View>
  );
}

/** Marca de la sección en uso, que se desliza de una pestaña a otra. */
export function GlidingPill(props: {
  /** null si ninguna de las pestañas de este grupo es la actual. */
  index: number | null;
  width: number;
  height: number;
  gap: number;
}) {
  const { index, width, height, gap } = props;
  const [last, setLast] = useState(index ?? 0);
  if (index !== null && index !== last) setLast(index);
  const left = last * (width + gap);
  const offset = useAnimatedValue(left);
  const opacity = useAnimatedValue(index === null ? 0 : 1);
  useEffect(() => {
    const glide = Animated.timing(offset, { toValue: left, duration: 320, easing: SETTLE });
    glide.start();
    return () => glide.stop();
  }, [offset, left]);
  const shown = index !== null;
  useEffect(() => {
    const fade = Animated.timing(opacity, {
      toValue: shown ? 1 : 0,
      duration: shown ? 200 : 120,
      easing: Easing.linear,
    });
    fade.start();
    return () => fade.stop();
  }, [opacity, shown]);
  return (
    <Animated.View
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width,
        height,
        borderRadius: height / 2,
        ...glass.control,
        opacity,
        transform: [{ translateX: offset }],
      }}
    />
  );
}

/** Barra que se llena en `duration` y avisa al terminar. */
export function Countdown(props: { width: number; duration: number; onEnd: () => void }) {
  const { width, duration, onEnd } = props;
  const offset = useAnimatedValue(-width);
  const latest = useRef(onEnd);
  useEffect(() => {
    latest.current = onEnd;
  });
  useEffect(() => {
    const fill = Animated.timing(offset, { toValue: 0, duration, easing: Easing.linear });
    fill.start(({ finished }) => {
      if (finished) latest.current();
    });
    return () => fill.stop();
  }, [offset, duration]);
  return (
    <View
      style={{ width, height: 4, borderRadius: 2, roundedClip: true, backgroundColor: color.line }}
    >
      <Animated.View
        style={{
          width,
          height: 4,
          borderRadius: 2,
          backgroundColor: color.text,
          transform: [{ translateX: offset }],
        }}
      />
    </View>
  );
}

const BAR = 8;
const SHADE_WIDTH = 220;

/** Recorre `distance` una y otra vez. */
function useSweep(from: number, distance: number, duration: number) {
  const offset = useAnimatedValue(from);
  useEffect(() => {
    const sweep = Animated.loop(
      Animated.timing(offset, { toValue: from + distance, duration, easing: Easing.easeInOut }),
    );
    sweep.start();
    return () => sweep.stop();
  }, [offset, from, distance, duration]);
  return offset;
}

/** Una sombra suave que cruza la barra: indica que sigue trabajando aunque el avance no se note. */
function Shade({ width }: { width: number }) {
  const offset = useSweep(-SHADE_WIDTH, width + SHADE_WIDTH, 1900);
  return (
    <Animated.View
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: SHADE_WIDTH,
        height: BAR,
        transform: [{ translateX: offset }],
        backgroundGradient: {
          type: 'linear',
          angle: 90,
          stops: [
            { color: '#00000000', offset: 0 },
            { color: '#00000080', offset: 0.5 },
            { color: '#00000000', offset: 1 },
          ],
        },
      }}
    />
  );
}

function Wandering({ width }: { width: number }) {
  const piece = Math.round(width * 0.3);
  const offset = useSweep(-piece, width + piece, 1500);
  return (
    <Animated.View
      style={{
        width: piece,
        height: BAR,
        borderRadius: BAR / 2,
        backgroundColor: color.text,
        transform: [{ translateX: offset }],
      }}
    />
  );
}

/** Con `fraction` null no se sabe cuánto falta, y un tramo la recorre sin parar. */
export function ProgressBar(props: { width: number; fraction: number | null; busy?: boolean }) {
  const { width, fraction, busy = false } = props;
  const offset = useAnimatedValue(-width);
  const target = -Math.round(width * (1 - Math.min(1, Math.max(0, fraction ?? 0))));
  useEffect(() => {
    const fill = Animated.timing(offset, {
      toValue: target,
      duration: 700,
      easing: Easing.cubicOut,
    });
    fill.start();
    return () => fill.stop();
  }, [offset, target]);
  return (
    <View
      style={{
        width,
        height: BAR,
        borderRadius: BAR / 2,
        roundedClip: true,
        backgroundColor: color.line,
      }}
    >
      {fraction === null ? (
        <Wandering width={width} />
      ) : (
        <Animated.View
          style={{
            width,
            height: BAR,
            borderRadius: BAR / 2,
            backgroundColor: color.text,
            transform: [{ translateX: offset }],
          }}
        />
      )}
      {busy && fraction !== null ? <Shade width={width} /> : null}
    </View>
  );
}

const FADE_MS = 650;
/** Lo que sobresale una imagen que se mueve, respecto a su hueco. */
const DRIFT = 0.1;
/** Lo que tarda en ir de un lado al otro. */
const DRIFT_MS = 14000;

const STILL = { x: 0, y: 0 };

function fadeIn(opacity: ReturnType<typeof useAnimatedValue>, onEnd: () => void) {
  const fade = Animated.timing(opacity, {
    toValue: 1,
    duration: FADE_MS,
    easing: Easing.linear,
  });
  fade.start(({ finished }) => {
    if (finished) onEnd();
  });
  return fade;
}

/** Va y vuelve despacio entre 0 y `-distance`. */
function useDrift(distance: number) {
  const offset = useAnimatedValue(0);
  useEffect(() => {
    if (distance === 0) return;
    let leg: ReturnType<typeof Animated.timing>;
    const go = (toValue: number) => {
      leg = Animated.timing(offset, { toValue, duration: DRIFT_MS, easing: Easing.easeInOut });
      leg.start(({ finished }) => {
        if (finished) go(toValue === 0 ? -distance : 0);
      });
    };
    go(-distance);
    return () => leg.stop();
  }, [offset, distance]);
  return offset;
}

interface LayerProps {
  width: number;
  height: number;
  /** Ya se ha cargado y empieza a verse. */
  onLoad: () => void;
  /** Tapa del todo lo que hay debajo. */
  onShown: () => void;
}

function Picture(props: LayerProps & { url: string; drift: boolean }) {
  const { width, height, drift } = props;
  const { uri, onLoad, onError } = useRemoteMedia(props.url);
  const extra = drift ? { x: Math.round(width * DRIFT), y: Math.round(height * DRIFT) } : STILL;
  const translateX = useDrift(extra.x);
  const translateY = useDrift(extra.y);
  const size = { width: width + extra.x, height: height + extra.y };
  const opacity = useAnimatedValue(0);
  const show = () => {
    props.onLoad();
    fadeIn(opacity, props.onShown);
  };
  return (
    <Animated.View style={{ position: 'absolute', left: 0, top: 0, width, height, opacity }}>
      <Animated.View style={{ ...size, transform: [{ translateX }, { translateY }] }}>
        <Image
          layer
          source={uri === null ? BLACK : { uri }}
          style={size}
          onLoad={() => {
            onLoad();
            show();
          }}
          onError={() => {
            // Sin imagen se queda en negro, pero la anterior se quita igual.
            if (onError()) show();
          }}
        />
      </Animated.View>
    </Animated.View>
  );
}

/** Cuando no hay imagen. Con `still` se ve desde el principio. */
function Darkness(props: LayerProps & { still: boolean }) {
  const { width, height, still } = props;
  const opacity = useAnimatedValue(still ? 1 : 0);
  const latest = useRef(props.onShown);
  useEffect(() => {
    latest.current = props.onShown;
  });
  useEffect(() => {
    if (still) return;
    const fade = fadeIn(opacity, () => latest.current());
    return () => fade.stop();
  }, [opacity, still]);
  return (
    <Animated.View style={{ position: 'absolute', left: 0, top: 0, width, height, opacity }}>
      <Image layer source={BLACK} style={{ width, height }} />
    </Animated.View>
  );
}

interface Shown {
  id: number;
  url: string | null;
  loaded: boolean;
}

/** La firma de una dirección cambia cada cierto tiempo, pero la imagen es la misma. */
const address = (url: string | null) => url?.split('?')[0];

/**
 * Al cambiar de imagen, la nueva aparece sobre la anterior cuando ya se ha cargado; sin imagen, se
 * funde en negro. Con `drift` se mueven despacio. En la consola todo lo hace la GPU, sin repintar nada:
 * funde una imagen si tiene otra debajo, y por eso se empieza con una negra, y las mueve gracias a
 * scripts/ps5-react/capas-en-movimiento.patch.
 */
export function Crossfade(props: {
  url: string | null;
  width: number;
  height: number;
  drift?: boolean;
  /** Lo que va encima, solo mientras hay alguna imagen. */
  children?: ReactNode;
}) {
  const { url, width, height, drift = false } = props;
  const [layers, setLayers] = useState<Shown[]>([{ id: 0, url: null, loaded: true }]);
  const last = layers[layers.length - 1];
  if (last && address(last.url) !== address(url)) {
    // Las que no han llegado a cargarse ya no hacen falta.
    const seen = layers.filter(({ loaded }) => loaded);
    const back = address(seen[seen.length - 1]?.url ?? null) === address(url);
    setLayers(back ? seen : [...seen, { id: last.id + 1, url, loaded: url === null }]);
  }
  return (
    <>
      <View style={{ width, height, overflow: 'hidden' }}>
        {layers.map((layer) => {
          const { id } = layer;
          const common = {
            width,
            height,
            onLoad: () =>
              setLayers((current) =>
                current.map((item) => (item.id === id ? { ...item, loaded: true } : item)),
              ),
            onShown: () => setLayers((current) => current.filter((item) => item.id >= id)),
          };
          return layer.url === null ? (
            <Darkness key={id} still={id === 0} {...common} />
          ) : (
            <Picture key={id} url={layer.url} drift={drift} {...common} />
          );
        })}
      </View>
      {layers.some((layer) => layer.url !== null) ? props.children : null}
    </>
  );
}
