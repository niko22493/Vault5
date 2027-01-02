import type { AddonKind } from '@vault5/contracts';
import { titleKey } from './game-info.ts';
import type { Store, StoredFile } from './store.ts';

const TOP_GAMES = 10;

export interface SourceStats {
  id: string;
  name: string;
  games: number;
  addons: number;
  sizeBytes: number;
}

export interface DuplicateFile {
  id: string;
  /** El juego en cuya ficha está; null si es una actualización o un DLC suelto. */
  gameId: string | null;
  kind: AddonKind | 'game';
  title: string;
  version: string | null;
  sourceName: string;
  path: string;
  sizeBytes: number | null;
}

export interface Stats {
  sources: SourceStats[];
  /** Cada grupo, del fichero más grande al más pequeño. */
  duplicates: DuplicateFile[][];
  installed: { id: string; title: string; installs: number }[];
}

/** Dos ficheros con alguna de estas claves en común son lo mismo. */
function keysOf(file: StoredFile): string[] {
  const { kind, platform, titleId, title, version, gameId } = file;
  if (kind === 'game') {
    const name = titleKey(title);
    return [
      ...(titleId === null ? [] : [`id|${titleId}`]),
      // El mismo juego de otra región tiene otro ID.
      ...(name === '' ? [] : [`title|${platform}|${name}`]),
    ];
  }
  const owner = gameId ?? titleId;
  if (owner === null) return [];
  // Los DLC de un juego se distinguen por su nombre; las actualizaciones, por su versión.
  if (kind === 'dlc') return [`dlc|${owner}|${titleKey(title)}`];
  return version === null ? [] : [`update|${owner}|${version}`];
}

export function findDuplicates(files: StoredFile[]): StoredFile[][] {
  const groups = new Map<string, Set<StoredFile>>();
  for (const file of files) {
    const keys = keysOf(file);
    const merged = new Set([...keys.flatMap((key) => [...(groups.get(key) ?? [])]), file]);
    // Las claves de los que se unen pasan a señalar al grupo entero.
    for (const key of [...merged].flatMap(keysOf)) groups.set(key, merged);
  }
  return [...new Set(groups.values())]
    .filter((group) => group.size > 1)
    .map((group) => [...group].sort((a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0)));
}

/** Lo que ya no está en su origen no ocupa nada, así que no cuenta. */
export function buildStats(store: Store): Stats {
  const files = store.files.stored();
  const sources = store.sources.list();
  const names = new Map(sources.map(({ id, name }) => [id, name]));
  return {
    sources: sources
      .map(({ id, name }) => {
        const own = files.filter(({ sourceId }) => sourceId === id);
        const games = own.filter(({ kind }) => kind === 'game').length;
        const sizeBytes = own.reduce((total, file) => total + (file.sizeBytes ?? 0), 0);
        return { id, name, games, addons: own.length - games, sizeBytes };
      })
      .sort((a, b) => b.sizeBytes - a.sizeBytes),
    duplicates: findDuplicates(files).map((group) =>
      group.map(({ id, gameId, kind, title, version, sourceId, path, sizeBytes }) => ({
        ...{ id, kind, title, version, path, sizeBytes },
        gameId: kind === 'game' ? id : gameId,
        sourceName: names.get(sourceId) ?? '',
      })),
    ),
    installed: store.games.mostInstalled(TOP_GAMES),
  };
}
