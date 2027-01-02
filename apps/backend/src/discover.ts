import { t } from './i18n.ts';
import type { Game, Store, Viewer } from './store.ts';

const FEATURED = 5;
const ROW_SIZE = 12;
const COLLECTION_SIZE = 30;
/** Una fila con menos juegos parece vacía en la tele. */
const MIN_ROW = 3;
const MAX_GENRE_ROWS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface DiscoverRows {
  featured: Game[];
  rows: { id: string; title: string; items: Game[] }[];
}

/**
 * Portada de la consola. La selección del día es la misma hasta medianoche UTC. `newsSince` es
 * cuándo terminó la visita anterior, o null si no se sabe.
 */
export function buildDiscover(
  store: Store,
  now: Date,
  viewer: Viewer,
  newsSince: string | null = null,
): DiscoverRows {
  const all = {
    ...{ search: '', platform: null, genre: null, ids: null, titleIds: null, missing: false },
    ...{ viewer, page: 1 },
  };
  const list = (sort: 'recent' | 'score', genre: string | null, pageSize = ROW_SIZE) =>
    store.games.list({ ...all, sort, genre, pageSize }).items;
  const recent = list('recent', null, 60);
  // Primero los que lucen a pantalla completa; el orden por fecha se conserva dentro de cada grupo.
  const appeal = (game: Game) => (game.backdropId === null ? 0 : game.description === '' ? 1 : 2);
  const featured = recent.toSorted((a, b) => appeal(b) - appeal(a)).slice(0, FEATURED);

  const picks = store.games.sample(Math.floor(now.getTime() / DAY_MS), ROW_SIZE, viewer);
  const rated = list('score', null).filter((game) => game.score !== null);
  const rows = [
    {
      id: 'new',
      title: t`Nuevo desde tu última visita`,
      items: newsSince === null ? [] : store.games.addedSince(newsSince, COLLECTION_SIZE, viewer),
    },
    { id: 'recent', title: t`Añadidos recientemente`, items: recent.slice(0, ROW_SIZE) },
    // Las creó alguien, así que se ven aunque tengan un solo juego.
    ...store.collections.list().map(({ id, name, rules }) => ({
      id: `collection:${id}`,
      title: name,
      items: store.games.list({
        ...{ ...all, pageSize: COLLECTION_SIZE },
        ...(rules ? { rules, sort: rules.sort } : { collection: id, sort: 'title' }),
      }).items,
    })),
    { id: 'picks', title: t`Quizá te guste`, items: picks.length > FEATURED ? picks : [] },
    { id: 'rated', title: t`Mejor valorados`, items: rated.length >= MIN_ROW ? rated : [] },
    ...store.games
      .genres(viewer)
      .filter(({ count }) => count >= MIN_ROW)
      .slice(0, MAX_GENRE_ROWS)
      .map(({ name }) => ({ id: `genre:${name}`, title: name, items: list('recent', name) })),
  ];
  return { featured, rows: rows.filter(({ items }) => items.length > 0) };
}
