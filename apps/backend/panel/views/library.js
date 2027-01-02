import { api } from '../api.js';
import { button, closeDialog, form, h, openDialog, toast } from '../dom.js';
import { countGames, size } from '../format.js';
import { cover, INTEGRITY, PLATFORMS, SORTS, STORE_NOTICE } from '../games.js';
import { t } from '../i18n.js';
import { render } from '../navigation.js';
import { state } from '../state.js';
import { addGame } from './add.js';
import { editGames } from './bulk.js';
import { loadSources } from './sources.js';

const catalog = { q: '', platform: '', genre: '', sort: 'title', page: 1 };

/** Identificadores de los juegos elegidos para editarlos a la vez, o null si no se está eligiendo. */
let selection = null;

/** Al elegir, la tarjeta es una casilla en vez de un enlace. */
const gameCard = (game, onPick) =>
  h(
    selection ? 'label' : 'a',
    selection ? { class: 'game pick' } : { class: 'game', href: `#juego/${game.id}` },
    selection &&
      h('input', {
        ...{ type: 'checkbox', name: `elegir-${game.id}`, checked: selection.has(game.id) },
        'aria-label': game.title,
        onchange: ({ target }) => onPick(game.id, target.checked),
      }),
    cover(game),
    h('small', {}, game.genres[0] ?? t`Sin género`),
    game.title,
    h(
      'small',
      {},
      game.score === null ? null : h('span', { class: 'score' }, game.score),
      size(game.sizeBytes),
      game.missing
        ? h('span', { class: 'bad' }, t`No está en el origen`)
        : game.integrity === 'mismatch'
          ? h('span', { class: 'bad' }, INTEGRITY.mismatch[0])
          : null,
    ),
  );

/** Las consolas dejan de verlos, pero su ficha se conserva por si el fichero vuelve. */
function missingNotice(titles) {
  if (titles.length === 0) return null;
  const one = titles.length === 1;
  return h(
    'div',
    { class: 'notice row' },
    h(
      'p',
      {},
      one
        ? t`«${titles[0]}» ya no está en su origen. Las consolas no lo ven, y volverá solo si el fichero reaparece.`
        : t`${titles.length} paquetes ya no están en su origen. Las consolas no los ven, y volverán solos si los ficheros reaparecen.`,
    ),
    button(one ? t`Quitar` : t`Quitar todos`, async () => {
      const shown = titles.slice(0, 10).join('\n');
      const rest = titles.length > 10 ? t`\ny ${titles.length - 10} más` : '';
      const question = t`Se borrarán del catálogo su ficha y sus imágenes. ¿Quitar?`;
      if (!confirm(`${question}\n\n${shown}${rest}`)) return;
      await api('DELETE', '/missing');
      await render();
    }),
  );
}

function select(value) {
  selection = value;
  return render();
}

/** Cuántos hay elegidos y qué hacer con ellos. `search` son los filtros de la biblioteca. */
function selectionBar(total, search) {
  const count = h('strong', { role: 'status' });
  const edit = button(t`Editar`, () => editGames([...selection], () => select(null)), 'primary');
  const all = button(t`Elegir los ${total}`, async () => {
    const { ids } = await api('GET', `/games/ids?${search}`);
    await select(new Set([...selection, ...ids]));
  });
  const update = () => {
    count.textContent =
      selection.size === 1 ? t`1 juego elegido` : t`${selection.size} juegos elegidos`;
    edit.disabled = selection.size === 0;
  };
  const pick = (id, isChosen) => {
    if (isChosen) selection.add(id);
    else selection.delete(id);
    update();
  };
  update();
  const element = h(
    'div',
    { class: 'selection row', role: 'group', 'aria-label': t`Juegos elegidos` },
    count,
    total > 1 ? all : null,
    button(t`Cancelar`, () => select(null)),
    edit,
  );
  return { element, pick };
}

