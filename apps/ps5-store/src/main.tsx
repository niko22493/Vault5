/** Punto de entrada en la consola. `build.mjs` lo convierte en el index.jsx que espera ps5-react. */
import { AppRegistry } from '@ps5-react/core';
// Importar un TTF hace que ps5-react lo incluya con el nombre del fichero.
import inter from './assets/Inter-Regular.ttf';
import { App } from './App.tsx';
import { NativePackageInstaller } from './installer/native.ts';
import { createServices } from './services.ts';
import { VERSION } from './version.ts';

console.log(`Vault5 ${VERSION}, fuente ${inter}`);
// Para usar otro mecanismo de instalación, cambia aquí el adaptador.
const services = createServices(new NativePackageInstaller(), 'PS5');

AppRegistry.registerComponent('vault5', () => () => <App services={services} />);
