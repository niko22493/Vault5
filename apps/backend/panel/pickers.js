import { api } from './api.js';
import { h, toast } from './dom.js';
import { t } from './i18n.js';

/** Buscador de juegos para elegir uno. Devuelve un campo de formulario con su identificador. */
export function gamePicker(label, except = null) {
  const results = h('select', { name: 'gameId', size: 6, required: true });
  const find = async (text) => {
    const { items } = await api('GET', `/games?pageSize=50&q=${encodeURIComponent(text)}`);
    results.replaceChildren(
      ...items
        .filter(({ id }) => id !== except)
        .map(({ id, title, titleId }) =>
          h('option', { value: id }, titleId === null ? title : `${title} (${titleId})`),
        ),
    );
  };
  let timer;
  const search = h('input', {
    type: 'search',
    placeholder: t`Título o ID`,
    'aria-label': t`Buscar el juego`,
    oninput: (event) => {
      window.clearTimeout(timer);
      timer = setTimeout(
        () => find(event.target.value).catch((error) => toast(error.message)),
        250,
      );
    },
  });
  find('').catch((error) => toast(error.message));
  return h('div', { class: 'stack' }, h('label', {}, label, search), results);
}

/** Casillas para elegir juegos, con buscador. `chosen` cambia al marcarlas. */
export function gameChecklist(label, chosen) {
  const results = h('div', { class: 'checklist' });
  const toggle = (id) => (event) => {
    if (event.target.checked) chosen.add(id);
    else chosen.delete(id);
  };
  const find = async (text) => {
    const query = new URLSearchParams({ pageSize: 100, q: text });
    // Sin buscar nada, primero los que ya están elegidos.
    const picked =
      text === '' && chosen.size > 0
        ? (await api('GET', `/games?pageSize=100&ids=${[...chosen].slice(0, 100).join(',')}`)).items
        : [];
    const { items, total } = await api('GET', `/games?${query}`);
    const shown = [...new Map([...picked, ...items].map((game) => [game.id, game])).values()];
    results.replaceChildren(
      ...shown.map(({ id, title }) =>
        h(
          'label',
          { class: 'check' },
          h('input', { type: 'checkbox', checked: chosen.has(id), onchange: toggle(id) }),
          title,
        ),
      ),
      ...(shown.length === 0 ? [h('p', { class: 'hint' }, t`Ningún juego coincide.`)] : []),
      ...(total > items.length ? [h('p', { class: 'hint' }, t`Busca para ver los demás.`)] : []),
    );
  };
  let timer;
  const search = h('input', {
    type: 'search',
    placeholder: t`Título o ID`,
    oninput: (event) => {
      window.clearTimeout(timer);
      timer = setTimeout(
        () => find(event.target.value).catch((error) => toast(error.message)),
        250,
      );
    },
  });
  find('').catch((error) => toast(error.message));
  return h('div', { class: 'stack' }, h('label', {}, label, search), results);
}
