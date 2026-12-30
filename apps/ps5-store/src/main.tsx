/** Punto de entrada en la consola. `build.mjs` lo convierte en el index.jsx que espera ps5-react. */
import { AppRegistry } from '@ps5-react/core';
// Importar un TTF hace que ps5-react lo incluya con el nombre del fichero.
import bold from './assets/Barlow-Bold.ttf';
import medium from './assets/Barlow-Medium.ttf';
import { App } from './App.tsx';
import { NativePackageInstaller } from './installer/native.ts';
import { createServices } from './services.ts';

console.log(`Fuentes: ${medium}, ${bold}`);
// Para usar otro mecanismo de instalación, cambia aquí el adaptador.
const services = createServices(new NativePackageInstaller(), 'PS5');

AppRegistry.registerComponent('vault5', () => () => <App services={services} />);
