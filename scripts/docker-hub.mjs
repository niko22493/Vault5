// Escribe por la salida la página de Docker Hub: docs/docker-hub.md y los cambios de cada versión.
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';

/** Docker Hub no admite más. */
const MAX_BYTES = 25_000;

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const more =
  '\n[All changes / Todos los cambios](https://github.com/niko22493/Vault5/blob/main/CHANGELOG.md)\n';

let page = `${read('docs/docker-hub.md').trimEnd()}\n\n## Changes / Cambios\n`;
const versions = read('CHANGELOG.md')
  .split(/^(?=## \[)/m)
  .slice(1);
for (const version of versions) {
  const text = version
    .trim()
    .replace(/^#/gm, '##')
    .replace(/ \(\[[0-9a-f]{7}\]\([^)]*\)\)/g, '')
    .replace(/\n{3,}/g, '\n\n');
  const next = `${page}\n${text}\n`;
  if (Buffer.byteLength(next + more) > MAX_BYTES) break;
  page = next;
}
process.stdout.write(page + more);
