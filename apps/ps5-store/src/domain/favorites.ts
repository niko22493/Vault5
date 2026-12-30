import { JsonFile, asRecord, type TextFiles } from './json-file.ts';

/** Favoritos de cada servidor, con el último marcado primero. */
export type Favorites = Readonly<Record<string, readonly string[]>>;

/** Van en la dirección de una petición, así que no pueden crecer sin límite. */
export const MAX_FAVORITES = 100;

function parseFavorites(value: unknown): Favorites {
  const { servers } = asRecord(value);
  return Object.fromEntries(
    Object.entries(asRecord(servers)).map(([profileId, ids]) => [
      profileId,
      Array.isArray(ids)
        ? ids.filter((id): id is string => typeof id === 'string').slice(0, MAX_FAVORITES)
        : [],
    ]),
  );
}

export class FavoriteStore {
  private readonly file: JsonFile<Favorites>;
  private readonly listeners = new Set<() => void>();
  private current: Favorites;

  constructor(files: TextFiles) {
    this.file = new JsonFile(files, 'favorites.json', parseFavorites);
    this.current = this.file.load();
  }

  get state(): Favorites {
    return this.current;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Marca o desmarca. Devuelve false si ya no caben más. */
  toggle(profileId: string, gameId: string): boolean {
    const ids = this.current[profileId] ?? [];
    const marked = ids.includes(gameId);
    if (!marked && ids.length >= MAX_FAVORITES) return false;
    this.save({
      ...this.current,
      [profileId]: marked ? ids.filter((id) => id !== gameId) : [gameId, ...ids],
    });
    return true;
  }

  /** Al olvidar un servidor, sus favoritos dejan de tener sentido. */
  forget(profileId: string): void {
    this.save(Object.fromEntries(Object.entries(this.current).filter(([id]) => id !== profileId)));
  }

  private save(next: Favorites): void {
    this.current = next;
    this.file.save({ servers: next } as unknown as Favorites);
    for (const listener of this.listeners) listener();
  }
}
