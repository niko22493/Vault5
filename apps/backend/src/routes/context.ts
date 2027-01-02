import type { Authenticator, LoginRequests } from '../auth.ts';
import type { Backups } from '../backups.ts';
import type { Config } from '../config.ts';
import type { ConsoleHub } from '../consoles.ts';
import type { SecretBox } from '../crypto.ts';
import type { InfoFinder } from '../info-finder.ts';
import type { Language } from '../i18n.ts';
import type { JobQueue } from '../jobs.ts';
import type { Library } from '../library.ts';
import type { Notifier } from '../notifier.ts';
import type { ScanSchedule } from '../scan-schedule.ts';
import type { StoreMedia } from '../store-media.ts';
import type { StoreUpdates } from '../store-update.ts';
import type { Store } from '../store.ts';
import { createFinders } from './finders.ts';
import { Links } from './links.ts';
import { createViews } from './views.ts';

/** Lo que comparten todas las rutas. */
export interface Services {
  config: Config;
  box: SecretBox;
  store: Store;
  library: Library;
  info: InfoFinder;
  jobs: JobQueue;
  auth: Authenticator;
  loginRequests: LoginRequests;
  consoles: ConsoleHub;
  storeMedia: StoreMedia;
  /** Si se guarda en el servidor lo de PlayStation Store. */
  savesMedia: () => boolean;
  schedule: ScanSchedule;
  backups: Backups;
  notifier: Notifier;
  /** null si están desactivadas. */
  updates: StoreUpdates | null;
  hash: (password: string) => string;
  /** null hasta que alguien lo elige o entra en el panel. */
  savedLanguage: () => Language | null;
  applyLanguage: () => void;
}

export type Context = Services & ReturnType<typeof createViews> & ReturnType<typeof createFinders>;

export const createContext = (services: Services): Context => ({
  ...services,
  ...createViews(services.store, new Links(services.box)),
  ...createFinders(services.store, services.auth),
});
