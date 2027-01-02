import { ApiError, notFound } from './errors.ts';
import { t } from './i18n.ts';
import type { Game, Store } from './store.ts';

export const MAX_GENRES = 10;

/** Lo que se cambia a la vez en varios juegos. Lo que no se indica se queda como está. */
export interface BulkChanges {
  minAge?: number | null | undefined;
  addGenres: string[];
  removeGenres: string[];
  /** Colecciones hechas a mano. */
  addTo: string[];
  removeFrom: string[];
  /** Cuentas que dejan de verlos, y cuentas que vuelven a verlos. */
  hideFrom: string[];
  showTo: string[];
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function newGenres(game: Game, addGenres: string[], removeGenres: string[]): string[] {
  const kept = game.genres.filter((name) => !removeGenres.some((other) => same(name, other)));
  const added = addGenres.filter((name) => !kept.some((other) => same(name, other)));
  const genres = [...kept, ...added];
  // Un juego que ya los tuviera se puede seguir editando mientras no gane ninguno.
  if (genres.length > MAX_GENRES && added.length > 0) {
    throw new ApiError(
      409,
      'TOO_MANY_GENRES',
      t`«${game.title}» tendría más de ${MAX_GENRES} géneros. No se ha cambiado ningún juego.`,
    );
  }
  return genres;
}

/** Cambia todos los juegos o ninguno, y dice cuántos eran. Los que ya no existen se ignoran. */
export function editGames(store: Store, ids: string[], changes: BulkChanges): number {
  return store.transaction(() => {
    const collections = new Map(store.collections.list().map((item) => [item.id, item]));
    for (const id of [...changes.addTo, ...changes.removeFrom]) {
      const collection = collections.get(id);
      if (!collection) throw notFound(t`La colección`);
      if (collection.rules) {
        throw new ApiError(
          409,
          'AUTOMATIC_COLLECTION',
          t`Una colección automática no tiene juegos elegidos a mano.`,
        );
      }
    }
    for (const id of [...changes.hideFrom, ...changes.showTo]) {
      if (!store.users.get(id)) throw notFound(t`La cuenta`);
    }

    // «aventura» no debe ser otro género si en la biblioteca ya está «Aventura».
    const known = store.games.genres(null);
    const addGenres = changes.addGenres.map(
      (name) => known.find((genre) => same(genre.name, name))?.name ?? name,
    );
    const games = store.games.byId(ids);
    const { minAge } = changes;
    for (const game of games) {
      const genres = newGenres(game, addGenres, changes.removeGenres);
      store.games.update(game.id, {
        ...(minAge === undefined ? {} : { minAge }),
        ...(genres.join('\n') === game.genres.join('\n') ? {} : { genres }),
      });
    }
    for (const id of changes.addTo) store.collections.addGames(id, ids);
    for (const id of changes.removeFrom) store.collections.removeGames(id, ids);
    for (const id of changes.hideFrom) store.users.hideGames(id, ids);
    for (const id of changes.showTo) store.users.showGames(id, ids);
    return games.length;
  });
}
