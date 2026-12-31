// Deja las notas de las versiones publicadas en GitHub como están en CHANGELOG.md. Usa `gh`.
// Con --ver solo dice cuáles cambiarían.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const gh = (args, input) => execFileSync('gh', args, { encoding: 'utf8', input });
const clean = (text) => text.replaceAll('\r\n', '\n').trim();

const versions = new Map(
  readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')
    .replaceAll('\r\n', '\n')
    .split(/^(?=## )/m)
    .slice(1)
    .map((text) => [`v${/\d+\.\d+\.\d+/.exec(text)?.[0]}`, clean(text)]),
);
const releases = JSON.parse(gh(['api', 'repos/{owner}/{repo}/releases?per_page=100']));
for (const { tag_name: tag, body } of releases) {
  const notes = versions.get(tag);
  if (notes === undefined || notes === clean(body ?? '')) continue;
  if (!process.argv.includes('--ver')) gh(['release', 'edit', tag, '--notes-file', '-'], notes);
  console.log(tag);
}
