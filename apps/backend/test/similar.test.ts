import { afterEach, beforeEach, expect, it } from 'vitest';
import { SecretBox } from '../src/crypto.ts';
import { seriesKey, similarGames } from '../src/similar.ts';
import { Store, type Game, type GameChanges } from '../src/store.ts';

let store: Store;
beforeEach(() => {
  store = new Store(':memory:', new SecretBox('clave-de-prueba-0123456789abcdefghij'));
});
afterEach(() => store.close());

function add(title: string, changes: GameChanges = {}): Game {
  const source = store.sources.list()[0] ?? store.sources.create('Disco', 'local', {});
  const game = store.games.create({
    ...{ sourceId: source.id, path: `${title}.pkg`, title, platform: 'ps5' },
  });
  return store.games.update(game.id, changes) as Game;
}

it.each([
  ['Gran Juego 2: La vuelta', 'gran juego'],
  ['Gran Juego™', 'gran juego'],
  ['Gran Juego III', 'gran juego'],
  ['Gran Juego - Edición', 'gran juego'],
  ['1942', '1942'],
])('seriesKey(%s)', (title, key) => {
  expect(seriesKey(title)).toBe(key);
});

it('ordena por saga, estudio y géneros poco comunes, y deja fuera lo que no se parece', () => {
  const game = add('Gran Juego', { genres: ['Acción', 'Ritmo'], developer: 'Estudio' });
  add('Cualquiera', { genres: ['Acción'] });
  add('Otro más', { genres: ['Acción'] });
  add('Música', { genres: ['Ritmo'] });
  add('Del mismo estudio', { genres: ['Acción', 'Ritmo'], developer: 'Estudio' });
  add('Gran Juego 2', { genres: ['Puzles'] });
  add('Nada que ver', { genres: ['Deportes'], year: 2020, score: 99 });
  const titles = (limit: number) =>
    similarGames(store, game, limit, null).map(({ title }) => title);
  expect(titles(3)).toEqual(['Gran Juego 2', 'Del mismo estudio', 'Música']);
  expect(titles(10)).toHaveLength(5);
});

it('un juego sin ficha no se parece a los demás sin ficha', () => {
  const game = add('Uno');
  add('Dos');
  expect(similarGames(store, game, 5, null)).toEqual([]);
});
