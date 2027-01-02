import { api } from '../api.js';
import {
  button,
  closeDialog,
  field,
  form,
  h,
  openDialog,
  pageForm,
  select,
  toast,
} from '../dom.js';
import { size } from '../format.js';
import {
  AGES,
  cover,
  fileState,
  FORMATS,
  platformName,
  PLATFORMS,
  STORE_NOTICE,
} from '../games.js';
import { t } from '../i18n.js';
import { render } from '../navigation.js';
import { state } from '../state.js';
import { addonsSection, convertGame } from './addons.js';
import { collectionsSection } from './collections.js';
import { installGame } from './install.js';

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

function findGameInfo(game) {
  openDialog(
    t`Buscar ficha`,
    h('p', { class: 'hint' }, STORE_NOTICE),
    form(
      t`Buscar ficha`,
      async (data) => {
        await api('POST', `/games/${game.id}/info`, { query: data.get('query') });
        closeDialog();
        toast(t`Buscando la ficha…`);
      },
      field(
        t`Título, ID o dirección en PlayStation Store`,
        'query',
        { value: game.title, required: true, maxlength: 200 },
        t`Si el resultado es otro juego, escribe su ID (CUSA o PPSA) o pega la dirección de su página en la tienda.`,
      ),
    ),
  );
}

/** Botón que abre el selector de ficheros y envía lo elegido, de uno en uno. */
function uploadButton(label, method, path, multiple = false) {
  const input = h('input', { type: 'file', accept: 'image/png,image/jpeg', multiple });
  input.addEventListener('change', async () => {
    try {
      for (const file of input.files) {
        if (file.size > MAX_IMAGE_BYTES) throw new Error(t`«${file.name}» ocupa más de 4 MB.`);
        await api(method, path, file);
      }
      toast(input.files.length === 1 ? t`Imagen guardada` : t`Imágenes guardadas`);
    } catch (error) {
      toast(error.message);
    }
    await render();
  });
  return h('button', { type: 'button', onclick: () => input.click() }, label);
}

export async function gameView(id) {
  const [{ items }, collections] = await Promise.all([
    api('GET', `/games?ids=${encodeURIComponent(id)}`),
    api('GET', '/collections'),
  ]);
  const game = items[0];
  if (!game) {
    return [
      h('p', { class: 'empty' }, t`Este juego ya no está en la biblioteca.`),
      h('a', { href: '#biblioteca' }, t`Volver a la biblioteca`),
    ];
  }
  const path = `/games/${game.id}`;
  const screenshots = game.media.filter(({ kind }) => kind === 'screenshot');
  const backdrop = game.media.find(({ kind }) => kind === 'backdrop');
  const removeImage = (image) => async () => {
    await api('DELETE', `${path}/media/${image.id}`);
    await render();
  };

  return [
    h(
      'section',
      { class: 'hero' },
      backdrop ? h('img', { class: 'backdrop', src: backdrop.path, alt: '' }) : null,
      cover(game),
      h(
        'div',
        { class: 'stack' },
        h('h2', {}, game.title),
        h(
          'p',
          { class: 'facts' },
          [game.developer, game.year, game.genres.join(', ')]
            .filter(Boolean)
            .map((fact) => h('span', {}, fact)),
        ),
        h(
          'p',
          { class: 'facts' },
          game.score === null ? null : h('span', { class: 'score' }, game.score),
          h('span', {}, platformName(game.platform)),
          FORMATS[game.format] ? h('span', {}, FORMATS[game.format]) : null,
          h('span', {}, size(game.sizeBytes)),
          game.minAge === null ? null : h('span', {}, t`Desde ${game.minAge} años`),
          fileState(game),
        ),
        h(
          'p',
          { class: game.description === '' ? 'hint' : '' },
          game.description ||
            t`Sin descripción. Búscala en PlayStation Store o escríbela más abajo.`,
        ),
        h(
          'div',
          { class: 'row' },
          button(t`Instalar en la consola`, () => installGame(game), 'primary'),
          button(t`Buscar ficha`, () => findGameInfo(game)),
          uploadButton(t`Cambiar carátula`, 'PUT', `${path}/cover`),
          uploadButton(backdrop ? t`Cambiar fondo` : t`Añadir fondo`, 'PUT', `${path}/backdrop`),
          backdrop ? button(t`Quitar fondo`, removeImage(backdrop)) : null,
        ),
      ),
    ),
    h(
      'section',
      { class: 'section' },
      h(
        'div',
        { class: 'row' },
        h('h3', {}, t`Capturas`),
        uploadButton(t`Añadir capturas`, 'POST', `${path}/screenshots`, true),
      ),
      screenshots.length === 0
        ? h('p', { class: 'hint' }, t`PNG o JPEG, de 4 MB como máximo.`)
        : h(
            'div',
            { class: 'shots' },
            screenshots.map((image, index) =>
              h(
                'div',
                { class: 'shot' },
                h('img', { src: image.path, alt: t`Captura ${index + 1}`, loading: 'lazy' }),
                button(t`Quitar`, removeImage(image)),
              ),
            ),
          ),
    ),
    game.trailerPath === null
      ? null
      : h(
          'section',
          { class: 'section' },
          h(
            'div',
            { class: 'row' },
            h('h3', {}, t`Tráiler`),
            button(t`Quitar tráiler`, async () => {
              await api('DELETE', `${path}/trailer`);
              await render();
            }),
          ),
          h('video', { class: 'trailer', src: game.trailerPath, controls: true, preload: 'none' }),
        ),
    addonsSection(game),
    collectionsSection(game, collections),
    h('section', { class: 'section' }, h('h3', {}, t`Datos`), gameForm(game)),
    h(
      'section',
      { class: 'section' },
      h('h3', {}, t`Fichero`),
      h('p', { class: 'hint path' }, game.path),
      h(
        'div',
        { class: 'row' },
        game.format === 'folder'
          ? null
          : button(t`Verificar integridad`, async () => {
              await api('POST', `${path}/verify`);
              toast(t`Verificación en marcha. Síguela en Trabajos.`);
            }),
        game.format === 'pkg'
          ? button(t`Es una actualización o un DLC`, () => convertGame(game))
          : null,
        button(
          t`Quitar de la biblioteca`,
          async () => {
            if (!confirm(t`¿Quitar «${game.title}» de la biblioteca? El fichero no se borra.`)) {
              return;
            }
            await api('DELETE', path);
            window.location.hash = 'biblioteca';
          },
          'danger',
        ),
      ),
    ),
  ];
}

