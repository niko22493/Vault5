import { describe, expect, it } from 'vitest';
import { FavoriteStore, MAX_FAVORITES } from './favorites.ts';
import type { TextFiles } from './json-file.ts';
import { Loader } from './loader.ts';
import { MAX_TEXT_BYTES, excerpt, paragraphs, utf8Length } from './text.ts';

function memoryFiles(): TextFiles & { contents: Map<string, string> } {
  const contents = new Map<string, string>();
  return {
    contents,
    dataDir: '/datos',
    exists: (path) => contents.has(path),
    readFile: (path) => contents.get(path) ?? '',
    writeFile: (path, text) => void contents.set(path, text),
    mkdir: () => undefined,
    remove: (path) => void contents.delete(path),
    chmod: () => undefined,
  };
}

describe('FavoriteStore', () => {
  it('guarda los favoritos de cada servidor y los recupera', () => {
    const files = memoryFiles();
    const favorites = new FavoriteStore(files);
    favorites.toggle('casa', 'a');
    favorites.toggle('casa', 'b');
    favorites.toggle('nas', 'c');
    favorites.toggle('casa', 'a');
    expect(new FavoriteStore(files).state).toEqual({ casa: ['b'], nas: ['c'] });
    favorites.forget('casa');
    expect(new FavoriteStore(files).state).toEqual({ nas: ['c'] });
  });

  it('avisa al llegar al límite e ignora un fichero dañado', () => {
    const files = memoryFiles();
    const favorites = new FavoriteStore(files);
    for (let index = 0; index < MAX_FAVORITES; index += 1) {
      expect(favorites.toggle('casa', String(index))).toBe(true);
    }
    expect(favorites.toggle('casa', 'otro')).toBe(false);
    files.contents.set('/datos/vault5/favorites.json', '{"servers":{"casa":[1,"a",null],"b":3}}');
    expect(new FavoriteStore(files).state).toEqual({ casa: ['a'], b: [] });
  });
});

describe('Loader', () => {
  it('conserva lo último que se cargó aunque falle al actualizar', async () => {
    let answer = async () => 1;
    const loader = new Loader(() => answer());
    await loader.reload();
    answer = async () => {
      throw new Error('sin red');
    };
    await Promise.all([loader.reload(), loader.reload()]);
    expect(loader.state).toMatchObject({ data: 1, error: { message: 'sin red' } });
    answer = async () => 2;
    await loader.reload();
    expect(loader.state).toEqual({ data: 2, error: null });
  });
});

describe('textos largos', () => {
  it('mide en bytes, no en caracteres', () => {
    expect(utf8Length('aé€😀')).toBe(10);
  });

  it('parte por frases, después por palabras y nunca pierde texto', () => {
    const sentence = 'Una frase con eñes y tildes para ocupar más. ';
    const word = 'ñ'.repeat(400);
    const text = `${sentence.repeat(12)}\nSegunda línea.\n${word}`;
    const parts = paragraphs(text);
    expect(parts.every((part) => utf8Length(part) <= MAX_TEXT_BYTES)).toBe(true);
    expect(parts[0]?.endsWith('.')).toBe(true);
    expect(parts).toContain('Segunda línea.');
    expect(parts.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
    expect(paragraphs('')).toEqual([]);
  });

  it('resume sin cortar palabras', () => {
    expect(excerpt('  corto\n texto ')).toBe('corto texto');
    expect(excerpt('Fin. '.repeat(80))).toMatch(/Fin…$/);
    const short = excerpt('palabra '.repeat(80));
    expect(short).toMatch(/palabra…$/);
    expect(utf8Length(short)).toBeLessThanOrEqual(MAX_TEXT_BYTES);
  });
});
