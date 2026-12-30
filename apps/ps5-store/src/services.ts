import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import { Downloads, FileSystem, Http } from '@ps5-react/core';
import type { HttpRequest } from './domain/api-client.ts';
import { SystemDownloader } from './domain/downloader.ts';
import { FavoriteStore } from './domain/favorites.ts';
import { ProfileStore, type ProfilesState } from './domain/profiles.ts';
import { InstallQueue, type QueueJob } from './domain/queue.ts';
import type { FpkgInstallerAdapter } from './installer/types.ts';

export interface Services {
  request: HttpRequest;
  profiles: ProfileStore;
  queue: InstallQueue;
  favorites: FavoriteStore;
  /** Almacenamiento interno, o null si la consola no lo informa. */
  storage(): { total: number; free: number } | null;
  /** Nombre con el que la consola aparece en el panel del servidor. */
  deviceName: string;
}

/** Une la lógica con las API de ps5-react. Lo único que varía entre entornos es el instalador. */
export function createServices(installer: FpkgInstallerAdapter, deviceName: string): Services {
  const profiles = new ProfileStore(FileSystem);
  const queue = new InstallQueue({
    files: FileSystem,
    installer,
    downloader: new SystemDownloader((options) => Downloads.enqueue(options)),
    connection: (profileId) => {
      const profile = profiles.find(profileId);
      const token = profiles.tokenOf(profileId);
      if (!profile || token === null) return null;
      return { baseUrl: profile.baseUrl, headers: { Authorization: `Bearer ${token}` } };
    },
    freeBytes: (path) => FileSystem.diskUsage(path).free,
    // TODO(ps5): `setTimeout` no aparece en la documentación del runtime, aunque sí habla de
    // «temporizadores de JavaScript». Si faltara, se puede sustituir por `setInterval`.
    delay: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
  return {
    request: (url, options) => Http.request(url, options),
    profiles,
    queue,
    favorites: new FavoriteStore(FileSystem),
    storage: () => {
      try {
        const usage = FileSystem.diskUsage('/data');
        return usage.total > 0 ? usage : null;
      } catch {
        return null;
      }
    },
    deviceName,
  };
}

const ServicesContext = createContext<Services | null>(null);
export const ServicesProvider = ServicesContext.Provider;

export function useServices(): Services {
  const services = useContext(ServicesContext);
  if (!services) throw new Error('Falta ServicesProvider');
  return services;
}

export function useProfiles(): ProfilesState {
  const { profiles } = useServices();
  return useSyncExternalStore(
    (listener) => profiles.subscribe(listener),
    () => profiles.state,
  );
}

const NONE: readonly string[] = [];

/** Favoritos del servidor en uso y la función para marcarlos. */
export function useFavorites(): { ids: readonly string[]; toggle: (gameId: string) => void } {
  const { favorites } = useServices();
  const { activeId } = useProfiles();
  const all = useSyncExternalStore(favorites.subscribe, () => favorites.state);
  const toggle = useCallback(
    (gameId: string) => {
      if (activeId !== null) favorites.toggle(activeId, gameId);
    },
    [favorites, activeId],
  );
  return { ids: (activeId === null ? null : all[activeId]) ?? NONE, toggle };
}

export function useJobs(): QueueJob[] {
  const { queue } = useServices();
  return useSyncExternalStore(
    (listener) => queue.subscribe(listener),
    () => queue.snapshot,
  );
}
