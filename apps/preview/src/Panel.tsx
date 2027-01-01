import { dispatchAction, simulation, type Action } from '@ps5-react/core/preview';
import { useEffect, useState, type ReactNode } from 'react';
import type { Services } from '../../ps5-store/src/services.ts';
import type { MockConsole, MockConsoleMode } from '../mock/console.ts';
import type { MockInstaller, MockInstallerMode } from '../../ps5-store/src/installer/mock.ts';
import {
  DEFAULT_SCENARIO,
  MOCK_PASSWORD,
  MOCK_PORT,
  MOCK_REPLY,
  MOCK_USER,
  type Scenario,
} from '../mock/scenario.ts';

const MOCK_URL = `http://localhost:${MOCK_PORT}/__mock`;
const SCENARIO_URL = `${MOCK_URL}/scenario`;

const ask = (path: string, body: object = {}) =>
  void fetch(`${MOCK_URL}/${path}`, { method: 'POST', body: JSON.stringify(body) });

const PAD: [action: Action, label: string, key: string][] = [
  ['l1', 'L1', 'Q'],
  ['up', 'Arriba', '↑'],
  ['r1', 'R1', 'E'],
  ['left', 'Izquierda', '←'],
  ['down', 'Abajo', '↓'],
  ['right', 'Derecha', '→'],
  ['square', 'Cuadrado', 'F'],
  ['triangle', 'Triángulo', 'T'],
  ['l2', 'L2', 'Z'],
  ['confirm', 'Equis', 'Intro'],
  ['back', 'Círculo', 'Retroceso'],
  ['options', 'Options', 'O'],
];

