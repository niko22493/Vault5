import { LANGUAGES, type Language } from '../i18n/index.ts';
import { INTERNAL_DISK, isDisk } from './disks.ts';
import { JsonFile, asRecord, type TextFiles } from './json-file.ts';

/** Qué avisos se enseñan también con los de la consola. */
export const SYSTEM_NOTICES = ['all', 'failures', 'none'] as const;
export type SystemNotices = (typeof SYSTEM_NOTICES)[number];

export interface Settings {
  /** Que la consola instale mientras descarga, en lugar de guardar antes el paquete. */
  live: boolean;
  /** Lo más que ocupan las descargas de la red, o 0 sin límite. */
  maxBytesPerSecond: number;
  /** Disco en el que se guardan las descargas. */
  disk: string;
  /** null para el de la consola. */
  language: Language | null;
  /** Al moverse por la tienda. */
  sounds: boolean;
  vibration: boolean;
  systemNotices: SystemNotices;
  /** La consola no llega a PlayStation Store, y las imágenes y los tráilers los trae el servidor. */
  relayMedia: boolean;
}

export const SPEED_LIMITS = [0, 2, 5, 10, 25, 50].map((megabytes) => megabytes * 1_000_000);

function parse(value: unknown): Settings {
  const fields = asRecord(value);
  const { live, maxBytesPerSecond, disk, language, sounds, vibration } = fields;
  return {
    live: live === true,
    maxBytesPerSecond: SPEED_LIMITS.find((limit) => limit === maxBytesPerSecond) ?? 0,
    disk: isDisk(disk) ? disk : INTERNAL_DISK,
    language: LANGUAGES.find((item) => item === language) ?? null,
    sounds: sounds !== false,
    vibration: vibration !== false,
    systemNotices: SYSTEM_NOTICES.find((item) => item === fields.systemNotices) ?? 'none',
    relayMedia: fields.relayMedia === true,
  };
}

export class SettingsStore {
  private readonly file: JsonFile<Settings>;
  private readonly listeners = new Set<() => void>();
  private current: Settings;

  constructor(files: TextFiles) {
    this.file = new JsonFile(files, 'settings.json', parse);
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
