import type { ConsoleInfo } from '@vault5/contracts';
import type { Disk } from './disks.ts';
import type { InstalledGames, InstalledState } from './installed.ts';

/** El espacio libre cambia sin parar durante una descarga: no hace falta contarlo al momento. */
export const INFO_MS = 30_000;
/** Límites del servidor. */
const MAX_TITLES = 2000;
const MAX_DISKS = 20;
const FREE_STEP = 100_000_000;

export interface InfoReading {
  /** null si no hay nada que contar. */
  info: ConsoleInfo | null;
  text: string;
  at: number;
  titles: InstalledState['titles'];
  updates: InstalledState['updates'];
}

export interface InfoSources {
  version: string;
  firmware: string | null;
  disks(): Disk[];
  installed: InstalledGames;
}

/** Lo que el panel enseña de la consola: sus discos y lo que tiene instalado. */
export class InfoReader {
  private readonly sources: InfoSources;

  constructor(sources: InfoSources) {
    this.sources = sources;
  }

  /** null mientras no toque volver a mirar. `last` es lo último que llegó al servidor. */
  read(last: InfoReading | null): InfoReading | null {
    const { version, firmware, disks, installed } = this.sources;
    // Sin haber mirado aún, parecería que la consola está vacía.
    if (!installed.checked) return null;
    const { titles, updates } = installed.state;
    const at = Date.now();
    const same = last !== null && last.titles === titles && last.updates === updates;
    if (same && at - last.at < INFO_MS) return null;
    const info: ConsoleInfo = {
      storeVersion: version,
      firmware,
      disks: disks()
        .slice(0, MAX_DISKS)
        .map(({ root, total, free }) => ({
          root,
          total,
          free: Math.round(free / FREE_STEP) * FREE_STEP,
        })),
      titles: [...titles.values()].slice(0, MAX_TITLES).map((title) => ({
        titleId: title.titleId,
        title: title.title?.slice(0, 200) ?? null,
        version: title.version?.slice(0, 20) ?? null,
        sizeBytes: title.sizeBytes,
        format: title.format,
        update: updates.has(title.titleId),
      })),
    };
    const text = JSON.stringify(info);
    return { info: text === last?.text ? null : info, text, at, titles, updates };
  }
}
