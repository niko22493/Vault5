import type * as FileSystem from 'node:fs/promises';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { LocalProvider } from '../src/providers/local.ts';

vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof FileSystem>();
  return {
    ...original,
    stat: async (path: string) => {
      // Como si otro programa lo borrara justo después de listar la carpeta.
      if (path.endsWith('.part')) await original.rm(path);
      return original.stat(path);
    },
  };
});

it('un fichero que se borra mientras se lee la carpeta no impide ver los demás', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vault5-local-'));
  try {
    for (const name of ['juego.pkg', 'otro.part']) await writeFile(join(root, name), 'x');
    const entries = await new LocalProvider({ path: '' }, root).list('');
    expect(entries.map(({ name }) => name)).toEqual(['juego.pkg']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
