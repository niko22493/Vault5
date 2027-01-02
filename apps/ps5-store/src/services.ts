import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from 'react';
import {
  DeviceInfo,
  Downloads,
  FileSystem,
  Http,
  LocalNetwork,
  Notifications,
  Power,
} from '@ps5-react/core';
import { firmwareOf } from '@vault5/contracts';
import { ApiClient, type HttpRequest } from './domain/api-client.ts';
import { InfoReader } from './domain/console-info.ts';
import { Diagnostics } from './domain/diagnostics.ts';
import { findServers, type FoundServer } from './domain/discovery.ts';
import { listDisks, type Disk } from './domain/disks.ts';
import { SystemDownloader } from './domain/downloader.ts';
import { AppError, toAppError } from './domain/errors.ts';
import { FavoriteStore } from './domain/favorites.ts';
import {
  InstalledGames,
  statusOf,
  type InstalledSource,
  type InstalledState,
  type InstalledStatus,
  type InstalledTitle,
} from './domain/installed.ts';
import { takeLaunchFailure, type TitleLauncher } from './domain/launcher.ts';
import { Notices, type NoticeInput, type NoticeKind, type NoticesState } from './domain/notices.ts';
import { ProfileStore, type ProfilesState } from './domain/profiles.ts';
import { isFinished, jobsOfGame, type QueueJob } from './domain/queue-job.ts';
import { InstallQueue } from './domain/queue.ts';
import { ServerLink } from './domain/server-link.ts';
import { SettingsStore, type Settings, type SystemNotices } from './domain/settings.ts';
import { StoreUpdater, type StoreInstaller, type UpdaterState } from './domain/updater.ts';
import { NewGames, SpaceWatch } from './domain/watchers.ts';
import type { FpkgInstallerAdapter, GameMounter } from './installer/types.ts';
import { languageFor, setLanguage, t, type Language } from './i18n/index.ts';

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
  /** Los avisos de la tienda. */
  notices: Notices;
  /** Busca los que han entrado en el servidor y avisa. */
  newGames: NewGames;
  /** Servidores que responden en la red local. */
  discover(): Promise<FoundServer[]>;
  delay(ms: number): Promise<void>;
  /** Los discos conectados. Vacío si la consola no los informa. */
  disks(): Disk[];
  /** Desinstala un juego y avisa de cómo ha ido. */
  uninstall(title: InstalledTitle): void;
  /** Cierra la tienda y abre un juego instalado. Si no se puede, avisa. */
  play(titleId: string): void;
  /** Por qué no se abrió el juego con el que se cerró la tienda, o null si se abrió. */
  launchFailure: string | null;
  /** Pone de acuerdo los favoritos de esta consola con los de la cuenta. */
  syncFavorites(profileId: string): void;
  diagnostics: Diagnostics;
  /** Versión del sistema, como «14.23», o null si la consola no la dice. */
  firmware: string | null;
  /** Nombre con el que la consola aparece en el panel del servidor. */
  deviceName: string;
  /** La de la tienda. */
  version: string;
}

export interface Environment {
  installer: FpkgInstallerAdapter;
  mounter: GameMounter;
  storeInstaller: StoreInstaller;
  installedSource: InstalledSource;
  launcher: TitleLauncher;
  deviceName: string;
  version: string;
  titleId: string;
}

/** Lo que se cuenta también con los avisos de la consola, que se ven fuera de la tienda. */
const SYSTEM_KINDS: Record<SystemNotices, readonly NoticeKind[]> = {
  all: ['installed', 'removed', 'failed'],
  failures: ['failed'],
  none: [],
};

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

/** Lo que la consola no dice va a null. */
function deviceInfo(): { language: string | null; model: string | null; firmware: string | null } {
  try {
    const { language, model, firmware } = DeviceInfo.get();
    return { language, model, firmware: firmwareOf(firmware) };
  } catch {
    return { language: null, model: null, firmware: null };
  }
}

