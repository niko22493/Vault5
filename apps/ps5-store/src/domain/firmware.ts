import { compareVersions, type GameDetail } from '@vault5/contracts';
import type { Selection } from './queue.ts';

/** Si hace falta una versión del sistema posterior. Sin saber alguna de las dos no se avisa. */
export const needsNewer = (required: string | null, current: string | null): required is string =>
  required !== null && current !== null && compareVersions(required, current) > 0;

/** La versión más alta que pide lo elegido, o null si nada lo dice. */
export function firmwareFor(game: GameDetail, selection: Selection): string | null {
  const required = [
    selection.game ? game.minFirmware : null,
    ...game.addons
      .filter(({ id }) => selection.addonIds.includes(id))
      .map(({ minFirmware }) => minFirmware),
  ].filter((version) => version !== null);
  return required.sort(compareVersions).at(-1) ?? null;
}
