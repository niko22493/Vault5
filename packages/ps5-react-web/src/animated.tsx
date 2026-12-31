/** La parte de `Animated` que usa la tienda. En la consola anima el motor nativo, sin JavaScript. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { View, type ViewProps } from './components.tsx';
import { flatten, type Style } from './style.ts';

export class AnimatedValue {
  private readonly listeners = new Set<(value: number) => void>();
  private current: number;

  constructor(initial: number) {
    this.current = initial;
  }
  get value(): number {
    return this.current;
  }
  set(value: number): void {
    this.current = value;
    for (const listener of this.listeners) listener(value);
  }
  listen(listener: (value: number) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export function useAnimatedValue(initial: number): AnimatedValue {
  return useState(() => new AnimatedValue(initial))[0];
}

/** Puntos de control de una curva de Bézier, como en CSS. */
interface Bezier {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}
type Curve = 'linear' | 'easeInOut' | 'cubicOut' | Bezier;

/** El motor tiene un juego fijo de curvas: no se pueden componer como en React Native. */
export const Easing = {
  linear: 'linear',
  easeInOut: 'easeInOut',
  cubicOut: 'cubicOut',
  bezier: (x1: number, y1: number, x2: number, y2: number): Bezier => ({ x1, y1, x2, y2 }),
} as const;

function ease(curve: Curve, progress: number): number {
  if (curve === 'linear') return progress;
  if (curve === 'cubicOut') return 1 - (1 - progress) ** 3;
  const { x1, y1, x2, y2 } = curve === 'easeInOut' ? { x1: 0.42, y1: 0, x2: 0.58, y2: 1 } : curve;
  const at = (a: number, b: number, t: number) =>
    3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3;
  let [low, high] = [0, 1];
  for (let step = 0; step < 20; step += 1) {
    const middle = (low + high) / 2;
    if (at(x1, x2, middle) < progress) low = middle;
    else high = middle;
  }
  return at(y1, y2, low);
}

export interface Animation {
  start(onEnd?: (result: { finished: boolean }) => void): void;
  stop(): void;
}

function timing(
  value: AnimatedValue,
  options: { toValue: number; duration: number; delay?: number; easing?: Curve },
): Animation {
  const { toValue, duration, delay = 0, easing = Easing.easeInOut } = options;
  let frame = 0;
  let end: ((result: { finished: boolean }) => void) | undefined;
  return {
    start(onEnd) {
      end = onEnd;
      const from = value.value;
      const startedAt = performance.now() + delay;
      const step = () => {
        const progress = Math.min(1, Math.max(0, (performance.now() - startedAt) / duration));
        value.set(from + (toValue - from) * ease(easing, progress));
        if (progress < 1) {
          frame = requestAnimationFrame(step);
          return;
        }
        end = undefined;
        onEnd?.({ finished: true });
      };
      step();
    },
    stop() {
      cancelAnimationFrame(frame);
      const interrupted = end;
      end = undefined;
      interrupted?.({ finished: false });
    },
  };
}

/** Como en la consola, cada vuelta empieza en el valor que había al arrancar. */
const loop = (value: AnimatedValue, options: Parameters<typeof timing>[1]): Animation => {
  const from = value.value;
  const animation = timing(value, options);
  let running = false;
  const again = () => {
    value.set(from);
    animation.start(({ finished }) => {
      if (finished && running) requestAnimationFrame(again);
    });
  };
  return {
    start() {
      running = true;
      again();
    },
    stop() {
      running = false;
      animation.stop();
    },
  };
};

/** `Animated.loop` recibe una animación ya creada: se guarda con qué se creó para repetirla. */
const sources = new WeakMap<Animation, Parameters<typeof timing>>();

type Animatable = number | AnimatedValue;
type AnimatedStyle = Omit<Style, 'borderGradientAngle' | 'opacity' | 'transform'> & {
  borderGradientAngle?: Animatable;
  opacity?: Animatable;
  transform?: ({ translateX: Animatable } | { translateY: Animatable })[];
};

const settle = (value: unknown): unknown => (value instanceof AnimatedValue ? value.value : value);

function AnimatedView({
  style,
  ...props
}: Omit<ViewProps, 'style'> & { style?: AnimatedStyle }): ReactElement {
  const [, render] = useState(0);
  const { transform, ...rest } = style ?? {};
  const moves = (transform ?? []).flatMap(
    (entry) => Object.entries(entry) as [string, Animatable][],
  );
  const values = [...Object.values(rest), ...moves.map(([, value]) => value)].filter(
    (value) => value instanceof AnimatedValue,
  );
  const latest = useRef(values);
  useLayoutEffect(() => {
    latest.current = values;
  });
  const count = values.length;
  useEffect(() => {
    const stops = latest.current.map((value) => value.listen(() => render((times) => times + 1)));
    return () => stops.forEach((stop) => stop());
  }, [count]);
  const still = Object.fromEntries(
    Object.entries(rest).map(([key, value]) => [key, settle(value)]),
  );
  if (transform) still.transform = moves.map(([axis, value]) => ({ [axis]: settle(value) }));
  return <View {...props} style={flatten(still as Style)} />;
}

export const Animated = {
  View: AnimatedView,
  timing(...source: Parameters<typeof timing>): Animation {
    const animation = timing(...source);
    sources.set(animation, source);
    return animation;
  },
  loop(animation: Animation): Animation {
    const source = sources.get(animation);
    if (!source) throw new Error('Animated.loop solo admite Animated.timing en la preview');
    return loop(...source);
  },
};
