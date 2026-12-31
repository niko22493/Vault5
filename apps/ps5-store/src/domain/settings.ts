import { JsonFile, asRecord, type TextFiles } from './json-file.ts';

export interface Settings {
  /** Que la consola instale mientras descarga, en lugar de guardar antes el paquete. */
  live: boolean;
}

export class SettingsStore {
  private readonly file: JsonFile<Settings>;
  private readonly listeners = new Set<() => void>();
  private current: Settings;

  constructor(files: TextFiles) {
    this.file = new JsonFile(files, 'settings.json', (value) => ({
      live: asRecord(value).live === true,
    }));
    this.current = this.file.load();
  }

  get state(): Settings {
    return this.current;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  change(changes: Partial<Settings>): void {
    this.current = { ...this.current, ...changes };
    try {
      this.file.save(this.current);
    } catch {
      console.error('No se pudieron guardar los ajustes');
    }
    for (const listener of this.listeners) listener();
  }
}
