import { FileSystem } from '@ps5-react/core';
import { AppError } from '../../ps5-store/src/domain/errors.ts';
import type { InstalledSource, InstalledTitle } from '../../ps5-store/src/domain/installed.ts';
import type { GameMounter, InstallerAvailability } from '../../ps5-store/src/installer/types.ts';
import { GAMES, type MockGame } from './games.ts';

/** `none`: sin ShadowMount+, solo se sabe qué juegos hay. `busy`: uno está abierto. */
export type MockConsoleMode = 'games' | 'empty' | 'none' | 'busy';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const installedFrom = (game: MockGame, path: string | null = null): InstalledTitle => ({
  titleId: game.titleId ?? '',
  title: game.title,
  format: game.format,
  sizeBytes: (game.sizeBytes ?? 0) * 40,
  path,
  canUninstall: true,
  version: game.version,
  hasPatch: game === GAMES[3],
});

/** Una consola con tres juegos: el primero tiene una versión más nueva en el servidor. */
export class MockConsole implements InstalledSource, GameMounter {
  mode: MockConsoleMode = 'games';
  private titles: InstalledTitle[] = [];

  constructor() {
    this.setMode('games');
  }

  setMode(mode: MockConsoleMode): void {
    this.mode = mode;
    const games = GAMES.filter((_game, index) => [0, 1, 3].includes(index));
    this.titles = mode === 'empty' ? [] : games.map((game) => installedFrom(game));
  }

  list(): Promise<InstalledTitle[]> {
    if (this.mode !== 'none') return Promise.resolve(this.titles);
    const unknown = { title: null, sizeBytes: null, version: null, canUninstall: false };
    return Promise.resolve(this.titles.map((title) => ({ ...title, ...unknown })));
  }

  patchVersion(titleId: string): Promise<string | null> {
    return Promise.resolve(titleId === GAMES[3]?.titleId ? '02.10' : null);
  }

  async uninstall({ titleId, path }: InstalledTitle): Promise<void> {
    await wait(2500);
    if (this.mode === 'busy') {
      const message = 'El juego está abierto. Ciérralo y vuelve a intentarlo.';
      throw new AppError('INSTALLER_UNAVAILABLE', message);
    }
    this.titles = this.titles.filter((title) => title.titleId !== titleId);
    if (path !== null) await FileSystem.removeAsync(path);
  }

  checkAvailability(): Promise<InstallerAvailability> {
    const reason = 'Este juego no es un paquete: hace falta ShadowMount+ en marcha para montarlo.';
    return Promise.resolve(
      this.mode === 'none' ? { available: false, reason } : { available: true },
    );
  }

  version(): Promise<string> {
    return this.mode === 'none' ? Promise.reject(new Error('apagado')) : Promise.resolve('1.7');
  }

  async mount({ path, titleId }: { path: string; titleId: string | null }): Promise<void> {
    await wait(2500);
    const game = GAMES.find((item) => item.titleId === titleId);
    if (game) this.titles = [...this.titles, installedFrom(game, path)];
  }
}