export async function gamesView() {
  const query = new URLSearchParams(Object.entries(catalog).filter(([, value]) => value !== ''));
  const search = query.toString();
  query.set('pageSize', 48);
  const [page, genres, info, loose, missing] = await Promise.all([
    api('GET', `/games?${query}`),
    api('GET', '/genres'),
    api('GET', '/info'),
    api('GET', '/addons'),
    api('GET', '/missing'),
    loadSources(),
  ]);
  const change = (event) => {
    catalog[event.target.name] = event.target.value;
    catalog.page = 1;
    render();
  };
  const filter = (label, name, options) =>
    h(
      'select',
      { name, 'aria-label': label, onchange: change },
      options.map(([value, text]) =>
        h('option', { value, selected: value === catalog[name] }, text),
      ),
    );
  const goTo = (number) => () => {
    catalog.page = number;
    window.scrollTo(0, 0);
    return render();
  };
  const filtered = catalog.q !== '' || catalog.platform !== '' || catalog.genre !== '';
  const empty = filtered
    ? t`Ningún juego coincide con los filtros.`
    : state.sources.length === 0
      ? t`La biblioteca está vacía. Empieza por añadir un origen en la pestaña Orígenes.`
      : t`La biblioteca está vacía. Escanea un origen o añade un juego por su ruta.`;
  const picker = selection && selectionBar(page.total, search);
  const previous = button(t`Anterior`, goTo(page.page - 1));
  const next = button(t`Siguiente`, goTo(page.page + 1));
  previous.disabled = page.page <= 1;
  next.disabled = page.page >= page.totalPages;
  return [
    h(
      'div',
      { class: 'bar' },
      h('h2', {}, t`Biblioteca`, h('small', {}, countGames(page.total))),
      h('input', {
        type: 'search',
        name: 'q',
        'aria-label': t`Buscar juegos`,
        placeholder: t`Título o ID`,
        value: catalog.q,
        onchange: change,
      }),
      filter(t`Plataforma`, 'platform', [['', t`PS5 y PS4`], ...PLATFORMS]),
      genres.length === 0
        ? null
        : filter(t`Género`, 'genre', [
            ['', t`Todos los géneros`],
            ...genres.map(({ name, count }) => [name, `${name} (${count})`]),
          ]),
      filter(t`Orden`, 'sort', SORTS),
      info.mode !== 'off' && info.missing > 0
        ? button(t`Buscar fichas`, () => findAllInfo(info))
        : null,
      page.total > 0 && !selection ? button(t`Elegir varios`, () => select(new Set())) : null,
      state.sources.length > 0 ? button(t`Añadir juego`, addGame, 'primary') : null,
    ),
    missingNotice(missing),
    loose.length === 0
      ? null
      : h(
          'a',
          { class: 'notice', href: '#sueltos' },
          loose.length === 1
            ? t`Hay 1 actualización o DLC sin juego. Elige de cuál es.`
            : t`Hay ${loose.length} actualizaciones o DLC sin juego. Elige de cuál es cada uno.`,
        ),
    page.items.length === 0
      ? h('p', { class: 'empty' }, empty)
      : h(
          'div',
          { class: 'games' },
          page.items.map((game) => gameCard(game, picker?.pick)),
        ),
    page.totalPages > 1
      ? h(
          'div',
          { class: 'row pages' },
          previous,
          t`Página ${page.page} de ${page.totalPages}`,
          next,
        )
      : null,
    picker?.element,
  ];
}

/** Los títulos salen de la red local, así que siempre se avisa antes de buscar. */
function findAllInfo({ pending, missing }) {
  const failed = Math.max(0, missing - pending);
  openDialog(
    t`Buscar fichas`,
    h(
      'p',
      {},
      t`Se completarán la descripción, los géneros, la nota, las capturas y el tráiler de los juegos sin ficha. ${STORE_NOTICE}`,
    ),
    form(
      t`Buscar fichas`,
      async (data) => {
        await api('POST', '/info', { retry: pending === 0 || data.has('retry') });
        closeDialog();
        toast(t`Búsqueda en marcha. Síguela en Trabajos.`);
      },
      pending > 0 && failed > 0
        ? h(
            'label',
            { class: 'check' },
            h('input', { type: 'checkbox', name: 'retry' }),
            t`Volver a probar con los ${failed} que no se encontraron`,
          )
        : null,
    ),
  );
}
