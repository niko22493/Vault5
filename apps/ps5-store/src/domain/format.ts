/** Formatos sin `Intl` ni `Date`, que no están garantizados en la consola. */
import { language, msg, t, tr } from '../i18n/index.ts';

const MONTHS = msg`ene feb mar abr may jun jul ago sep oct nov dic`;

export function formatBytes(bytes: number | null): string {
  if (bytes === null) return t`Desconocido`;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  const digits = unit >= 3 && value < 100 ? 1 : 0;
  const number = value.toFixed(digits).replace(/\.0$/, '');
  return `${language() === 'en' ? number : number.replace('.', ',')} ${units[unit]}`;
}

/** 2105 pasa a «2.105», «2,105» en inglés y «2 105» en francés. */
export function formatCount(count: number): string {
  const separator = { en: ',', fr: ' ' }[language() as string] ?? '.';
  return String(count).replace(/\B(?=(\d{3})+$)/g, separator);
}

export const plural = (count: number, one: string, many: string): string =>
  `${formatCount(count)} ${count === 1 ? one : many}`;

export function formatDate(iso: string): string {
  const [, year, month, day] = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) ?? [];
  const name = tr(MONTHS).split(' ')[Number(month) - 1];
  return name === undefined ? t`Desconocida` : `${Number(day)} ${name} ${year}`;
}

/** Cuánto hace de algo, en milisegundos desde 1970. */
export function formatAgo(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return t`Ahora mismo`;
  if (minutes < 60) return t`Hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t`Hace ${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? t`Hace un día` : t`Hace ${days} días`;
}

export function formatRemaining(bytes: number, bytesPerSecond: number): string | null {
  if (bytesPerSecond <= 0) return null;
  const seconds = Math.ceil(bytes / bytesPerSecond);
  if (seconds < 60) return t`menos de un minuto`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** «1:05», para el tiempo de un vídeo. */
export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function formatPercent(fraction: number): string {
  const percent = Math.floor(Math.min(1, Math.max(0, fraction)) * 100);
  return ['en', 'it', 'pt'].includes(language()) ? `${percent}%` : `${percent} %`;
}
