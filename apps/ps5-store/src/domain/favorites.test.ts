import { describe, expect, it } from 'vitest';
import { FavoriteStore, MAX_FAVORITES, type FavoriteChanges } from './favorites.ts';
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

describe('favoritos de la cuenta', () => {
  /** Un servidor con la lista de la cuenta, que también cambian otras consolas. */
  function account(ids: string[] = []) {
    const requests: FavoriteChanges[] = [];
    const server = {
      ids,
      requests,
      send: async (changes: FavoriteChanges) => {
        requests.push(changes);
        for (const id of changes.add)
          if (!server.ids.includes(id)) server.ids = [id, ...server.ids];
        server.ids = server.ids.filter((id) => !changes.remove.includes(id));
        return server.ids;
      },
    };
    return server;
  }

  it('sube los que ya había en la consola y recoge los de la cuenta', async () => {
    const files = memoryFiles();
    files.contents.set('/datos/vault5/favorites.json', '{"servers":{"casa":["b","a"]}}');
    const favorites = new FavoriteStore(files);
    const server = account(['x']);
    await favorites.sync('casa', server.send);
    expect(server.requests).toEqual([{ add: ['a', 'b'], remove: [] }]);
    expect(favorites.state).toEqual({ casa: ['b', 'a', 'x'] });
    // Lo enviado no se repite, ni siquiera tras reiniciar: otra consola puede haberlo quitado.
    server.ids = ['x'];
    const again = new FavoriteStore(files);
    await again.sync('casa', server.send);
    expect(server.requests.at(-1)).toEqual({ add: [], remove: [] });
    expect(again.state).toEqual({ casa: ['x'] });
  });

  it('sin conexión guarda los cambios y los envía después', async () => {
    const files = memoryFiles();
    const favorites = new FavoriteStore(files);
    const server = account(['a', 'b']);
    await favorites.sync('casa', server.send);
    favorites.toggle('casa', 'a');
    favorites.toggle('casa', 'c');
    await favorites.sync('casa', () => Promise.reject(new Error('sin red')));
    expect(favorites.state).toEqual({ casa: ['c', 'b'] });
    const later = new FavoriteStore(files);
    await later.sync('casa', server.send);
    expect(server.requests.at(-1)).toEqual({ add: ['c'], remove: ['a'] });
    expect(server.ids).toEqual(['c', 'b']);
  });

  it('lo que se cambia mientras responde el servidor no se pierde', async () => {
    const favorites = new FavoriteStore(memoryFiles());
    const server = account(['a']);
    favorites.toggle('casa', 'b');
    await favorites.sync('casa', async (changes) => {
      const ids = await server.send(changes);
      favorites.toggle('casa', 'b');
      favorites.toggle('casa', 'c');
      return ids;
    });
    expect(favorites.state).toEqual({ casa: ['c', 'a'] });
    await favorites.sync('casa', server.send);
    expect(server.requests.at(-1)).toEqual({ add: ['c'], remove: ['b'] });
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