function gameForm(game) {
  const area = (label, name, maxlength) => {
    const input = h('textarea', { name, maxlength });
    input.value = game[name];
    return h('label', { class: 'wide' }, label, input);
  };
  const number = (value) => (value === '' ? null : Number(value));
  const ages = [...new Set([...AGES, ...(game.minAge === null ? [] : [game.minAge])])];
  const element = pageForm(
    t`Guardar cambios`,
    async (data) => {
      const { genres, year, score, minAge, ...fields } = Object.fromEntries(data);
      await api('PATCH', `/games/${game.id}`, {
        ...fields,
        genres: genres
          .split(',')
          .map((name) => name.trim())
          .filter(Boolean),
        year: number(year),
        score: number(score),
        minAge: number(minAge),
      });
      state.draft = null;
      toast(t`Cambios guardados`);
      await render();
    },
    h(
      'div',
      { class: 'fields' },
      field(t`Título`, 'title', { value: game.title, required: true, maxlength: 200 }),
      field(t`Géneros`, 'genres', { value: game.genres.join(', ') }, t`Separados por comas.`),
      field(t`Compañía`, 'developer', { value: game.developer, maxlength: 120 }),
      field(t`Año`, 'year', { value: game.year, type: 'number', min: 1950, max: 2100 }),
      field(
        t`Nota`,
        'score',
        { value: game.score, type: 'number', min: 0, max: 100 },
        t`De 0 a 100.`,
      ),
      select(t`Plataforma`, 'platform', PLATFORMS, game.platform),
      select(
        t`Edad recomendada`,
        'minAge',
        [
          ['', t`Sin indicar`],
          ...ages.sort((a, b) => a - b).map((age) => [String(age), t`Desde ${age} años`]),
        ],
        String(game.minAge ?? ''),
      ),
      field('ID', 'titleId', { value: game.titleId, maxlength: 9 }),
      field(t`Versión`, 'version', { value: game.version, maxlength: 20 }),
      field(
        t`Firmware mínimo`,
        'minFirmware',
        { value: game.minFirmware, pattern: '\\d{1,2}\\.\\d{2}', placeholder: '10.40' },
        t`Se lee de los juegos de PS5. La consola avisa si el suyo es anterior.`,
      ),
      area(t`Descripción`, 'description', 1000),
      area(t`Notas`, 'notes', 5000),
      h(
        'div',
        { class: 'wide' },
        field(t`SHA-256 de referencia`, 'sha256', {
          value: game.sha256,
          pattern: '[0-9a-fA-F]{64}',
        }),
      ),
    ),
  );
  if (state.draft?.id === game.id) {
    for (const [name, value] of Object.entries(state.draft.values))
      element.elements[name].value = value;
  }
  element.addEventListener('input', ({ target }) => {
    state.draft = { id: game.id, values: { ...state.draft?.values, [target.name]: target.value } };
  });
  return element;
}
