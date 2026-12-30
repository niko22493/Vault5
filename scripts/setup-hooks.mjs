// Activa los hooks versionados en .githooks. No hace nada fuera de un repositorio
// git (por ejemplo, durante la construcción de la imagen Docker).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

if (existsSync('.git')) {
  const result = spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'ignore' });
  if (result.status !== 0) console.warn('No se pudieron activar los hooks de git.');
}