function Choice<T extends string | number>(props: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <label>
      {props.label}
      <select
        value={props.value}
        onChange={(event) => {
          const chosen = props.options.find(([value]) => String(value) === event.target.value);
          if (chosen) props.onChange(chosen[0]);
          // Devuelve las flechas a la tienda en vez de dejarlas en el desplegable.
          event.target.blur();
        }}
      >
        {props.options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <h2>{title}</h2>
    {children}
  </section>
);

export function Panel({
  installer,
  mockConsole,
  services,
  gamepad,
}: {
  installer: MockInstaller;
  mockConsole: MockConsole;
  services: Services;
  gamepad: string | null;
}) {
  const [scenario, setScenario] = useState<Scenario | null>(null);
  const [installerMode, setInstallerMode] = useState<MockInstallerMode>(installer.mode);
  const [freeBytes, setFreeBytes] = useState(simulation.freeBytes);
  const [found, setFound] = useState(simulation.lanReplies.length);
  const [usb, setUsb] = useState(simulation.usbFreeBytes !== null);
  const [consoleMode, setConsoleMode] = useState<MockConsoleMode>(mockConsole.mode);
  const [awake, setAwake] = useState(false);
  const [notices, setNotices] = useState<string[]>([]);
  useEffect(() => {
    simulation.onKeepAwake = setAwake;
    simulation.onNotification = (message, subMessage) =>
      setNotices((all) => [`${message}. ${subMessage}`, ...all].slice(0, 4));
    return () => {
      simulation.onKeepAwake = null;
      simulation.onNotification = null;
    };
  }, []);

  const send = async (changes: Partial<Scenario> | null) => {
    try {
      const response = await fetch(
        SCENARIO_URL,
        changes ? { method: 'PUT', body: JSON.stringify(changes) } : {},
      );
      setScenario((await response.json()) as Scenario);
    } catch {
      setScenario(null);
    }
  };
  useEffect(() => {
    // Recupera el escenario tras recargar la página.
    fetch(SCENARIO_URL)
      .then((response) => response.json() as Promise<Scenario>)
      .then(setScenario, () => setScenario(null));
  }, []);
  const change = (changes: Partial<Scenario>) => void send(changes);

  return (
    <aside className="panel" aria-label="Panel de pruebas">
      {scenario === null ? (
        <Group title="Servidor simulado">
          <p>
            No responde en el puerto {MOCK_PORT}. Arranca la preview con{' '}
            <code>npm run preview</code>.
          </p>
          <button onClick={() => void send(null)}>Reintentar</button>
        </Group>
      ) : (
        <Group title="Servidor simulado">
          <p>
            <code>localhost:{MOCK_PORT}</code>, usuario <code>{MOCK_USER}</code>, contraseña{' '}
            <code>{MOCK_PASSWORD}</code>
          </p>
          <button onClick={() => ask('login', { approve: true })}>Aprobar el código QR</button>
          <button onClick={() => ask('login', { approve: false })}>Rechazar el código QR</button>
          <button onClick={() => ask('install?game=mock-4')}>
            Instalar un juego desde el panel
          </button>
          <Choice
            label="Red"
            value={scenario.network}
            onChange={(network) => change({ network })}
            options={[
              ['ok', 'Funciona'],
              ['offline', 'Sin conexión'],
              ['error500', 'Error 500'],
              ['unauthorized', 'Consola revocada'],
            ]}
          />
          <Choice
            label="Latencia"
            value={scenario.latencyMs}
            onChange={(latencyMs) => change({ latencyMs })}
            options={[
              [0, 'Ninguna'],
              [150, '150 ms'],
              [1500, '1,5 s'],
              [6000, '6 s'],
            ]}
          />
          <Choice
            label="Tráilers"
            value={scenario.trailer}
            onChange={(trailer) => change({ trailer })}
            options={[
              ['ok', 'Se ven'],
              ['blocked', 'Solo por el servidor'],
              ['broken', 'No se ven'],
            ]}
          />
          <Choice
            label="Catálogo"
            value={scenario.catalog}
            onChange={(catalog) => change({ catalog })}
            options={[
              ['full', 'Con juegos'],
              ['empty', 'Vacío'],
            ]}
          />
          <Choice
            label="Descarga"
            value={scenario.download}
            onChange={(download) => change({ download })}
            options={[
              ['ok', 'Se completa'],
              ['cut', 'Se corta al 40 %'],
              ['corrupt', 'Hash incorrecto'],
              ['missing', 'Fichero desaparecido'],
            ]}
          />
          <Choice
            label="Velocidad"
            value={scenario.bytesPerSecond}
            onChange={(bytesPerSecond) => change({ bytesPerSecond })}
            options={[
              [1_000_000, '1 MB/s'],
              [12_000_000, '12 MB/s'],
              [100_000_000, '100 MB/s'],
            ]}
          />
          <Choice
            label="Versión nueva de la tienda"
            value={scenario.update}
            onChange={(update) => change({ update })}
            options={[
              ['available', 'Disponible'],
              ['none', 'Ninguna'],
              ['error', 'GitHub no responde'],
            ]}
          />
          <button onClick={() => change(DEFAULT_SCENARIO)}>Restablecer escenario</button>
        </Group>
      )}

      <Group title="Consola">
        <Choice
          label="Instalador"
          value={installerMode}
          onChange={(mode) => {
            installer.setMode(mode);
            setInstallerMode(mode);
          }}
          options={[
            ['ok', 'Instala bien'],
            ['copying', 'Jugable mientras copia'],
            ['playable', 'Jugable, sin saber el resto'],
            ['unavailable', 'Sin cargador de payloads'],
            ['fail', 'Falla a mitad'],
            ['classic', 'No admite el modo directo'],
            ['lost', 'Deja de informar en directo'],
          ]}
        />
        <Choice
          label="Juegos instalados"
          value={consoleMode}
          onChange={(mode) => {
            mockConsole.setMode(mode);
            setConsoleMode(mode);
            void services.installed.refresh();
          }}
          options={[
            ['games', 'Tres, uno sin actualizar'],
            ['empty', 'Ninguno'],
            ['none', 'Sin ShadowMount+'],
            ['busy', 'No se dejan desinstalar'],
          ]}
        />
        <Choice
          label="Disco USB"
          value={usb ? 1 : 0}
          onChange={(value) => {
            simulation.usbFreeBytes = value === 1 ? 1.4e12 : null;
            setUsb(value === 1);
          }}
          options={[
            [1, 'Conectado'],
            [0, 'Sin conectar'],
          ]}
        />
        <Choice
          label="Servidores en la red"
          value={found}
          onChange={(value) => {
            simulation.lanReplies = value === 0 ? [] : [MOCK_REPLY];
            setFound(value);
          }}
          options={[
            [1, 'Uno'],
            [0, 'Ninguno'],
          ]}
        />
        <Choice
          label="Espacio libre"
          value={freeBytes}
          onChange={(value) => {
            simulation.freeBytes = value;
            setFreeBytes(value);
          }}
          options={[
            [512e9, '512 GB'],
            [500e6, '500 MB'],
          ]}
        />
        <p>{awake ? 'La tienda evita el reposo.' : 'La consola puede entrar en reposo.'}</p>
        {notices.map((notice, index) => (
          <p key={notices.length - index}>Aviso del sistema: {notice}</p>
        ))}
      </Group>

      <Group title="Mando">
        <p>{gamepad ?? 'Usa el teclado, estos botones o conecta un DualSense y pulsa un botón.'}</p>
        <div className="pad">
          {PAD.map(([action, label, key]) => (
            <button
              key={action}
              title={`Tecla ${key}`}
              // Sin esto el botón se quedaría el foco y las flechas dejarían de llegar.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => dispatchAction(action)}
            >
              {label}
              <kbd>{key}</kbd>
            </button>
          ))}
        </div>
      </Group>

      <Group title="Datos guardados">
        <button
          onClick={() => {
            for (const key of Object.keys(localStorage)) {
              if (key.startsWith('ps5fs:')) localStorage.removeItem(key);
            }
            window.location.reload();
          }}
        >
          Empezar sin servidores
        </button>
        <button
          onClick={() => {
            localStorage.clear();
            window.location.reload();
          }}
        >
          Volver al inicio
        </button>
      </Group>
    </aside>
  );
}
