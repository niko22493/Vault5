import { api } from '../api.js';
import {
  $,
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
import { countGames } from '../format.js';
import { AGES, platformName, PLATFORMS, SORTS } from '../games.js';
import { language, t } from '../i18n.js';
import { render } from '../navigation.js';
import { gameChecklist } from '../pickers.js';

export async function collectionsView() {
  const collections = await api('GET', '/collections');
  const ids = collections.map(({ id }) => id);
  const move = (index, step) => async () => {
    const [id] = ids.splice(index, 1);
    ids.splice(index + step, 0, id);
    await api('PUT', '/collections', { ids });
    await render();
  };
  return [
    h(
      'div',
      { class: 'bar' },
      h('h2', {}, t`Colecciones`),
      button(t`Crear colección`, () => editCollection(null), 'primary'),
    ),
    h(
      'p',
      { class: 'hint' },
      t`Cada colección es una fila de Descubrir en la consola, en este orden. Las vacías no se ven.`,
    ),
    collections.length === 0
      ? h(
          'p',
          { class: 'empty' },
          t`Todavía no hay ninguna. Crea la primera, por ejemplo «Para jugar en familia».`,
        )
      : cards(
          collections.map((collection, index) =>
            card(
              collection.name,
              [
                h('p', {}, countGames(collection.gameIds.length)),
                collection.rules
                  ? h('p', { class: 'hint' }, t`Automática: ${describeRules(collection.rules)}`)
                  : null,
              ].filter(Boolean),
              index > 0 ? button(t`Subir`, move(index, -1)) : null,
              index < ids.length - 1 ? button(t`Bajar`, move(index, 1)) : null,
              button(t`Editar`, () => editCollection(collection)),
              button(
                t`Eliminar`,
                async () => {
                  if (!confirm(t`¿Eliminar «${collection.name}»? Los juegos no se borran.`)) return;
                  await api('DELETE', `/collections/${collection.id}`);
                  await render();
                },
                'danger',
              ),
            ),
          ),
        ),
  ];
}

const NO_RULES = {
  ...{ platform: null, genres: [], minScore: null, fromYear: null, toYear: null },
  ...{ maxAge: null, addedDays: null, sort: 'title' },
};

/** «PS5, Rol o Aventura, nota de 80 o más». */
const describeRules = (rules) =>
  [
    rules.platform && platformName(rules.platform),
    rules.genres.length > 0 &&
      new Intl.ListFormat(language, { type: 'disjunction' }).format(rules.genres),
    rules.minScore && t`nota de ${rules.minScore} o más`,
    rules.fromYear && t`desde ${rules.fromYear}`,
    rules.toYear && t`hasta ${rules.toYear}`,
    rules.maxAge && t`hasta ${rules.maxAge} años`,
    rules.addedDays &&
      (rules.addedDays === 1
        ? t`añadidos en el último día`
        : t`añadidos en los últimos ${rules.addedDays} días`),
  ]
    .filter(Boolean)
    .join(', ');

/** Reglas de una colección automática, con los juegos que las cumplen ahora mismo. */
function rulesFields(rules, genres) {
  const result = h('p', { class: 'hint', role: 'status' });
  const number = (value) => value || '';
  const names = [...new Set([...rules.genres, ...genres.map(({ name }) => name)])];
  const element = h(
    'div',
    { class: 'stack' },
    h('p', { class: 'hint' }, t`Entran los juegos que cumplen todo lo que rellenes.`),
    h(
      'div',
      { class: 'pair' },
      select(t`Plataforma`, 'platform', [['', t`PS5 y PS4`], ...PLATFORMS], rules.platform ?? ''),
      field(t`Nota mínima`, 'minScore', {
        ...{ type: 'number', min: 1, max: 100, value: number(rules.minScore) },
      }),
      field(t`Desde el año`, 'fromYear', {
        ...{ type: 'number', min: 1950, max: 2100, value: number(rules.fromYear) },
      }),
      field(t`Hasta el año`, 'toYear', {
        ...{ type: 'number', min: 1950, max: 2100, value: number(rules.toYear) },
      }),
      select(
        t`Edad recomendada`,
        'maxAge',
        [['', t`Cualquiera`], ...AGES.map((age) => [String(age), t`Hasta ${age} años`])],
        String(rules.maxAge ?? ''),
      ),
      field(t`Añadidos en los últimos días`, 'addedDays', {
        ...{ type: 'number', min: 1, max: 3650, value: number(rules.addedDays) },
      }),
    ),
    names.length === 0
      ? null
      : h(
          'div',
          { class: 'stack' },
          h('span', {}, t`Géneros (basta con uno)`),
          h(
            'div',
            { class: 'checklist' },
            names.map((name) =>
              h(
                'label',
                { class: 'check' },
                h('input', {
                  ...{ type: 'checkbox', name: 'genre', value: name },
                  checked: rules.genres.includes(name),
                }),
                name,
              ),
            ),
          ),
        ),
    select(t`Orden`, 'sort', SORTS, rules.sort),
    result,
  );
  const preview = async () => {
    const current = rulesOf(new FormData(element.closest('form')));
    if (describeRules(current) === '') {
      result.textContent = t`Elige al menos una regla.`;
      return;
    }
    const { total, titles } = await api('POST', '/collections/preview', current);
    const more = total > titles.length ? '…' : '';
    result.textContent =
      total === 0 ? t`Ningún juego coincide.` : `${countGames(total)}: ${titles.join(', ')}${more}`;
  };
  let timer;
  const refresh = () => {
    window.clearTimeout(timer);
    timer = setTimeout(() => preview().catch((error) => (result.textContent = error.message)), 250);
  };
  element.addEventListener('input', refresh);
  return { element, refresh };
}

const rulesOf = (data) => {
  const number = (name) => Number(data.get(name)) || null;
  return {
    platform: data.get('platform') || null,
    genres: data.getAll('genre'),
    minScore: number('minScore'),
    fromYear: number('fromYear'),
    toYear: number('toYear'),
    maxAge: number('maxAge'),
    addedDays: number('addedDays'),
    sort: data.get('sort'),
  };
};

async function editCollection(collection) {
  const genres = await api('GET', '/genres');
  const chosen = new Set(collection?.rules ? [] : collection?.gameIds);
  const byHand = h('div', {}, gameChecklist(t`Juegos`, chosen));
  const rules = rulesFields(collection?.rules ?? NO_RULES, genres);
  const kind = select(
    t`Qué juegos tiene`,
    'kind',
    [
      ['manual', t`Los que yo elija`],
      ['automatic', t`Los que cumplan unas reglas`],
    ],
    collection?.rules ? 'automatic' : 'manual',
  );
  const show = () => {
    const automatic = $('select', kind).value === 'automatic';
    byHand.hidden = automatic;
    rules.element.hidden = !automatic;
    if (automatic) rules.refresh();
  };
  kind.addEventListener('change', show);
  openDialog(
    collection ? collection.name : t`Crear colección`,
    form(
      collection ? t`Guardar cambios` : t`Crear`,
      async (data) => {
        const body = {
          name: data.get('name'),
          ...(data.get('kind') === 'automatic'
            ? { rules: rulesOf(data) }
            : { gameIds: [...chosen], rules: null }),
        };
        if (collection) await api('PATCH', `/collections/${collection.id}`, body);
        else await api('POST', '/collections', body);
        closeDialog();
        toast(collection ? t`Cambios guardados` : t`Colección creada`);
        await render();
      },
      field(t`Nombre`, 'name', { value: collection?.name, required: true, maxlength: 60 }),
      kind,
      byHand,
      rules.element,
    ),
  );
  show();
}

/** A las automáticas no se añaden juegos: solo se dice en cuáles está. */
const automaticCollections = (game, collections) => {
  const names = collections
    .filter(({ rules, gameIds }) => rules && gameIds.includes(game.id))
    .map(({ name }) => name);
  return names.length === 0
    ? null
    : h('p', { class: 'hint' }, t`Cumple las reglas de: ${names.join(', ')}.`);
};

export const collectionsSection = (game, collections) =>
  h(
    'section',
    { class: 'section' },
    h('h3', {}, t`Colecciones`),
    automaticCollections(game, collections),
    collections.every(({ rules }) => rules)
      ? h(
          'p',
          { class: 'hint' },
          t`Agrupa juegos en filas propias de Descubrir desde la sección Colecciones.`,
        )
      : h(
          'div',
          { class: 'row' },
          collections
            .filter(({ rules }) => !rules)
            .map((collection) =>
              h(
                'label',
                { class: 'check' },
                h('input', {
                  type: 'checkbox',
                  checked: collection.gameIds.includes(game.id),
                  onchange: async (event) => {
                    const { target } = event;
                    target.disabled = true;
                    try {
                      // Se vuelve a leer: pudo cambiar en otra pestaña.
                      const all = await api('GET', '/collections');
                      const gameIds = new Set(all.find(({ id }) => id === collection.id)?.gameIds);
                      if (target.checked) gameIds.add(game.id);
                      else gameIds.delete(game.id);
                      await api('PATCH', `/collections/${collection.id}`, {
                        gameIds: [...gameIds],
                      });
                      toast(t`Cambios guardados`);
                    } catch (error) {
                      target.checked = !target.checked;
                      toast(error.message);
                    } finally {
                      target.disabled = false;
                    }
                  },
                }),
                collection.name,
              ),
            ),
        ),
  );
