import { api } from '../api.js';
import { closeDialog, field, form, h, openDialog, select, toast } from '../dom.js';
import { countGames } from '../format.js';
import { AGES } from '../games.js';
import { t } from '../i18n.js';

const AS_IS = ['', t`Sin cambios`];

/** Una fila con qué hacer en cada colección o en cada cuenta. `data-id` dice cuál es. */
const choices = (title, hint, items, kind, options) =>
  h(
    'fieldset',
    { class: 'stack' },
    h('legend', {}, title),
    hint && h('p', { class: 'hint' }, hint),
    items.length === 0
      ? null
      : h(
          'div',
          { class: 'pair' },
          items.map(({ id, name }) => select(name, `${kind}:${id}`, [AS_IS, ...options], '')),
        ),
  );

/** Los elegidos de un grupo de `choices` con cierto valor. */
const chosen = (data, kind, value) =>
  [...data]
    .filter(([name, current]) => name.startsWith(`${kind}:`) && current === value)
    .map(([name]) => name.slice(kind.length + 1));

/** Cambia a la vez lo que tienen en común varios juegos. */
export async function editGames(ids, onSaved) {
  const [genres, collections, users] = await Promise.all([
    api('GET', '/genres'),
    api('GET', '/collections'),
    api('GET', '/users'),
  ]);
  const manual = collections.filter(({ rules }) => !rules);
  const limited = users
    .filter(({ role }) => role === 'user')
    .map(({ id, username }) => ({ id, name: username }));
  openDialog(
    t`Editar ${countGames(ids.length)}`,
    form(
      t`Guardar cambios`,
      async (data) => {
        const minAge = data.get('minAge');
        const changes = {
          ...(minAge === '' ? {} : { minAge: minAge === 'none' ? null : Number(minAge) }),
          addGenres: data
            .get('addGenres')
            .split(',')
            .map((name) => name.trim())
            .filter(Boolean),
          removeGenres: data.getAll('removeGenres'),
          addTo: chosen(data, 'collection', 'add'),
          removeFrom: chosen(data, 'collection', 'remove'),
          hideFrom: chosen(data, 'user', 'hide'),
          showTo: chosen(data, 'user', 'show'),
        };
        if (Object.values(changes).every((value) => Array.isArray(value) && value.length === 0)) {
          throw new Error(t`Elige al menos un cambio.`);
        }
        const { changed } = await api('PATCH', '/games', { ids, ...changes });
        closeDialog();
        toast(t`Cambios guardados en ${countGames(changed)}`);
        await onSaved();
      },
      field(t`Añadir géneros`, 'addGenres', {}, t`Separados por comas.`),
      genres.length === 0
        ? null
        : h(
            'div',
            { class: 'stack' },
            h('span', {}, t`Quitar géneros`),
            h(
              'div',
              { class: 'checklist' },
              genres.map(({ name }) =>
                h(
                  'label',
                  { class: 'check' },
                  h('input', { type: 'checkbox', name: 'removeGenres', value: name }),
                  name,
                ),
              ),
            ),
          ),
      select(
        t`Edad recomendada`,
        'minAge',
        [
          AS_IS,
          ['none', t`Sin indicar`],
          ...AGES.map((age) => [String(age), t`Desde ${age} años`]),
        ],
        '',
      ),
      choices(
        t`Colecciones`,
        manual.length === 0 ? t`No hay ninguna hecha a mano.` : null,
        manual,
        'collection',
        [
          ['add', t`Añadir`],
          ['remove', t`Quitar`],
        ],
      ),
      choices(
        t`Quién puede verlos`,
        limited.length === 0
          ? t`Los administradores lo ven todo. Para ocultar juegos a alguien, añade antes su cuenta como usuario.`
          : t`Los administradores lo ven todo, y el límite de edad de cada cuenta se sigue aplicando.`,
        limited,
        'user',
        [
          ['hide', t`Ocultar`],
          ['show', t`Mostrar`],
        ],
      ),
    ),
  );
}
