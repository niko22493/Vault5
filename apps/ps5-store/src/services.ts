import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import { Downloads, FileSystem, Http, LocalNetwork, Notifications, Power } from '@ps5-react/core';
import type { HttpRequest } from './domain/api-client.ts';
import { findServers, type FoundServer } from './domain/discovery.ts';
import { SystemDownloader } from './domain/downloader.ts';
import { FavoriteStore } from './domain/favorites.ts';
import {
  InstalledGames,
  statusOf,
  type InstalledSource,
  type InstalledState,
  type InstalledStatus,
} from './domain/installed.ts';
import { ProfileStore, type ProfilesState } from './domain/profiles.ts';
import { InstallQueue, type QueueJob } from './domain/queue.ts';
import { ServerLink, type ServerNotice } from './domain/server-link.ts';
import { SettingsStore, type Settings } from './domain/settings.ts';
import { StoreUpdater, type StoreInstaller, type UpdaterState } from './domain/updater.ts';
import type { FpkgInstallerAdapter } from './installer/types.ts';

export interface Services {
  request: HttpRequest;
  profiles: ProfileStore;
  queue: InstallQueue;
  favorites: FavoriteStore;
  /** Lo que ya hay en la consola. */
  installed: InstalledGames;
  settings: SettingsStore;
  /** El instalador sabe instalar mientras se descarga. */
  canInstallLive: boolean;
  updater: StoreUpdater;
  link: ServerLink;
  /** Servidores que responden en la red local. */
  discover(): Promise<FoundServer[]>;
  delay(ms: number): Promise<void>;
  /** Almacenamiento interno, o null si la consola no lo informa. */
  storage(): { total: number; free: number } | null;
  /** Nombre con el que la consola aparece en el panel del servidor. */
  deviceName: string;
  /** La de la tienda. */
  version: string;
}

export interface Environment {
  installer: FpkgInstallerAdapter;
  storeInstaller: StoreInstaller;
  installedSource: InstalledSource;
  deviceName: string;
  version: string;
  titleId: string;
}

/** Tras instalar, la consola y ShadowMount+ pueden tardar un poco en contarlo. */
const SETTLE_MS = 10_000;

/** Los avisos y el reposo son una ayuda: si la consola no los admite, la descarga sigue igual. */
function attempt(work: () => unknown): void {
  try {
    work();
  } catch {
    // Sin permiso o sin la biblioteca del sistema.
  }
}

/** Une la lógica con las API de ps5-react. Lo que varía entre entornos llega de fuera. */
export function createServices(environment: Environment): Services {
  const { installer, storeInstaller, installedSource, deviceName, version, titleId } = environment;
  const settings = new SettingsStore(FileSystem);
  const installed = new InstalledGames(installedSource);
  const profiles = new ProfileStore(FileSystem);
  const downloader = new SystemDownloader((options) => Downloads.enqueue(options));
  const freeBytes = (path: string) => FileSystem.diskUsage(path).free;
  // TODO(ps5): `setTimeout` no aparece en la documentación del runtime, aunque sí habla de
  // «temporizadores de JavaScript». Si faltara, se puede sustituir por `setInterval`.
  const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const queue = new InstallQueue({
    files: FileSystem,
    installer,
    downloader,
    connection: (profileId) => {
      const profile = profiles.find(profileId);
      const token = profiles.tokenOf(profileId);
      if (!profile || token === null) return null;
      return { baseUrl: profile.baseUrl, headers: { Authorization: `Bearer ${token}` } };
    },
    freeBytes,
    delay,
    live: () => settings.state.live,
    keepAwake: (enabled) => attempt(() => Power.keepAwake(enabled)),
    notify: (title, message) => attempt(() => Notifications.show(title, message)),
  });
  const countInstalled = () => queue.snapshot.filter(({ state }) => state === 'completed').length;
  let known = countInstalled();
  queue.subscribe(() => {
    const now = countInstalled();
    if (now > known) {
      void installed.refresh();
      void delay(SETTLE_MS).then(() => installed.refresh());
    }
    known = now;
  });
  return {
    request: (url, options) => Http.request(url, options),
    profiles,
    queue,
    favorites: new FavoriteStore(FileSystem),
    installed,
    settings,
    canInstallLive: installer.installLive !== undefined,
    link: new ServerLink(queue, delay),
    discover: () => findServers((options) => LocalNetwork.broadcast(options)),
    delay,
    updater: new StoreUpdater({
      version,
      titleId,
      files: FileSystem,
      downloader,
      installer: storeInstaller,
      freeBytes,
      delay,
    }),
    storage: () => {
      try {
        const usage = FileSystem.diskUsage('/data');
        return usage.total > 0 ? usage : null;
      } catch {
        return null;
      }
    },
    deviceName,
    version,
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

export function useInstalled(): InstalledState {
  const { installed } = useServices();
  return useSyncExternalStore(installed.subscribe, () => installed.state);
}

/** Solo vuelve a dibujar cuando cambia el de este juego. */
export function useInstalledStatus(titleId: string | null): InstalledStatus | null {
  const { installed } = useServices();
  return useSyncExternalStore(installed.subscribe, () => statusOf(installed.state, titleId));
}

export function useSettings(): Settings {
  const { settings } = useServices();
  return useSyncExternalStore(settings.subscribe, () => settings.state);
}

export function useUpdater(): UpdaterState {
  const { updater } = useServices();
  return useSyncExternalStore(updater.subscribe, () => updater.state);
}

export function useNotice(): ServerNotice | null {
  const { link } = useServices();
  return useSyncExternalStore(link.subscribe, () => link.notice);
}

export function useJobs(): QueueJob[] {
  const { queue } = useServices();
  return useSyncExternalStore(
    (listener) => queue.subscribe(listener),
    () => queue.snapshot,
  );
}
