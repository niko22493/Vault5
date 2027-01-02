import { api } from '../api.js';
import {
  button,
  card,
  cards,
  closeDialog,
  field,
  form,
  h,
  openDialog,
  select,
  toast,
} from '../dom.js';
import { size } from '../format.js';
import { fileState } from '../games.js';
import { t } from '../i18n.js';
import { render } from '../navigation.js';
import { gamePicker } from '../pickers.js';
import { addPackage } from './add.js';

export const ADDON_KINDS = [
  ['update', t`Actualización`],
  ['dlc', 'DLC'],
];

export const addonName = (addon) =>
  addon.kind === 'update'
    ? t`Actualización ${addon.version ?? t`sin versión`}`
    : `DLC: ${addon.title}`;

const addonCard = (addon) =>
  card(
    addonName(addon),
    [
      h('p', { class: 'facts' }, h('span', {}, size(addon.sizeBytes)), fileState(addon)),
      h('p', { class: 'path' }, addon.path),
    ],
    addon.missing
      ? null
      : button(t`Verificar`, async () => {
          await api('POST', `/addons/${addon.id}/verify`);
          toast(t`Verificación en marcha. Síguela en Trabajos.`);
        }),
    button(t`Editar`, () => editAddon(addon)),
    button(
      t`Quitar`,
      async () => {
        if (!confirm(t`¿Quitar «${addonName(addon)}»? El fichero no se borra.`)) return;
        await api('DELETE', `/addons/${addon.id}`);
        await render();
      },
      'danger',
    ),
  );

export const addonsSection = (game) =>
  h(
    'section',
    { class: 'section' },
    h(
      'div',
      { class: 'row' },
      h('h3', {}, t`Actualizaciones y DLC`),
      button(t`Añadir paquete`, () => addPackage(game)),
    ),
    game.addons.length === 0
      ? h(
          'p',
          { class: 'hint' },
          t`Al escanear un origen se asocian solos los paquetes con el mismo ID. También puedes añadirlos a mano.`,
        )
      : cards(game.addons.map(addonCard)),
  );

function editAddon(addon) {
  openDialog(
    addonName(addon),
    form(
      t`Guardar cambios`,
      async (data) => {
        await api('PATCH', `/addons/${addon.id}`, {
          kind: data.get('kind'),
          title: data.get('title'),
          version: data.get('version'),
          sha256: data.get('sha256'),
          ...(data.get('gameId') ? { gameId: data.get('gameId') } : {}),
        });
        closeDialog();
        toast(t`Cambios guardados`);
        await render();
      },
      select(t`Tipo`, 'kind', ADDON_KINDS, addon.kind),
      field(t`Título`, 'title', { value: addon.title, required: true, maxlength: 200 }),
      field(t`Versión`, 'version', { value: addon.version, maxlength: 20 }),
      field(t`SHA-256 de referencia`, 'sha256', {
        value: addon.sha256,
        pattern: '[0-9a-fA-F]{64}',
      }),
      addon.gameId === null ? gamePicker(t`Juego al que pertenece`) : null,
    ),
    addon.gameId === null
      ? null
      : button(t`Separar de este juego`, async () => {
          await api('PATCH', `/addons/${addon.id}`, { gameId: null });
          closeDialog();
          toast(t`Separado. Lo encontrarás en la Biblioteca, entre los paquetes sin juego.`);
          await render();
        }),
  );
}

export function convertGame(game) {
  openDialog(
    t`Asociar a otro juego`,
    h(
      'p',
      { class: 'hint' },
      t`«${game.title}» dejará de aparecer como juego y se instalará desde la ficha del que elijas. Se pierden su carátula y sus datos.`,
    ),
    form(
      t`Asociar`,
      async (data) => {
        const gameId = data.get('gameId');
        await api('POST', `/games/${game.id}/convert`, { gameId, kind: data.get('kind') });
        closeDialog();
        window.location.hash = `juego/${gameId}`;
      },
      select(t`Tipo`, 'kind', ADDON_KINDS, 'update'),
      gamePicker(t`Juego al que pertenece`, game.id),
    ),
  );
}

export async function looseView() {
  const loose = await api('GET', '/addons');
  return [
    h('div', { class: 'bar' }, h('h2', {}, t`Paquetes sin juego`)),
    h(
      'p',
      { class: 'hint' },
      t`Son actualizaciones y DLC de juegos que no están en la biblioteca, o cuyo ID no coincide. Pulsa Editar para elegir el juego.`,
    ),
    loose.length === 0
      ? h('p', { class: 'empty' }, t`No queda ninguno.`)
      : cards(loose.map(addonCard)),
  ];
}
