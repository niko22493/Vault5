import { api } from '../api.js';
import { card, cards, h } from '../dom.js';
import { countGames, size } from '../format.js';
import { t } from '../i18n.js';
import { addonName } from './addons.js';

/** Un nombre, su valor y una barra que lo compara con el mayor. */
export const measure = (title, detail, value, max) =>
  h(
    'div',
    {},
    h('p', { class: 'measure' }, title, h('span', {}, detail)),
    h('progress', { max, value, 'aria-hidden': 'true' }),
  );

const countAddons = (count) =>
  count === 1 ? t`1 actualización o DLC` : t`${count} actualizaciones y DLC`;

const duplicateFile = (file) =>
  h(
    'li',
    {},
    h(
      file.gameId === null ? 'span' : 'a',
      { href: file.gameId === null ? null : `#juego/${file.gameId}` },
      file.sourceName,
    ),
    `, ${size(file.sizeBytes)}`,
    h('span', { class: 'path hint' }, file.path),
  );

const duplicateName = ([{ kind, title, version }]) =>
  kind === 'update'
    ? `${title}: ${addonName({ kind, title, version })}`
    : kind === 'dlc'
      ? addonName({ kind, title })
      : title;

export async function statsView() {
  const { sources: origins, duplicates, installed } = await api('GET', '/stats');
  const total = origins.reduce((sum, { sizeBytes }) => sum + sizeBytes, 0);
  const largest = Math.max(1, ...origins.map(({ sizeBytes }) => sizeBytes));
  return [
    h('div', { class: 'bar' }, h('h2', {}, t`Estadísticas`, h('small', {}, size(total)))),
    h(
      'section',
      { class: 'section' },
      h('h3', {}, t`Espacio por origen`),
      origins.length === 0
        ? h('p', { class: 'hint' }, t`Todavía no hay ningún origen.`)
        : h(
            'div',
            { class: 'measures' },
            origins.map(({ name, games, addons, sizeBytes }) =>
              measure(
                h('strong', {}, name),
                [
                  countGames(games),
                  ...(addons === 0 ? [] : [countAddons(addons)]),
                  size(sizeBytes),
                ].join(', '),
                sizeBytes,
                largest,
              ),
            ),
          ),
    ),
    h(
      'section',
      { class: 'section' },
      h('h3', {}, t`Lo más instalado`),
      installed.length === 0
        ? h(
            'p',
            { class: 'hint' },
            t`Aquí saldrán los juegos que se instalen en las consolas a partir de ahora.`,
          )
        : h(
            'div',
            { class: 'measures' },
            installed.map(({ id, title, installs }) =>
              measure(
                h('a', { href: `#juego/${id}` }, title),
                installs === 1 ? t`1 instalación` : t`${installs} instalaciones`,
                installs,
                installed[0].installs,
              ),
            ),
          ),
    ),
    h(
      'section',
      { class: 'section' },
      h('h3', {}, t`Duplicados`),
      h(
        'p',
        { class: 'hint' },
        duplicates.length === 0
          ? t`No hay ningún juego ni ninguna actualización repetidos.`
          : t`Ficheros con el mismo ID, título o versión. Vault5 no borra nada: si alguno sobra, bórralo en su origen.`,
      ),
      cards(
        duplicates.map((group) =>
          card(duplicateName(group), h('ul', { class: 'copies' }, group.map(duplicateFile))),
        ),
      ),
    ),
  ];
}
