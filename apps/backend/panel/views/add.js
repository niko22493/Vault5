import { api } from '../api.js';
import { $, button, closeDialog, field, form, h, openDialog, select, toast } from '../dom.js';
import { size } from '../format.js';
import { t } from '../i18n.js';
import { render } from '../navigation.js';
import { state } from '../state.js';
import { ADDON_KINDS } from './addons.js';
import { loadSources } from './sources.js';

/** Campos para elegir un fichero de un origen. */
function packageFields() {
  const path = h('input', { name: 'path', required: true });
  const browser = h('div', { class: 'browser', hidden: true });
  const sourceSelect = select(
    t`Origen`,
    'sourceId',
    state.sources.map((source) => [source.id, source.name]),
  );
  const browse = async (folder) => {
    const id = $('select', sourceSelect).value;
    const entries = await api('GET', `/sources/${id}/browse?path=${encodeURIComponent(folder)}`);
    const parent = folder.split('/').slice(0, -1).join('/');
    browser.hidden = false;
    const isGame = folder !== '' && entries.some(({ name }) => name.toLowerCase() === 'eboot.bin');
    browser.replaceChildren(
      ...(folder === '' ? [] : [button(t`Subir un nivel`, () => browse(parent))]),
      ...(isGame ? [button(t`Elegir esta carpeta`, () => (path.value = folder))] : []),
      ...entries
        .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name))
        .map((entry) =>
          entry.type === 'directory'
            ? button(`${entry.name}/`, () => browse(entry.path))
            : button(`${entry.name} (${size(entry.size)})`, () => (path.value = entry.path)),
        ),
    );
  };
  return [
    sourceSelect,
    h('label', {}, t`Ruta dentro del origen`, path),
    button(t`Explorar carpetas`, () => browse('')),
    browser,
  ];
}

export function addGame() {
  openDialog(
    t`Añadir juego`,
    form(
      t`Añadir`,
      async (data) => {
        const optional = ['title', 'sha256'].filter((key) => data.get(key));
        const game = await api('POST', '/games', {
          sourceId: data.get('sourceId'),
          path: data.get('path'),
          ...Object.fromEntries(optional.map((key) => [key, data.get(key)])),
        });
        closeDialog();
        toast(t`Juego añadido`);
        window.location.hash = `juego/${game.id}`;
      },
      ...packageFields(),
      field(t`Título`, 'title', {}, t`Si lo dejas vacío, se lee del paquete o del nombre.`),
      field(t`SHA-256 de referencia`, 'sha256', { pattern: '[0-9a-fA-F]{64}' }, t`Opcional.`),
    ),
  );
}

export async function addPackage(game) {
  await loadSources();
  openDialog(
    t`Añadir actualización o DLC`,
    form(
      t`Añadir`,
      async (data) => {
        await api('POST', `/games/${game.id}/addons`, {
          sourceId: data.get('sourceId'),
          path: data.get('path'),
          kind: data.get('kind') || null,
        });
        closeDialog();
        toast(t`Paquete añadido`);
        await render();
      },
      ...packageFields(),
      select(t`Tipo`, 'kind', [['', t`Detectar`], ...ADDON_KINDS], ''),
    ),
  );
}
