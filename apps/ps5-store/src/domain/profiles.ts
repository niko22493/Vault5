import { parseServerAddress } from '@vault5/contracts';
import { JsonFile, asRecord, type TextFiles } from './json-file.ts';

export interface ServerProfile {
  id: string;
  name: string;
  baseUrl: string;
}

export interface ProfilesState {
  activeId: string | null;
  profiles: ServerProfile[];
}

function parseProfiles(value: unknown): ProfilesState {
  const { activeId, profiles } = asRecord(value);
  const valid = (Array.isArray(profiles) ? profiles : []).flatMap((item): ServerProfile[] => {
    const { id, name, baseUrl } = asRecord(item);
    if (typeof id !== 'string' || typeof name !== 'string' || typeof baseUrl !== 'string')
      return [];
    // Se vuelve a validar: el fichero pudo editarse a mano.
    return parseServerAddress(baseUrl).ok ? [{ id, name, baseUrl }] : [];
  });
  const active = valid.find((profile) => profile.id === activeId) ?? valid[0];
  return { activeId: active?.id ?? null, profiles: valid };
}

function parseTokens(value: unknown): Record<string, string> {
  return Object.fromEntries(
    Object.entries(asRecord(value)).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

/**
 * Servidores guardados. Los tokens van en un fichero aparte para que la lista se
 * pueda mostrar o copiar sin exponerlos. ps5-react no documenta ningún almacén
 * cifrado: la protección es que cada token es de una sola consola, solo permite
 * leer el catálogo y se puede revocar desde el panel.
 */
export class ProfileStore {
  private readonly profilesFile: JsonFile<ProfilesState>;
  private readonly tokensFile: JsonFile<Record<string, string>>;
  private readonly listeners = new Set<() => void>();
  private current: ProfilesState;
  private tokens: Record<string, string>;

  constructor(files: TextFiles) {
    this.profilesFile = new JsonFile(files, 'servers.json', parseProfiles);
    this.tokensFile = new JsonFile(files, 'credentials.json', parseTokens, { isPrivate: true });
    this.current = this.profilesFile.load();
    this.tokens = this.tokensFile.load();
  }

  get state(): ProfilesState {
    return this.current;
  }

  get active(): ServerProfile | null {
    return this.find(this.current.activeId);
  }

  find(id: string | null): ServerProfile | null {
    return this.current.profiles.find((profile) => profile.id === id) ?? null;
  }

  tokenOf(id: string): string | null {
    return this.tokens[id] ?? null;
  }

  /** Añade un servidor y lo activa. Si la dirección ya existía, renueva su token. */
  save(name: string, baseUrl: string, token: string): ServerProfile {
    const existing = this.current.profiles.find((profile) => profile.baseUrl === baseUrl);
    const profile = { id: existing?.id ?? this.newId(), name, baseUrl };
    this.tokens = { ...this.tokens, [profile.id]: token };
    this.tokensFile.save(this.tokens);
    this.update({
      activeId: profile.id,
      profiles: existing
        ? this.current.profiles.map((item) => (item.id === profile.id ? profile : item))
        : [...this.current.profiles, profile],
    });
    return profile;
  }

  activate(id: string): void {
    if (this.find(id)) this.update({ ...this.current, activeId: id });
  }

  remove(id: string): void {
    this.tokens = Object.fromEntries(Object.entries(this.tokens).filter(([key]) => key !== id));
    this.tokensFile.save(this.tokens);
    const profiles = this.current.profiles.filter((profile) => profile.id !== id);
    const activeId =
      this.current.activeId === id ? (profiles[0]?.id ?? null) : this.current.activeId;
    this.update({ activeId, profiles });
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private newId(): string {
    let id = `s${Date.now().toString(36)}`;
    while (this.find(id)) id += 'x';
    return id;
  }

  private update(next: ProfilesState): void {
    this.current = next;
    this.profilesFile.save(next);
    for (const listener of this.listeners) listener();
  }
}
