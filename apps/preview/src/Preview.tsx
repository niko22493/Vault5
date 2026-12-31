import type { KeyboardOptions, KeyboardResult } from '@ps5-react/core';
import { listenToInput, simulation } from '@ps5-react/core/preview';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { App } from '../../ps5-store/src/App.tsx';
import type { MockInstaller } from '../../ps5-store/src/installer/mock.ts';
import type { Services } from '../../ps5-store/src/services.ts';
import type { MockConsole } from '../mock/console.ts';
import { Panel } from './Panel.tsx';

const WIDTH = 1920;
const HEIGHT = 1080;

interface OpenKeyboard {
  options: KeyboardOptions;
  close: (result: KeyboardResult) => void;
}

/** Sustituye al teclado en pantalla de la consola. */
function KeyboardOverlay({ options, close }: OpenKeyboard) {
  const [text, setText] = useState(options.text ?? '');
  const cancel = () => close({ status: 'cancelled', text: '' });
  return (
    <form
      className="keyboard"
      onSubmit={(event) => {
        event.preventDefault();
        close({ status: 'done', text });
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') cancel();
      }}
    >
      <label>
        {options.title}
        <input
          autoFocus
          value={text}
          placeholder={options.placeholder}
          maxLength={options.maxLength}
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      <div className="row">
        <button className="primary">Aceptar</button>
        <button type="button" onClick={cancel}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

export function Preview(props: {
  services: Services;
  installer: MockInstaller;
  mockConsole: MockConsole;
}) {
  const { services } = props;
  const stage = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);
  const [gamepad, setGamepad] = useState<string | null>(null);
  const [keyboard, setKeyboard] = useState<OpenKeyboard | null>(null);

  useEffect(() => listenToInput(setGamepad), []);
  useEffect(() => {
    simulation.keyboard = (options) =>
      new Promise((resolve) =>
        setKeyboard({
          options,
          close: (result) => {
            setKeyboard(null);
            resolve(result);
          },
        }),
      );
    return () => {
      simulation.keyboard = null;
    };
  }, []);

  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      setScale(Math.min(element.clientWidth / WIDTH, element.clientHeight / HEIGHT));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="preview">
      <main ref={stage} className="stage" aria-label="Pantalla de la consola">
        <div className="screen" style={{ width: WIDTH * scale, height: HEIGHT * scale }}>
          <div
            style={{
              width: WIDTH,
              height: HEIGHT,
              transform: `scale(${scale})`,
              transformOrigin: '0 0',
            }}
          >
            <App services={services} />
          </div>
          {keyboard ? <KeyboardOverlay {...keyboard} /> : null}
        </div>
      </main>
      <Panel {...props} gamepad={gamepad} />
    </div>
  );
}
