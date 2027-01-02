import { h } from './dom.js';
import { t } from './i18n.js';

export const INTEGRITY = {
  unverified: [t`Sin verificar`, ''],
  verified: [t`Verificado`, 'good'],
  mismatch: [t`El hash no coincide`, 'bad'],
};

export const PLATFORMS = [
  ['ps5', 'PS5'],
  ['ps4', 'PS4'],
];

export const SORTS = [
  ['title', t`Por título`],
  ['recent', t`Más recientes`],
  ['score', t`Mejor valorados`],
  ['size', t`Más grandes`],
];

/** Los juegos que no son un paquete los monta ShadowMount+ en la consola. */
export const FORMATS = { image: t`Imagen de disco`, folder: t`Carpeta` };

export const AGES = [3, 7, 12, 16, 18];

export const platformName = (platform) => new Map(PLATFORMS).get(platform);

/** Si la imagen encaja casi entera, llena el hueco; si no, se ve completa y con márgenes. */
const fillsCover = (ratio) => ratio !== null && ratio > 0.83 && ratio < 1.03;

/** Como la caja del juego: la franja de la consola arriba y la carátula debajo. */
export const cover = (game) =>
  h(
    'span',
    { class: `cover ${game.platform}` },
    h(
      'span',
      { class: 'band' },
      h('img', { src: `/admin/${game.platform}.svg`, alt: platformName(game.platform) }),
    ),
    game.coverPath
      ? h('img', {
          class: fillsCover(game.coverRatio) ? 'fill' : '',
          src: game.coverPath,
          alt: '',
          loading: 'lazy',
        })
      : h('span', { class: 'untitled' }, game.title),
  );

/** Si el fichero sigue en su origen y coincide con su hash. */
export const fileState = ({ missing, integrity }) =>
  missing
    ? h('span', { class: 'bad' }, t`No está en el origen`)
    : h('span', { class: INTEGRITY[integrity][1] }, INTEGRITY[integrity][0]);

export const STORE_NOTICE = t`La información viene de PlayStation Store. Para buscarla, este servidor le envía el ID y el título de cada juego.`;