/** El de la consola, si la tienda lo tiene. */
export const systemLanguage = (): Language => languageFor(deviceInfo().language);

/** Une la lógica con las API de ps5-react. Lo que varía entre entornos llega de fuera. */
export function createServices(environment: Environment): Services {
  const { installer, storeInstaller, installedSource, launcher } = environment;
  const { deviceName, version, titleId } = environment;
  const { model, firmware } = deviceInfo();
  const request: HttpRequest = (url, options) => Http.request(url, options);
  const settings = new SettingsStore(FileSystem);
  // Antes que ninguna pantalla: al cambiar el ajuste, se dibujan ya en el idioma nuevo.
  const applyLanguage = () => setLanguage(settings.state.language ?? systemLanguage());
  applyLanguage();
  settings.subscribe(applyLanguage);
  const installed = new InstalledGames(installedSource);
  const profiles = new ProfileStore(FileSystem);
  const downloader = new SystemDownloader((options) => Downloads.enqueue(options));
  const disks = () => listDisks(FileSystem);
  const applyLimit = () => attempt(() => Downloads.setRateLimit(settings.state.maxBytesPerSecond));
  applyLimit();
  settings.subscribe(applyLimit);
  // TODO(ps5): `setTimeout` no aparece en la documentación del runtime, aunque sí habla de
  // «temporizadores de JavaScript». Si faltara, se puede sustituir por `setInterval`.
  const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const clientOf = (profileId: string) => {
    const profile = profiles.find(profileId);
    const token = profiles.tokenOf(profileId);
    return profile && token !== null ? new ApiClient(request, profile.baseUrl, token) : null;
  };
  const notices = new Notices(FileSystem, delay);
  const announce = (notice: NoticeInput) => {
    notices.add(notice);
    if (!SYSTEM_KINDS[settings.state.systemNotices].includes(notice.kind)) return;
    attempt(() => Notifications.show(notice.title, notice.text));
  };
  const space = new SpaceWatch(disks, announce);
  const queue = new InstallQueue({
    files: FileSystem,
    installer,
    mounter: environment.mounter,
    downloader,
    connection: (profileId) => {
      const client = clientOf(profileId);
      return client && { baseUrl: client.baseUrl, headers: client.authHeaders };
    },
    gameFiles: async (profileId, gameId) => {
      const client = clientOf(profileId);
      if (client) return client.gameFiles(gameId);
      throw new AppError('NO_PROFILE', t`El servidor de este juego ya no está guardado.`);
    },
    freeBytes: (root) => disks().find((disk) => disk.root === root)?.free ?? null,
    disk: () => settings.state.disk,
    delay,
    live: () => settings.state.live,
    keepAwake: (enabled) => attempt(() => Power.keepAwake(enabled)),
    announce,
  });
  const countInstalled = () => queue.snapshot.filter(({ state }) => state === 'completed').length;
  let known = countInstalled();
  queue.subscribe(() => {
    const now = countInstalled();
    if (now > known) {
      space.check();
      void installed.refresh();
      void delay(SETTLE_MS).then(() => installed.refresh());
    }
    known = now;
  });
  const favorites = new FavoriteStore(FileSystem);
  const info = new InfoReader({ version, firmware, disks, installed });
  const link = new ServerLink(queue, delay, info, announce);
  return {
    request,
    profiles,
    queue,
    favorites,
    installed,
    settings,
    canInstallLive: installer.installLive !== undefined,
    link,
    notices,
    newGames: new NewGames(FileSystem, announce),
    discover: () => findServers((options) => LocalNetwork.broadcast(options)),
    delay,
    updater: new StoreUpdater({
      version,
      titleId,
      files: FileSystem,
      downloader,
      installer: storeInstaller,
      freeBytes: (path) => FileSystem.diskUsage(path).free,
      delay,
    }),
    disks,
    uninstall: (title) => {
      const { titleId } = title;
      const about = { title: title.title ?? titleId, titleId };
      installed.uninstall(title).then(
        () => {
          queue.forget(titleId);
          announce({ ...about, kind: 'removed', text: t`Desinstalado` });
        },
        (error: unknown) => announce({ ...about, kind: 'failed', text: toAppError(error).message }),
      );
    },
    play: (id) => {
      launcher.launch(id).catch((error: unknown) => {
        const title = installed.state.titles.get(id)?.title ?? id;
        announce({ kind: 'failed', title, text: toAppError(error).message, titleId: id });
      });
    },
    launchFailure: takeLaunchFailure(FileSystem),
    syncFavorites: (profileId) => {
      const client = clientOf(profileId);
      if (client) void favorites.sync(profileId, (changes) => client.favorites(changes));
    },
    diagnostics: new Diagnostics({
      ...{ version, model, firmware, request, files: FileSystem, disks, installed, delay },
      loader: () => launcher.isAvailable(),
      mounter: () => environment.mounter.version(),
    }),
    firmware,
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
  return useSyncExternalStore(profiles.subscribe, () => profiles.state);
}

const NONE: readonly string[] = [];

/** Favoritos del servidor en uso y la función para marcarlos. */
export function useFavorites(): { ids: readonly string[]; toggle: (gameId: string) => void } {
  const { favorites, syncFavorites } = useServices();
  const { activeId } = useProfiles();
  const all = useSyncExternalStore(favorites.subscribe, () => favorites.state);
  const toggle = useCallback(
    (gameId: string) => {
      if (activeId !== null && favorites.toggle(activeId, gameId)) syncFavorites(activeId);
    },
    [favorites, syncFavorites, activeId],
  );
  return { ids: (activeId === null ? null : all[activeId]) ?? NONE, toggle };
}

/** Solo vuelve a dibujar cuando cambia lo que se elige. */
export function useInstalled<T>(select: (state: InstalledState) => T): T {
  const { installed } = useServices();
  return useSyncExternalStore(installed.subscribe, () => select(installed.state));
}

export function useInstalledStatus(titleId: string | null): InstalledStatus | null {
  return useInstalled((state) => statusOf(state, titleId));
}

/** Los datos de un juego si está instalado. */
export function useInstalledTitle(titleId: string | null): InstalledTitle | null {
  return useInstalled(({ titles }) => titles.get(titleId ?? '') ?? null);
}

export function useSettings(): Settings {
  const { settings } = useServices();
  return useSyncExternalStore(settings.subscribe, () => settings.state);
}

/** Como `useInstalled`. */
export function useUpdater<T>(select: (state: UpdaterState) => T): T {
  const { updater } = useServices();
  return useSyncExternalStore(updater.subscribe, () => select(updater.state));
}

/** Como `useInstalled`. */
export function useNotices<T>(select: (state: NoticesState) => T): T {
  const { notices } = useServices();
  return useSyncExternalStore(notices.subscribe, () => select(notices.state));
}

/** Cambia con cada avance de la descarga, varias veces por segundo. */
export function useJobs(): QueueJob[] {
  const { queue } = useServices();
  return useSyncExternalStore(queue.subscribe, () => queue.snapshot);
}

/** Solo vuelve a dibujar cuando cambia alguna de este juego. */
export function useGameJobs(gameId: string, profileId: string): QueueJob[] {
  const { queue } = useServices();
  const read = useMemo(() => jobsOfGame(queue, gameId, profileId), [queue, gameId, profileId]);
  return useSyncExternalStore(queue.subscribe, read);
}

/** Cuántas descargas no han terminado. */
export function usePendingJobs(): number {
  const { queue } = useServices();
  return useSyncExternalStore(
    queue.subscribe,
    () => queue.snapshot.filter((job) => !isFinished(job)).length,
  );
}
