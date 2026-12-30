import { dispatchAction, type Action } from './focus.ts';

/** Las mismas teclas que la preview nativa de ps5-react. */
export const KEYS: Record<string, Action> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Enter: 'confirm',
  Space: 'confirm',
  Backspace: 'back',
  KeyQ: 'l1',
  KeyE: 'r1',
  KeyZ: 'l2',
  KeyC: 'r2',
  KeyT: 'triangle',
  KeyF: 'square',
  KeyO: 'options',
};

/** Índices del «standard gamepad» de la W3C, que es como se presenta el DualSense. */
const BUTTONS: Partial<Record<number, Action>> = {
  0: 'confirm',
  1: 'back',
  2: 'square',
  3: 'triangle',
  4: 'l1',
  5: 'r1',
  6: 'l2',
  7: 'r2',
  9: 'options',
  12: 'up',
  13: 'down',
  14: 'left',
  15: 'right',
};

const REPEATING: Action[] = ['up', 'down', 'left', 'right'];
const DEADZONE = 0.5;
const REPEAT_DELAY_MS = 380;
const REPEAT_INTERVAL_MS = 90;

export function pressedActions(pad: {
  buttons: readonly { pressed: boolean }[];
  axes: readonly number[];
}): Set<Action> {
  const actions = new Set<Action>();
  pad.buttons.forEach((button, index) => {
    const action = BUTTONS[index];
    if (button.pressed && action) actions.add(action);
  });
  const [x = 0, y = 0] = pad.axes;
  if (Math.max(Math.abs(x), Math.abs(y)) > DEADZONE) {
    // Solo el eje dominante: en diagonal el foco saltaría dos veces.
    if (Math.abs(x) > Math.abs(y)) actions.add(x > 0 ? 'right' : 'left');
    else actions.add(y > 0 ? 'down' : 'up');
  }
  return actions;
}

function isTyping(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('input, select, textarea, button') !== null;
}

/** Conecta teclado y mandos. `onGamepad` informa del mando conectado, o null. */
export function listenToInput(onGamepad: (id: string | null) => void): () => void {
  const onKey = (event: KeyboardEvent) => {
    const action = KEYS[event.code];
    if (!action || isTyping(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    if (event.repeat && !REPEATING.includes(action)) return;
    dispatchAction(action);
  };
  window.addEventListener('keydown', onKey);

  const heldSince = new Map<Action, number>();
  let connected: string | null = null;
  let frame = 0;
  const poll = (now: number) => {
    frame = requestAnimationFrame(poll);
    const pad = navigator.getGamepads().find((candidate) => candidate?.connected) ?? null;
    if ((pad?.id ?? null) !== connected) {
      connected = pad?.id ?? null;
      onGamepad(connected);
    }
    const pressed = pad ? pressedActions(pad) : new Set<Action>();
    for (const action of heldSince.keys()) if (!pressed.has(action)) heldSince.delete(action);
    for (const action of pressed) {
      const next = heldSince.get(action);
      if (next === undefined) {
        heldSince.set(action, now + REPEAT_DELAY_MS);
        dispatchAction(action);
      } else if (REPEATING.includes(action) && now >= next) {
        heldSince.set(action, now + REPEAT_INTERVAL_MS);
        dispatchAction(action);
      }
    }
  };
  frame = requestAnimationFrame(poll);

  return () => {
    window.removeEventListener('keydown', onKey);
    cancelAnimationFrame(frame);
  };
}
