import { createRoot } from 'react-dom/client';
import { MOCK_PORT, MOCK_REPLY, MOCK_TOKEN, MOCK_UPDATE_VERSION } from '../mock/scenario.ts';
import { MockConsole } from '../mock/console.ts';
import { Preview } from './Preview.tsx';
import './preview.css';
import { FileSystem, Notifications } from '@ps5-react/core';
import { simulation } from '@ps5-react/core/preview';
import app from '../../ps5-store/app.json';
import { AppError } from '../../ps5-store/src/domain/errors.ts';
import { LAUNCH_RESULT } from '../../ps5-store/src/domain/launcher.ts';
import { UPDATE_RESULT } from '../../ps5-store/src/domain/updater.ts';
import { VERSION } from '../../ps5-store/src/version.ts';
import { createServices } from '../../ps5-store/src/services.ts';
import { MockInstaller } from '../../ps5-store/src/installer/mock.ts';

const SEEDED = 'vault5-preview:iniciada';

const installer = new MockInstaller();
const mockConsole = new MockConsole();
const INSTALLED = 'vault5-preview:version';
const services = createServices({
  installer,
  /** Recargar la página equivale a que la consola cierre la tienda y la abra ya actualizada. */
  storeInstaller: {
    async install() {
      if (installer.mode === 'unavailable') {
        throw new AppError('INSTALLER_UNAVAILABLE', 'No hay ningún cargador de payloads activo.');
      }
      setTimeout(() => {
        if (installer.mode === 'fail') FileSystem.writeFile(UPDATE_RESULT, 'refused 80b2116f');
        else localStorage.setItem(INSTALLED, MOCK_UPDATE_VERSION);
        window.location.reload();
      }, 2500);
    },
  },
  launcher: {
    async launch(titleId) {
      if (installer.mode === 'unavailable') {
        throw new AppError('INSTALLER_UNAVAILABLE', 'No hay ningún cargador de payloads activo.');
      }
      if (installer.mode === 'fail') {
        FileSystem.writeFile(LAUNCH_RESULT, `${titleId} 80940005`);
        window.location.reload();
      } else Notifications.show(titleId, 'La tienda se cierra y se abre el juego');
    },
    isAvailable: () => installer.mode !== 'unavailable',
  },
  mounter: mockConsole,
  installedSource: mockConsole,
  deviceName: 'Vista previa',
  version: localStorage.getItem(INSTALLED) ?? VERSION,
  titleId: app.titleId,
});

simulation.lanReplies = [MOCK_REPLY];

// La primera vez se conecta sola, para llegar al catálogo sin entrar.
if (localStorage.getItem(SEEDED) === null) {
  localStorage.setItem(SEEDED, '1');
  services.profiles.save('Servidor simulado', `http://localhost:${MOCK_PORT}`, MOCK_TOKEN);
}

const root = document.getElementById('root');
if (!root) throw new Error('Falta #root en index.html');
createRoot(root).render(
  <Preview services={services} installer={installer} mockConsole={mockConsole} />,
);
