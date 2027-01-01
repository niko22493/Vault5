/** Lo que el panel de pruebas puede alterar del servidor simulado. */
export interface Scenario {
  latencyMs: number;
  network: 'ok' | 'offline' | 'error500' | 'unauthorized';
  catalog: 'full' | 'empty';
  download: 'ok' | 'cut' | 'corrupt' | 'missing';
  bytesPerSecond: number;
  /** Si hay una versión nueva de la tienda. */
  update: 'available' | 'none' | 'error';
  /** `blocked`: la consola no llega a PlayStation Store, pero el servidor sí. */
  trailer: 'ok' | 'blocked' | 'broken';
}

export const MOCK_UPDATE_VERSION = '9.0.0';

export const DEFAULT_SCENARIO: Scenario = {
  latencyMs: 150,
  network: 'ok',
  catalog: 'full',
  download: 'ok',
  bytesPerSecond: 12_000_000,
  update: 'available',
  trailer: 'ok',
};

export const MOCK_PORT = 8790;
/** Lo que contesta el servidor simulado a la búsqueda en la red. */
export const MOCK_REPLY = {
  address: 'localhost',
  port: MOCK_PORT,
  text: JSON.stringify({
    vault5: 1,
    name: 'Servidor simulado',
    version: '0.0.0-mock',
    port: MOCK_PORT,
  }),
};
export const MOCK_USER = 'demo';
export const MOCK_PASSWORD = 'demo-demo';
export const MOCK_LOGIN_CODE = 'MOCK2345';
export const MOCK_TOKEN = 'token-simulado';
