import type { FastifyRequest } from 'fastify';
import type { Authenticator } from '../auth.ts';
import { notFound } from '../errors.ts';
import { t } from '../i18n.ts';
import {
  type Game,
  type Source,
  type Store,
  type StoredAddon,
  type Viewer,
  viewerOf,
} from '../store.ts';
import { idOf } from './schemas.ts';

/** Busca lo que nombra cada petición, o responde que no existe. */
export function createFinders(store: Store, auth: Authenticator) {
  function gameOf(request: { params: unknown }): Game {
    const game = store.games.get(idOf(request));
    if (!game) throw notFound(t`El juego`);
    return game;
  }

  function addonOf(request: { params: unknown }): StoredAddon {
    const addon = store.addons.get(idOf(request));
    if (!addon) throw notFound(t`El paquete`);
    return addon;
  }

  const viewer = (request: FastifyRequest): Viewer => viewerOf(auth.identify(request).user);

  /** Como `gameOf`, para la consola: lo que una cuenta no puede ver, para ella no existe. */
  function visibleGame(request: FastifyRequest): Game {
    const game = gameOf(request);
    if (!store.games.canSee(viewer(request), game.id)) throw notFound(t`El juego`);
    return game;
  }

  const canDownload = (who: Viewer, file: Game | StoredAddon): boolean => {
    const gameId = 'gameId' in file ? file.gameId : file.id;
    return who === null || (gameId !== null && store.games.canSee(who, gameId));
  };

  function sourceOf(request: { params: unknown }): Source {
    const source = store.sources.get(idOf(request));
    if (!source) throw notFound(t`El origen`);
    return source;
  }

  return { gameOf, addonOf, sourceOf, viewer, visibleGame, canDownload };
}
