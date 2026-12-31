import type { InstalledSource, InstalledTitle } from '../../ps5-store/src/domain/installed.ts';
import { GAMES } from './games.ts';

/** Una consola con tres juegos: el primero tiene una versión más nueva en el servidor. */
export class MockConsole implements InstalledSource {
  installed = true;

  setInstalled(installed: boolean): void {
    this.installed = installed;
  }

  list(): Promise<InstalledTitle[]> {
    const titles = [GAMES[0], GAMES[1], GAMES[3]].map((game) => ({
      titleId: game?.titleId ?? '',
      version: game?.version ?? null,
      hasPatch: game === GAMES[3],
    }));
    return Promise.resolve(this.installed ? titles : []);
  }

  patchVersion(titleId: string): Promise<string | null> {
    return Promise.resolve(titleId === GAMES[3]?.titleId ? '02.10' : null);
  }
}
