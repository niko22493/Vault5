import { titleKey } from './game-info.ts';
import type { Game, GameTraits, Store, Viewer } from './store.ts';

const SERIES = 4;
const DEVELOPER = 1.5;
/** Solo ordena los que ya se parecen en otra cosa. */
const SAME_PLATFORM = 0.3;
const YEARS_APART = 10;

/** El nombre de la saga: «Gran Juego 2: La vuelta» y «Gran Juego» tienen la misma. */
export const seriesKey = (title: string): string =>
  titleKey(title.split(/[:–—]| - /)[0] ?? '').replace(/ (\d{1,4}|[ivx]+)$/, '');

/**
 * Cuánto se parecen dos juegos, o 0 si no tienen nada en común. Un género que comparte media
 * biblioteca dice poco; uno que solo tienen tres, mucho.
 */
function likeness(game: GameTraits, other: GameTraits, weight: (genre: string) => number): number {
  const shared = other.genres.filter((genre) => game.genres.includes(genre));
  const series = seriesKey(game.title);
  const related =
    shared.reduce((total, genre) => total + weight(genre), 0) +
    (game.developer !== null && game.developer === other.developer ? DEVELOPER : 0) +
    (series !== '' && series === seriesKey(other.title) ? SERIES : 0);
  if (related === 0) return 0;
  const years =
    game.year === null || other.year === null ? YEARS_APART : Math.abs(game.year - other.year);
  return (
    related +
    (game.platform === other.platform ? SAME_PLATFORM : 0) +
    Math.max(0, 1 - years / YEARS_APART) * 0.3 +
    (other.score ?? 0) / 500
  );
}

/** Los más parecidos de la biblioteca, primero el que más. */
export function similarGames(store: Store, game: Game, limit: number, viewer: Viewer): Game[] {
  const all = store.games.traits(viewer);
  const counts = new Map<string, number>();
  for (const genre of all.flatMap(({ genres }) => genres)) {
    counts.set(genre, (counts.get(genre) ?? 0) + 1);
  }
  const weight = (genre: string) => Math.log(1 + all.length / (counts.get(genre) ?? 1));
  const ids = all
    .filter(({ id }) => id !== game.id)
    .map((other) => ({ id: other.id, value: likeness(game, other, weight) }))
    .filter(({ value }) => value > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, limit)
    .map(({ id }) => id);
  const games = new Map(store.games.byId(ids).map((item) => [item.id, item]));
  return ids.flatMap((id) => games.get(id) ?? []);
}
