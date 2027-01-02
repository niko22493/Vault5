import { t } from '../i18n/index.ts';
/** Los discos de la consola en los que se puede guardar una descarga. */
export interface Disk {
  /** Carpeta en la que está montado. */
  root: string;
  label: string;
  total: number;
  free: number;
}

export interface DiskSystem {
  mounts(): { path: string }[];
  /** Rechaza si la ruta no existe. */
  diskUsage(path: string): { total: number; free: number };
}

/** Con menos, un juego grande ya no cabe. */
export const LOW_SPACE_BYTES = 20_000_000_000;

export const INTERNAL_DISK = '/data';
/** Los únicos sitios desde los que `Packages.install` admite paquetes. */
const ROOT = '/(?:data|mnt/(?:usb|ext)\\d)';
const DISK = new RegExp(`^${ROOT}$`);
const DOWNLOADS = '/vault5/packages';
const DESTINATION = new RegExp(`^(${ROOT})${DOWNLOADS}/[\\w-]+(?:\\.pkg)?$`);

export const isDisk = (root: unknown): root is string =>
  typeof root === 'string' && DISK.test(root);

export const downloadsDir = (root: string): string => root + DOWNLOADS;

/** Disco de una descarga, o null si no es un sitio en el que la tienda guarde nada. */
export const diskOf = (destination: string): string | null =>
  DESTINATION.exec(destination)?.[1] ?? null;

export function diskLabel(root: string): string {
  if (root === INTERNAL_DISK) return t`Almacenamiento interno`;
  const number = Number(root.slice(-1)) + 1;
  const name = root.startsWith('/mnt/usb') ? t`Disco USB` : t`Almacenamiento ampliado`;
  return number === 1 ? name : `${name} ${number}`;
}

/**
 * Los discos conectados, con el interno primero.
 *
 * TODO(ps5): comprobar en una consola que los externos aparecen en `mounts()` con estas rutas.
 */
export function listDisks(system: DiskSystem): Disk[] {
  let external: string[] = [];
  try {
    external = system
      .mounts()
      .map(({ path }) => path)
      .filter((path) => isDisk(path) && path !== INTERNAL_DISK);
  } catch {
    // Sin permiso para verlos queda el interno.
  }
  return [INTERNAL_DISK, ...[...new Set(external)].sort()].flatMap((root) => {
    try {
      const { total, free } = system.diskUsage(root);
      return total > 0 ? [{ root, label: diskLabel(root), total, free }] : [];
    } catch {
      return [];
    }
  });
}
