import { Animated, Easing, View, useAnimatedValue } from '@ps5-react/core';
import { useEffect, useRef } from 'react';
import { Mark } from './icons.tsx';
import { color, screen } from './theme.ts';

const MARK = 260;
const FADE_IN_MS = 900;
const HOLD_MS = 600;
const FADE_OUT_MS = 350;

/** Lo primero que se ve al abrir: la marca aparece en el centro, se queda un momento y se va. */
export function Splash({ onEnd }: { onEnd: () => void }) {
  const opacity = useAnimatedValue(0);
  const latest = useRef(onEnd);
  useEffect(() => {
    latest.current = onEnd;
  });
  useEffect(() => {
    let current = Animated.timing(opacity, {
      toValue: 1,
      duration: FADE_IN_MS,
      easing: Easing.easeInOut,
    });
    current.start(({ finished }) => {
      if (!finished) return;
      current = Animated.timing(opacity, {
        toValue: 0,
        delay: HOLD_MS,
        duration: FADE_OUT_MS,
        easing: Easing.easeInOut,
      });
      current.start((end) => {
        if (end.finished) latest.current();
      });
    });
    return () => current.stop();
  }, [opacity]);
  return (
    <View style={{ width: screen.width, height: screen.height, backgroundColor: color.canvas }}>
      <Animated.View
        style={{
          position: 'absolute',
          left: (screen.width - MARK) / 2,
          top: (screen.height - MARK) / 2,
          width: MARK,
          height: MARK,
          opacity,
        }}
      >
        <Mark size={MARK} />
      </Animated.View>
    </View>
  );
}
