/** Lo que el panel de pruebas puede alterar del servidor simulado. */
export interface Scenario {
  latencyMs: number;
  network: 'ok' | 'offline' | 'error500' | 'unauthorized';
  catalog: 'full' | 'empty';
  download: 'ok' | 'cut' | 'corrupt' | 'missing';
  bytesPerSecond: number;
  /** Si hay una versión nueva de la tienda. */
  update: 'available' | 'none' | 'error';
}

export const MOCK_UPDATE_VERSION = '9.0.0';

export const DEFAULT_SCENARIO: Scenario = {
  latencyMs: 150,
  network: 'ok',
  catalog: 'full',
  download: 'ok',
  bytesPerSecond: 12_000_000,
  update: 'available',
};

export const MOCK_PORT = 8790;
export const MOCK_PAIRING_CODE = 'MOCK2345';
export const MOCK_TOKEN = 'token-simulado';
