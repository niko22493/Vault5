import { JsonFile, asRecord, type TextFiles } from './json-file.ts';

/** Favoritos de cada servidor, con el último marcado primero. */
export type Favorites = Readonly<Record<string, readonly string[]>>;
/** Por juego: si se ha marcado o desmarcado. */
type Changes = Readonly<Record<string, boolean>>;

export interface FavoriteChanges {
  /** Del más antiguo al más reciente. */
  add: string[];
  remove: string[];
}

interface Saved {
  servers: Favorites;
  /** Lo que el servidor aún no sabe. Sin entrada, nunca se le ha preguntado: no sabe nada. */
  changes: Readonly<Record<string, Changes>>;
}

/** Van en la dirección de una petición, así que no pueden crecer sin límite. */
export const MAX_FAVORITES = 100;

const mapValues = <T, U>(record: Record<string, T>, change: (value: T) => U): Record<string, U> =>
  Object.fromEntries(Object.entries(record).map(([key, value]) => [key, change(value)]));

function parseSaved(value: unknown): Saved {
  const { servers, changes } = asRecord(value);
  return {
    servers: mapValues(asRecord(servers), (ids) =>
      Array.isArray(ids)
        ? ids.filter((id): id is string => typeof id === 'string').slice(0, MAX_FAVORITES)
        : [],
    ),
    changes: mapValues(asRecord(changes), (marks) =>
      mapValues(asRecord(marks), (marked) => marked === true),
    ),
  };
}

const without = <T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([other]) => other !== key));

/**
 * Los favoritos son de la cuenta del servidor. Aquí hay una copia para verlos y cambiarlos sin conexión:
 * lo que se cambie se apunta y se envía en cuanto se pueda.
 */
export class FavoriteStore {
  private readonly file: JsonFile<Saved>;
  private readonly listeners = new Set<() => void>();
  private saved: Saved;
  /** Las sincronizaciones van de una en una. */
  private work: Promise<void> = Promise.resolve();

  constructor(files: TextFiles) {
    this.file = new JsonFile(files, 'favorites.json', parseSaved);
    this.saved = this.file.load();
  }

  get state(): Favorites {
    return this.saved.servers;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Marca o desmarca. Devuelve false si ya no caben más. */
  toggle(profileId: string, gameId: string): boolean {
    const ids = this.idsOf(profileId);
    const marked = ids.includes(gameId);
    if (!marked && ids.length >= MAX_FAVORITES) return false;
    this.save(profileId, marked ? ids.filter((id) => id !== gameId) : [gameId, ...ids], {
      ...this.changesOf(profileId),
      [gameId]: !marked,
    });
    return true;
  }

  /**
   * Cuenta al servidor lo que ha cambiado aquí y se queda con su lista. `send` devuelve los favoritos de
   * la cuenta. Si falla no se pierde nada: se vuelve a intentar la próxima vez.
   */
  sync(profileId: string, send: (changes: FavoriteChanges) => Promise<string[]>): Promise<void> {
    this.work = this.work.then(() => this.exchange(profileId, send)).catch(() => undefined);
    return this.work;
  }

  private async exchange(
    profileId: string,
    send: (changes: FavoriteChanges) => Promise<string[]>,
  ): Promise<void> {
    const sent = this.changesOf(profileId);
    const ids = await send({
      add: [...this.idsOf(profileId)].reverse().filter((id) => sent[id] === true),
      remove: Object.keys(sent).filter((id) => sent[id] === false),
    });
    // Lo que se haya cambiado mientras tanto manda sobre la respuesta.
    const later = Object.fromEntries(
      Object.entries(this.changesOf(profileId)).filter(([id, marked]) => sent[id] !== marked),
    );
    const added = this.idsOf(profileId).filter((id) => later[id] === true && !ids.includes(id));
    const kept = ids.filter((id) => later[id] !== false);
    this.save(profileId, [...added, ...kept].slice(0, MAX_FAVORITES), later);
  }

  /** Al olvidar un servidor, sus favoritos dejan de tener sentido aquí. En la cuenta siguen. */
  forget(profileId: string): void {
    this.write({
      servers: without(this.saved.servers, profileId),
      changes: without(this.saved.changes, profileId),
    });
  }

  private idsOf(profileId: string): readonly string[] {
    return this.saved.servers[profileId] ?? [];
  }

  private changesOf(profileId: string): Changes {
    return (
      this.saved.changes[profileId] ??
      Object.fromEntries(this.idsOf(profileId).map((id) => [id, true]))
    );
  }

  private save(profileId: string, ids: readonly string[], changes: Changes): void {
    const before = this.saved.servers[profileId];
    // Con la misma lista se conserva el objeto: quien la esté mostrando no se vuelve a dibujar.
    const same = before?.length === ids.length && before.every((id, index) => id === ids[index]);
    this.write({
      servers: same ? this.saved.servers : { ...this.saved.servers, [profileId]: ids },
      changes: { ...this.saved.changes, [profileId]: changes },
    });
  }

  private write(next: Saved): void {
    const changed = next.servers !== this.saved.servers;
    this.saved = next;
    this.file.save(next);
    if (changed) for (const listener of this.listeners) listener();
  }
}
