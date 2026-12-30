/**
 * Lanza la vista previa nativa o la compilación para PS5 con un checkout de ps5-react:
 *   npm run native:preview -w @vault5/ps5-store
 *   npm run native:build -w @vault5/ps5-store
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
// Fuera de este repositorio: dentro, ps5-react encontraría el esbuild de Vault5 y no compilaría.
const framework = resolve(process.env.VAULT5_PS5_REACT_DIR ?? join(root, '../ps5-react'));
const command = process.argv[2];

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (command !== 'preview' && command !== 'build') fail('Uso: node native.mjs preview|build');
if (process.platform === 'win32') {
  fail(
    'ps5-react no funciona en Windows de forma nativa. Ejecuta esta orden dentro de WSL 2,\n' +
      'o usa `npm run preview`, que sí funciona en Windows.',
  );
}
if (!existsSync(join(framework, 'tools/cli.py'))) {
  fail(
    `No encuentro ps5-react en ${framework}.\n` +
      'Clónalo ahí o indica su carpeta con VAULT5_PS5_REACT_DIR. Ver docs/integracion-ps5.md.',
  );
}

function run(program, args) {
  const { status, error } = spawnSync(program, args, { stdio: 'inherit' });
  if (error) fail(`No se pudo ejecutar ${program}: ${error.message}`);
  if (status !== 0) process.exit(status ?? 1);
}

run(process.execPath, [join(import.meta.dirname, 'build.mjs')]);
run('python3', [
  join(framework, 'tools/cli.py'),
  command,
  '--app-dir',
  join(import.meta.dirname, 'dist-ps5'),
]);
