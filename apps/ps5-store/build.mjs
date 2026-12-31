/**
 * Prepara la carpeta que consume ps5-react (`--app-dir dist-ps5`): un index.jsx con todo el
 * código de Vault5, las fuentes, app.json y assets.config.js. No necesita la consola ni el SDK.
 */
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const OUT = 'dist-ps5';

/**
 * 1.2.3 pasa a 02.002.003, el formato que exige la consola. Suma uno a la mayor porque las
 * aplicaciones instaladas empiezan en 01.000.000 y Vault5 sigue en la 0.
 */
function consoleVersion(version) {
  const match = /^(\d{1,2})\.(\d{1,3})\.(\d{1,3})(?:-.*)?$/.exec(version);
  if (!match) throw new Error(`La versión ${version} no cabe en el formato 00.000.000`);
  const major = String(Number(match[1]) + 1);
  return [major.padStart(2, '0'), match[2].padStart(3, '0'), match[3].padStart(3, '0')].join('.');
}

process.chdir(import.meta.dirname);
const { version } = JSON.parse(await readFile('../../package.json', 'utf8'));
const app = JSON.parse(await readFile('app.json', 'utf8'));

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT);
await build({
  entryPoints: ['src/main.tsx'],
  outfile: `${OUT}/index.jsx`,
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  mainFields: ['module', 'main'],
  target: 'es2020',
  // ps5-react compila el JSX, añade React, incluye los PNG y los WAV y convierte los TTF en mapas de bits.
  jsx: 'preserve',
  external: ['react', '@ps5-react/core', '*.ttf', '*.png', '*.wav'],
});
await cp('src/assets', `${OUT}/assets`, { recursive: true });
// El icono de la pantalla de inicio.
await cp('sce_sys', `${OUT}/sce_sys`, { recursive: true });
await cp('payloads', `${OUT}/payloads`, { recursive: true });
await cp('assets.config.js', `${OUT}/assets.config.js`);
await cp('../../LICENSE', `${OUT}/LICENSE`);
await writeFile(
  `${OUT}/app.json`,
  `${JSON.stringify({ ...app, version: consoleVersion(version) }, null, 2)}\n`,
);
console.log(`Aplicación ${app.titleId} ${version} preparada en apps/ps5-store/${OUT}`);
