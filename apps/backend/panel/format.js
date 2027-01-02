import { language, t } from './i18n.js';

export function size(bytes) {
  if (bytes === null) return t`Desconocido`;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const unit = Math.min(units.length - 1, Math.floor(Math.log10(Math.max(bytes, 1)) / 3));
  const format = new Intl.NumberFormat(language, { maximumFractionDigits: unit < 2 ? 0 : 1 });
  return `${format.format(bytes / 1000 ** unit)} ${units[unit]}`;
}

export const date = (iso) =>
  iso === null
    ? t`Nunca`
    : new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(iso),
      );

/** Como `compareVersions` del servidor: «10.40» va después de «9.60». */
export const isNewer = (a, b) => {
  const [left, right] = [a, b].map((version) => version.split('.').map(Number));
  return left[0] === right[0] ? left[1] > right[1] : left[0] > right[0];
};

export const countGames = (count) => (count === 1 ? t`1 juego` : t`${count} juegos`);
