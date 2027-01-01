/** Punto de entrada en la consola. `build.mjs` lo convierte en el index.jsx que espera ps5-react. */
import { AppRegistry, FileSystem, Http } from '@ps5-react/core';
import app from '../app.json';
// Importar un TTF hace que ps5-react lo incluya con el nombre del fichero.
import inter from './assets/Inter-Regular.ttf';
import { App } from './App.tsx';
import { ConsoleGames } from './installer/console-games.ts';
import { PayloadTitleLauncher } from './installer/launcher.ts';
import { NativePackageInstaller } from './installer/native.ts';
import { PayloadStoreInstaller } from './installer/self.ts';
import { createServices } from './services.ts';
import { VERSION } from './version.ts';

console.log(`Vault5 ${VERSION}, fuente ${inter}`);
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const consoleGames = new ConsoleGames({
  request: (url, options) => Http.request(url, options),
  files: FileSystem,
  delay,
  ownId: app.titleId,
});
// Para usar otro mecanismo de instalación, cambia aquí el adaptador.
const services = createServices({
  installer: new NativePackageInstaller(),
  storeInstaller: new PayloadStoreInstaller(app.titleId),
  mounter: consoleGames,
  installedSource: consoleGames,
  launcher: new PayloadTitleLauncher(app.titleId),
  deviceName: 'PS5',
  version: VERSION,
  titleId: app.titleId,
});

AppRegistry.registerComponent('vault5', () => () => <App services={services} />);
