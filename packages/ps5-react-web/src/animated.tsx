/** La parte de `Animated` que usa la tienda. En la consola anima el motor nativo, sin JavaScript. */
import { useEffect, useState, type ReactElement } from 'react';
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

type EasingFunction = (progress: number) => number;
export const Easing: { linear: EasingFunction } = { linear: (progress) => progress };

export interface Animation {
  start(onEnd?: () => void): void;
  stop(): void;
}

function timing(
  value: AnimatedValue,
  options: { toValue: number; duration: number; easing?: EasingFunction },
): Animation {
  const { toValue, duration, easing = Easing.linear } = options;
  const from = value.value;
  let frame = 0;
  return {
    start(onEnd) {
      const startedAt = performance.now();
      const step = () => {
        const progress = Math.min(1, (performance.now() - startedAt) / duration);
        value.set(from + (toValue - from) * easing(progress));
        if (progress < 1) frame = requestAnimationFrame(step);
        else onEnd?.();
      };
      step();
    },
    stop: () => cancelAnimationFrame(frame),
  };
}

const loop = (animation: Animation): Animation => ({
  start: () => {
    const again = () => animation.start(() => requestAnimationFrame(again));
    again();
  },
  stop: () => animation.stop(),
});

type AnimatedStyle = Omit<Style, 'borderGradientAngle' | 'opacity'> & {
  borderGradientAngle?: number | AnimatedValue;
  opacity?: number | AnimatedValue;
};

function AnimatedView({
  style,
  ...props
}: Omit<ViewProps, 'style'> & { style?: AnimatedStyle }): ReactElement {
  const [, render] = useState(0);
  const { borderGradientAngle, opacity } = style ?? {};
  useEffect(() => {
    const stops = [borderGradientAngle, opacity]
      .filter((value) => value instanceof AnimatedValue)
      .map((value) => value.listen(() => render((count) => count + 1)));
    return () => stops.forEach((stop) => stop());
  }, [borderGradientAngle, opacity]);
  const entries = Object.entries(style ?? {}).map(([key, value]) => [
    key,
    value instanceof AnimatedValue ? value.value : value,
  ]);
  return <View {...props} style={flatten(Object.fromEntries(entries) as Style)} />;
}

export const Animated = { View: AnimatedView, timing, loop };
