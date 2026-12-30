import { rm } from 'node:fs/promises';
import { build } from 'esbuild';

await rm('dist', { recursive: true, force: true });
await build({
  entryPoints: ['src/main.ts'],
  outfile: 'dist/main.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  sourcemap: true,
  // Las dependencias se instalan aparte. `smb3-client` además se carga por ruta (ver smb-session.ts).
  external: ['fastify', 'zod', 'basic-ftp', 'ssh2', 'smb3-client'],
});
