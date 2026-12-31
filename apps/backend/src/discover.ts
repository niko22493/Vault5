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

/** Portada de la consola. La selección del día es la misma hasta medianoche UTC. */
export function buildDiscover(store: Store, now: Date, viewer: Viewer): DiscoverRows {
  const all = {
    ...{ search: '', platform: null, genre: null, ids: null, titleIds: null, missing: false },
    ...{ viewer, page: 1 },
  };
  const list = (sort: 'recent' | 'score', genre: string | null, pageSize = ROW_SIZE) =>
    store.listGames({ ...all, sort, genre, pageSize }).items;
  const recent = list('recent', null, 60);
  // Primero los que lucen a pantalla completa; el orden por fecha se conserva dentro de cada grupo.
  const appeal = (game: Game) => (game.backdropId === null ? 0 : game.description === '' ? 1 : 2);
  const featured = recent.toSorted((a, b) => appeal(b) - appeal(a)).slice(0, FEATURED);

  const picks = store.sampleGames(Math.floor(now.getTime() / DAY_MS), ROW_SIZE, viewer);
  const rated = list('score', null).filter((game) => game.score !== null);
  const rows = [
    { id: 'recent', title: t`Añadidos recientemente`, items: recent.slice(0, ROW_SIZE) },
    // Las eligió alguien a mano, así que se ven aunque tengan un solo juego.
    ...store.listCollections().map(({ id, name }) => ({
      id: `collection:${id}`,
      title: name,
      items: store.listGames({ ...all, sort: 'title', collection: id, pageSize: COLLECTION_SIZE })
        .items,
    })),
    { id: 'picks', title: t`Quizá te guste`, items: picks.length > FEATURED ? picks : [] },
    { id: 'rated', title: t`Mejor valorados`, items: rated.length >= MIN_ROW ? rated : [] },
    ...store
      .listGenres(viewer)
      .filter(({ count }) => count >= MIN_ROW)
      .slice(0, MAX_GENRE_ROWS)
      .map(({ name }) => ({ id: `genre:${name}`, title: name, items: list('recent', name) })),
  ];
  return { featured, rows: rows.filter(({ items }) => items.length > 0) };
}
