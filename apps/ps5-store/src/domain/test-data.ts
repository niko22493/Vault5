/** Datos y sustitutos que comparten las pruebas. */
import type { HttpResponse } from '@ps5-react/core';
import type { Addon, GameDetail } from '@vault5/contracts';
import type { GameDisk } from './game-files.ts';

export const PACKAGES_DIR = '/data/vault5/packages';

export function memoryFiles(initial: Record<string, string> = {}) {
  const content = new Map(Object.entries(initial));
  const inside = (path: string) =>
    [...content.keys()].filter((key) => key === path || key.startsWith(`${path}/`));
  const files: GameDisk = {
    dataDir: '/d',
    exists: (path) => inside(path).length > 0,
    stat: (path) => {
      const text = content.get(path);
      return text === undefined ? null : { size: text.length };
    },
    rename: (from, to) => {
      if (inside(from).length === 0) throw new Error(`no existe ${from}`);
      for (const path of inside(from)) {
        content.set(to + path.slice(from.length), content.get(path) ?? '');
        content.delete(path);
      }
    },
    removeAsync: async (path) => inside(path).forEach((item) => content.delete(item)),
    readFile: (path) => content.get(path) ?? '',
    writeFile: (path, text) => void content.set(path, text),
    mkdir: () => undefined,
    remove: (path) => void content.delete(path),
    chmod: () => undefined,
  };
  return { files, content };
}

export const respond = (status: number, body: unknown) => async (): Promise<HttpResponse> => ({
  status,
  ok: status < 300,
  url: '',
  headers: {},
  text: async () => JSON.stringify(body),
  json: async () => {
    if (body === undefined) throw new SyntaxError('no es JSON');
    return body;
  },
});

export const game = (id: string, changes: Partial<GameDetail> = {}): GameDetail => ({
  id,
  title: `Juego ${id}`,
  titleId: null,
  contentId: null,
  version: null,
  newestVersion: null,
  platform: 'ps4',
  format: 'pkg',
  sizeBytes: 100,
  coverPath: null,
  coverRatio: null,
  backdropPath: null,
  description: '',
  genres: [],
  year: null,
  score: null,
  developer: null,
  minFirmware: null,
  screenshots: [],
  trailerPath: null,
  integrity: 'unverified',
  addedAt: '2026-01-01',
  notes: '',
  fileName: 'x.pkg',
  sha256: null,
  downloadPath: `/api/v1/games/${id}/download`,
  livePath: `/api/v1/live/1/f/${id}.pkg`,
  addons: [],
  ...changes,
});

export const addon = (id: string, kind: Addon['kind'], version: string | null = null): Addon => ({
  id,
  kind,
  title: `Extra ${id}`,
  version,
  sizeBytes: 10,
  sha256: null,
  integrity: 'unverified',
  minFirmware: null,
  downloadPath: `/api/v1/addons/${id}/download`,
  livePath: `/api/v1/live/1/f/${id}.pkg`,
});
