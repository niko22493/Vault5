/** El catálogo y todo lo que se guarda, en SQLite. Cada parte tiene su fichero en `store/`. */
import type { SecretBox } from './crypto.ts';
import { Database } from './store/database.ts';
import { UserStore } from './store/users.ts';
import { SettingStore } from './store/settings.ts';
import { SourceStore } from './store/sources.ts';
import { GameStore } from './store/games.ts';
import { FileStore } from './store/files.ts';
import { CollectionStore } from './store/collections.ts';
import { AddonStore } from './store/addons.ts';
import { MediaStore } from './store/media.ts';
import { DeviceStore } from './store/devices.ts';
import { ActivityStore } from './store/activity.ts';

export { MIGRATIONS } from './store/migrations.ts';
export { viewerOf } from './store/users.ts';
export type { UserRole, User, Viewer } from './store/users.ts';
export type { Source } from './store/sources.ts';
export type { GameTraits, Game, NewGame, GameChanges, GameQuery } from './store/games.ts';
export type { PackageFile, StoredFile } from './store/files.ts';
export type { Collection, CollectionRules } from './store/collections.ts';
export { newestVersion } from './store/addons.ts';
export type { StoredAddon, NewAddon, AddonChanges } from './store/addons.ts';
export type {
  ImageOrigin,
  MediaKind,
  ImageData,
  StoredImage,
  RemoteImage,
  Trailer,
  MediaRef,
} from './store/media.ts';
export type { Device, ConsoleReport } from './store/devices.ts';

export class Store {
  readonly users: UserStore;
  readonly settings: SettingStore;
  readonly sources: SourceStore;
  readonly games: GameStore;
  readonly files: FileStore;
  readonly collections: CollectionStore;
  readonly addons: AddonStore;
  readonly media: MediaStore;
  readonly devices: DeviceStore;
  readonly activity: ActivityStore;
  private readonly db: Database;

  constructor(file: string, box: SecretBox) {
    this.db = new Database(file);
    this.users = new UserStore(this.db);
    this.settings = new SettingStore(this.db);
    this.sources = new SourceStore(this.db, box);
    this.games = new GameStore(this.db);
    this.files = new FileStore(this.db);
    this.collections = new CollectionStore(this.db);
    this.addons = new AddonStore(this.db);
    this.media = new MediaStore(this.db);
    this.devices = new DeviceStore(this.db, this.users);
    this.activity = new ActivityStore(this.db);
  }

  close(): void {
    this.db.close();
  }

  /** Copia coherente en otro fichero, sin parar el servidor. */
  copyTo(file: string): Promise<void> {
    return this.db.copyTo(file);
  }

  /** Como `Database.replaceWith`. */
  replaceWith(file: string, previous: string, afterwards: () => void): void {
    this.db.replaceWith(file, previous, afterwards);
  }

  /** Aplica todos los cambios o ninguno. */
  transaction<T>(work: () => T): T {
    return this.db.transaction(work);
  }
}
