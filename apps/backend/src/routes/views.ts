import { posix } from 'node:path';
import type { Addon, GameDetail, GameSummary } from '@vault5/contracts';
import { type Game, type MediaRef, newestVersion, type Store, type StoredAddon } from '../store.ts';
import type { Links } from './links.ts';

/** Lo que la API enseña de cada juego, a la consola y al panel. */
export function createViews(store: Store, links: Links) {
  const toSummary = (game: Game, addons: readonly StoredAddon[]): GameSummary => ({
    id: game.id,
    title: game.title,
    titleId: game.titleId,
    contentId: game.contentId,
    version: game.version,
    newestVersion: newestVersion(game, addons),
    platform: game.platform,
    format: game.format,
    sizeBytes: game.sizeBytes,
    coverPath: links.cover(game),
    coverRatio: game.coverRatio,
    backdropPath: game.backdropId === null ? null : links.media(game, game.backdropId),
    description: game.description,
    genres: game.genres,
    year: game.year,
    score: game.score,
    integrity: game.integrity,
    addedAt: game.addedAt,
  });

  const idsOf = (games: readonly Game[]) => games.map(({ id }) => id);

  function toSummaries(games: readonly Game[]): GameSummary[] {
    const addons = store.addons.of(idsOf(games));
    return games.map((game) => toSummary(game, addons.get(game.id) ?? []));
  }

  /** `deviceId` es la consola que pregunta, o null si es el panel. */
  const toDetail = (
    game: Game,
    deviceId: string | null,
    addons: readonly StoredAddon[],
    media: readonly MediaRef[],
  ): GameDetail => ({
    ...toSummary(game, addons),
    developer: game.developer,
    screenshots: media
      .filter(({ kind }) => kind === 'screenshot')
      .map(({ id }) => links.media(game, id)),
    trailerPath: game.trailerId && links.image(game, 'trailer', game.trailerId),
    minFirmware: game.minFirmware,
    notes: game.notes,
    fileName: posix.basename(game.path),
    sha256: game.sha256,
    downloadPath: `/api/v1/games/${game.id}/download`,
    livePath: links.live(game, deviceId),
    addons: addons.filter(({ missing }) => !missing).map((addon) => toAddon(addon, deviceId)),
  });

  const toAddon = (addon: StoredAddon, deviceId: string | null): Addon => ({
    id: addon.id,
    kind: addon.kind,
    title: addon.title,
    version: addon.version,
    sizeBytes: addon.sizeBytes,
    sha256: addon.sha256,
    integrity: addon.integrity,
    minFirmware: addon.minFirmware,
    downloadPath: `/api/v1/addons/${addon.id}/download`,
    livePath: links.live(addon, deviceId),
  });

  const toAdminAddon = (addon: StoredAddon) => ({
    ...toAddon(addon, null),
    gameId: addon.gameId,
    titleId: addon.titleId,
    path: addon.path,
    missing: addon.missing,
  });

  function toAdminGames(games: readonly Game[]) {
    const allAddons = store.addons.of(idsOf(games));
    const allMedia = store.media.of(idsOf(games));
    return games.map((game) => {
      const addons = allAddons.get(game.id) ?? [];
      const media = allMedia.get(game.id) ?? [];
      return {
        ...toDetail(game, null, addons, media),
        sourceId: game.sourceId,
        path: game.path,
        minAge: game.minAge,
        missing: game.missing,
        addons: addons.map(toAdminAddon),
        media: media.map(({ id, kind }) => ({ id, kind, path: links.media(game, id) })),
      };
    });
  }
  const toAdminGame = (game: Game) => toAdminGames([game])[0];

  return { toSummaries, toDetail, toAdminAddon, toAdminGames, toAdminGame };
}
