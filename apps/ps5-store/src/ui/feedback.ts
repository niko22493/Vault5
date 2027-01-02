/** Sonidos y vibración al moverse por la tienda. */
import { Controller, Sound, useNavigationEvents, type NavigationEvent } from '@ps5-react/core';
import { useEffect, useRef } from 'react';
import { SOUNDS } from '../assets.ts';
import { isTrouble, type StoreNotice } from '../domain/notices.ts';
import { useServices } from '../services.ts';

type Cue = Exclude<keyof typeof SOUNDS, 'notice' | 'trouble'>;

/** Fuerza de 0 a 1 y milisegundos. Moverse se repite mucho: apenas se nota. */
const VIBRATION: Record<Cue, [strength: number, ms: number]> = {
  move: [0.2, 25],
  page: [0.3, 30],
  press: [0.4, 35],
  back: [0.3, 30],
  blocked: [0.5, 60],
};

/** El cambio de sección suena hacia el lado del botón. */
const PAN: Record<string, number> = { l1: -0.4, r1: 0.4 };

export function cueFor(event: NavigationEvent): Cue | null {
  switch (event.type) {
    case 'move':
    case 'blocked':
      return event.type;
    case 'press':
    case 'back':
      return event.handled ? event.type : null;
    case 'action':
      return event.handled ? (event.action in PAN ? 'page' : 'press') : null;
  }
}

let quiet = 0;

/** Sin sonidos ni vibración mientras esté montado: encima de un vídeo sobran. */
export function useQuiet(): void {
  useEffect(() => {
    quiet += 1;
    return () => {
      quiet -= 1;
    };
  }, []);
}

/** Una sola vez, cerca de la raíz. */
export function useFeedback(): void {
  const { settings } = useServices();
  const last = useRef<Cue | null>(null);
  useNavigationEvents((event) => {
    const cue = cueFor(event);
    // Al mantener pulsado en un extremo, el tope se nota una vez.
    const repeated = cue === 'blocked' && last.current === 'blocked';
    last.current = cue;
    if (cue === null || repeated || quiet > 0) return;
    const { sounds, vibration } = settings.state;
    const pan = event.type === 'action' ? (PAN[event.action] ?? 0) : 0;
    try {
      if (sounds) Sound.play(SOUNDS[cue], { pan });
      if (vibration) Controller.vibrate(...VIBRATION[cue]);
    } catch {
      // Sin salida de audio o con un mando que no vibra, la tienda funciona igual.
    }
  });
}

/** Suena al aparecer cada aviso. El mando no vibra: no responde a nada que se haya pulsado. */
export function useNoticeSound(notice: StoreNotice | null): void {
  const { settings } = useServices();
  useEffect(() => {
    if (notice === null || quiet > 0 || !settings.state.sounds) return;
    try {
      Sound.play(isTrouble(notice) ? SOUNDS.trouble : SOUNDS.notice);
    } catch {
      // Sin salida de audio se ve igual.
    }
  }, [notice, settings]);
}
