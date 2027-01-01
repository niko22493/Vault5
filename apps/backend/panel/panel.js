/** Panel sin dependencias ni compilación. Todo el texto se inserta como texto, nunca como HTML. */
import { changeLanguage, language, t, translatePage } from './i18n.js';

const API = '/api/v1/admin';
const TOKEN_KEY = 'vault5-session';
const $ = (selector, root = document) => root.querySelector(selector);

// Se borra al cerrar la pestaña.
let token = sessionStorage.getItem(TOKEN_KEY);
/** Cambios sin guardar en la ficha de un juego: { id, values }. Se conservan al redibujarla. */
let draft = null;
/** Cuenta con la que se ha entrado: { username, role }. */
let account = null;
let sources = [];
const consoles = new Map();
let eventsAbort = null;
const catalog = { q: '', platform: '', genre: '', sort: 'title', page: 1 };
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

/** Crea un elemento: h('p', { class: 'hint' }, 'texto', otroElemento). */
function h(tag, attributes = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (value === true) element.setAttribute(key, '');
    else if (value !== false && value !== null && value !== undefined) {
      element.setAttribute(key, value);
    }
  }
  element.append(...children.flat().filter((child) => child !== null && child !== undefined));
  return element;
}

/** Sin prefijo, la ruta es de administración. */
async function api(method, path, body) {
  const isFile = body instanceof window.Blob;
  const type = isFile ? body.type || 'application/octet-stream' : 'application/json';
  const response = await fetch(path.startsWith('/api/') ? path : API + path, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      'accept-language': language,
      ...(body === undefined ? {} : { 'content-type': type }),
    },
    body: body === undefined || isFile ? body : JSON.stringify(body),
  });
  if (response.status === 401 && token !== null) sessionExpired();
  const text = await response.text();
  const data = text === '' ? null : JSON.parse(text);
  if (!response.ok) throw new Error(data?.error?.message ?? t`Error HTTP ${response.status}`);
  return data;
}

let toastTimer;
function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (element.hidden = true), 6000);
}

/** Ejecuta una acción con el botón bloqueado y muestra el error si falla. */
const action = (work) => async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await work();
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
};

const button = (label, work, className = '') =>
  h('button', { type: 'button', class: className, onclick: action(work) }, label);

function openDialog(title, ...content) {
  const dialog = $('#dialog');
  dialog.replaceChildren(h('div', { class: 'stack' }, h('h2', {}, title), ...content));
  if (!dialog.open) dialog.showModal();
}
const closeDialog = () => $('#dialog').close();
const cancelButton = () => h('button', { type: 'button', onclick: closeDialog }, t`Cancelar`);

function buildForm(submitLabel, onSubmit, fields, cancel) {
  const error = h('p', { class: 'error', role: 'alert' });
  const submit = h('button', { class: 'primary' }, submitLabel);
  return h(
    'form',
    {
      class: 'stack',
      onsubmit: async (event) => {
        event.preventDefault();
        submit.disabled = true;
        error.textContent = '';
        try {
          await onSubmit(new FormData(event.target));
        } catch (failure) {
          error.textContent = failure.message;
        } finally {
          submit.disabled = false;
        }
      },
    },
    ...fields,
    error,
    h('div', { class: 'row' }, submit, cancel),
  );
}
/** Formulario de un diálogo. */
const form = (label, onSubmit, ...fields) => buildForm(label, onSubmit, fields, cancelButton());
const pageForm = (label, onSubmit, ...fields) => buildForm(label, onSubmit, fields, null);

const field = (label, name, attributes = {}, hint = null) =>
  h(
    'label',
    {},
    label,
    h('input', { name, ...attributes }),
    hint && h('span', { class: 'hint' }, hint),
  );

const select = (label, name, options, current) =>
  h(
    'label',
    {},
    label,
    h(
      'select',
      { name },
      options.map(([value, text]) => h('option', { value, selected: value === current }, text)),
    ),
  );

function size(bytes) {
  if (bytes === null) return t`Desconocido`;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const unit = Math.min(units.length - 1, Math.floor(Math.log10(Math.max(bytes, 1)) / 3));
  const format = new Intl.NumberFormat(language, { maximumFractionDigits: unit < 2 ? 0 : 1 });
  return `${format.format(bytes / 1000 ** unit)} ${units[unit]}`;
}
const date = (iso) =>
  iso === null
    ? t`Nunca`
    : new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(iso),
      );

/** Como `compareVersions` del servidor: «10.40» va después de «9.60». */
const isNewer = (a, b) => {
  const [left, right] = [a, b].map((version) => version.split('.').map(Number));
  return left[0] === right[0] ? left[1] > right[1] : left[0] > right[0];
};

/** Fila de una lista: título, detalles y botones. */
const card = (title, details, ...actions) =>
  h(
    'div',
    { class: 'card' },
    h('div', {}, h('h3', {}, title), details),
    h('div', { class: 'row' }, actions.filter(Boolean)),
  );
const cards = (items) => h('div', { class: 'cards' }, items);

// --- Biblioteca ---

const INTEGRITY = {
  unverified: [t`Sin verificar`, ''],
  verified: [t`Verificado`, 'good'],
  mismatch: [t`El hash no coincide`, 'bad'],
};
const PLATFORMS = [
  ['ps5', 'PS5'],
  ['ps4', 'PS4'],
];
const SORTS = [
  ['title', t`Por título`],
  ['recent', t`Más recientes`],
  ['score', t`Mejor valorados`],
  ['size', t`Más grandes`],
];
/** Los juegos que no son un paquete los monta ShadowMount+ en la consola. */
const FORMATS = { image: t`Imagen de disco`, folder: t`Carpeta` };
const AGES = [3, 7, 12, 16, 18];
const platformName = (platform) => new Map(PLATFORMS).get(platform);

/** Si la imagen encaja casi entera, llena el hueco; si no, se ve completa y con márgenes. */
const fillsCover = (ratio) => ratio !== null && ratio > 0.83 && ratio < 1.03;

/** Como la caja del juego: la franja de la consola arriba y la carátula debajo. */
const cover = (game) =>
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

const gameCard = (game) =>
  h(
    'a',
    { class: 'game', href: `#juego/${game.id}` },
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

async function gamesView() {
  const query = new URLSearchParams(Object.entries(catalog).filter(([, value]) => value !== ''));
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
    : sources.length === 0
      ? t`La biblioteca está vacía. Empieza por añadir un origen en la pestaña Orígenes.`
      : t`La biblioteca está vacía. Escanea un origen o añade un juego por su ruta.`;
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
      sources.length > 0 ? button(t`Añadir juego`, addGame, 'primary') : null,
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
      : h('div', { class: 'games' }, page.items.map(gameCard)),
    page.totalPages > 1
      ? h(
          'div',
          { class: 'row pages' },
          previous,
          t`Página ${page.page} de ${page.totalPages}`,
          next,
        )
      : null,
  ];
}

const STORE_NOTICE = t`La información viene de PlayStation Store. Para buscarla, este servidor le envía el ID y el título de cada juego.`;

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

// --- Ficha de un juego ---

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

async function gameView(id) {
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

// --- Actualizaciones y DLC ---

const ADDON_KINDS = [
  ['update', t`Actualización`],
  ['dlc', 'DLC'],
];
const addonName = (addon) =>
  addon.kind === 'update'
    ? t`Actualización ${addon.version ?? t`sin versión`}`
    : `DLC: ${addon.title}`;

/** Si el fichero sigue en su origen y coincide con su hash. */
const fileState = ({ missing, integrity }) =>
  missing
    ? h('span', { class: 'bad' }, t`No está en el origen`)
    : h('span', { class: INTEGRITY[integrity][1] }, INTEGRITY[integrity][0]);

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

const addonsSection = (game) =>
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

/** Buscador de juegos para elegir uno. Devuelve un campo de formulario con su identificador. */
function gamePicker(label, except = null) {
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

function convertGame(game) {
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

async function looseView() {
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

// --- Colecciones ---

/** Casillas para elegir juegos, con buscador. `chosen` cambia al marcarlas. */
function gameChecklist(label, chosen) {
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

const countGames = (count) => (count === 1 ? t`1 juego` : t`${count} juegos`);

async function collectionsView() {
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

const collectionsSection = (game, collections) =>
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

/** Elige una consola conectada y qué paquetes instalar en ella. */
async function installGame(game) {
  await loadConsoles();
  const online = [...consoles.values()].filter(({ connected }) => connected);
  if (online.length === 0) {
    openDialog(
      t`Ninguna consola conectada`,
      h('p', {}, t`Abre Vault5 en la PS5 y déjalo en pantalla. En unos segundos aparecerá aquí.`),
      h(
        'div',
        { class: 'row' },
        button(t`Volver a mirar`, () => installGame(game), 'primary'),
        cancelButton(),
      ),
    );
    return;
  }
  // De las actualizaciones basta con la más nueva, que es la primera.
  const unusable = ({ missing, integrity }) => missing || integrity === 'mismatch';
  const newest = game.addons.find((addon) => addon.kind === 'update' && !unusable(addon));
  const files = new Map([game, ...game.addons].map((file) => [file.id, file]));
  const warning = h('p', { class: 'warning', role: 'status' });
  /** El paquete más exigente de los marcados, comparado con la consola elegida. */
  const checkFirmware = (data) => {
    const firmware = consoles.get(data.get('device'))?.info?.firmware;
    const required = [...(data.has('game') ? [game.id] : []), ...data.getAll('addon')]
      .map((id) => files.get(id).minFirmware)
      .filter(Boolean)
      .reduce((highest, item) => (highest && isNewer(highest, item) ? highest : item), null);
    warning.textContent =
      firmware && required && isNewer(required, firmware)
        ? t`Pide el firmware ${required} y esa consola tiene el ${firmware}. Si no está adaptado, se instalará pero no se abrirá.`
        : '';
  };
  const option = (name, value, label, file, checked) => {
    const broken = unusable(file);
    return h(
      'label',
      { class: 'check' },
      h('input', { type: 'checkbox', name, value, checked: checked && !broken, disabled: broken }),
      `${label} (${size(file.sizeBytes)})`,
      broken ? fileState(file) : null,
    );
  };
  const chooser = form(
    t`Instalar`,
    async (data) => {
      const id = data.get('device');
      await api('POST', `/devices/${id}/installs`, {
        gameId: game.id,
        game: data.has('game'),
        addonIds: data.getAll('addon'),
      });
      closeDialog();
      toast(t`Enviado a ${consoles.get(id).name}. Síguelo en Consolas.`);
    },
    select(
      t`Consola`,
      'device',
      online.map(({ id, name, username }) => [id, username ? t`${name}, de ${username}` : name]),
    ),
    option('game', 'on', t`Juego`, game, true),
    ...game.addons.map((addon) =>
      option('addon', addon.id, addonName(addon), addon, addon === newest),
    ),
    warning,
  );
  chooser.addEventListener('change', () => checkFirmware(new FormData(chooser)));
  checkFirmware(new FormData(chooser));
  openDialog(t`Instalar ${game.title}`, chooser);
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
      draft = null;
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
  if (draft?.id === game.id) {
    for (const [name, value] of Object.entries(draft.values)) element.elements[name].value = value;
  }
  element.addEventListener('input', ({ target }) => {
    draft = { id: game.id, values: { ...draft?.values, [target.name]: target.value } };
  });
  return element;
}

/** Campos para elegir un fichero de un origen. */
function packageFields() {
  const path = h('input', { name: 'path', required: true });
  const browser = h('div', { class: 'browser', hidden: true });
  const sourceSelect = select(
    t`Origen`,
    'sourceId',
    sources.map((source) => [source.id, source.name]),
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

function addGame() {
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

async function addPackage(game) {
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

// --- Orígenes ---

const text = (label, name, attributes, hint) => ({ label, name, attributes, hint });
const KINDS = {
  http: {
    label: t`HTTP o HTTPS`,
    fields: [
      text(
        t`Dirección base`,
        'baseUrl',
        { type: 'url', required: true },
        t`Las rutas de los juegos parten de aquí.`,
      ),
      text(
        t`Cabeceras`,
        'headers',
        { secret: true, multiline: true },
        t`Una por línea. Ejemplo: Authorization: Bearer abc`,
      ),
    ],
  },
  smb: {
    label: t`SMB o Samba`,
    fields: [
      text(t`Servidor`, 'host', { required: true }),
      text(t`Recurso compartido`, 'share', { required: true }),
      text(t`Carpeta`, 'path'),
      text(t`Usuario`, 'username', { required: true }),
      text(t`Contraseña`, 'password', { secret: true, type: 'password' }),
      text(t`Dominio`, 'domain'),
      text(t`Puerto`, 'port', { type: 'number', placeholder: '445' }),
    ],
  },
  ftp: {
    label: t`FTP o FTPS`,
    fields: [
      text(t`Servidor`, 'host', { required: true }),
      text(t`Puerto`, 'port', { type: 'number', placeholder: '21' }),
      text(t`Carpeta`, 'path'),
      text(t`Usuario`, 'username', { placeholder: 'anonymous' }),
      text(t`Contraseña`, 'password', { secret: true, type: 'password' }),
      text(t`Cifrado`, 'security', {
        options: [
          ['none', t`Ninguno (FTP)`],
          ['explicit', t`FTPS explícito`],
          ['implicit', t`FTPS implícito`],
        ],
      }),
      text(t`Comprobar el certificado del servidor`, 'verifyCertificate', { checkbox: true }),
    ],
  },
  sftp: {
    label: 'SFTP',
    fields: [
      text(t`Servidor`, 'host', { required: true }),
      text(t`Puerto`, 'port', { type: 'number', placeholder: '22' }),
      text(t`Carpeta`, 'path'),
      text(t`Usuario`, 'username', { required: true }),
      text(t`Contraseña`, 'password', { secret: true, type: 'password' }),
      text(t`Clave privada`, 'privateKey', { secret: true, multiline: true }),
      text(t`Contraseña de la clave`, 'passphrase', { secret: true, type: 'password' }),
      text(
        t`Huella del servidor`,
        'hostFingerprint',
        {},
        t`Prueba la conexión para verla y cópiala aquí.`,
      ),
    ],
  },
  local: {
    label: t`Carpeta del servidor`,
    fields: [text(t`Subcarpeta`, 'path', {}, t`Dentro de la biblioteca montada en el contenedor.`)],
  },
};

const loadSources = async () => (sources = await api('GET', '/sources'));

const SCAN_TIMES = [
  ['0', t`Solo a mano`],
  ['15', t`Cada 15 minutos`],
  ['60', t`Cada hora`],
  ['360', t`Cada 6 horas`],
  ['1440', t`Cada día`],
];

async function sourcesView() {
  const [settings] = await Promise.all([api('GET', '/settings'), loadSources()]);
  const scanTime = select(t`Escanear solo`, 'scan', SCAN_TIMES, String(settings.scanMinutes));
  $('select', scanTime).addEventListener('change', async (event) => {
    try {
      await api('PATCH', '/settings', { scanMinutes: Number(event.target.value) });
      toast(t`Cambios guardados`);
    } catch (error) {
      toast(error.message);
      await render();
    }
  });
  return [
    h(
      'div',
      { class: 'bar' },
      h('h2', {}, t`Orígenes`),
      button(t`Añadir origen`, () => editSource(null), 'primary'),
    ),
    sources.length === 0
      ? h(
          'p',
          { class: 'empty' },
          t`Un origen es el sitio donde están los paquetes: una carpeta, un NAS o un servidor web. Añade el primero para llenar el catálogo.`,
        )
      : cards(
          sources.map((source) =>
            card(
              source.name,
              [
                h(
                  'p',
                  {},
                  `${KINDS[source.kind].label}: `,
                  source.config.baseUrl ||
                    [source.config.host, source.config.share, source.config.path]
                      .filter(Boolean)
                      .join('/') ||
                    t`toda la biblioteca`,
                ),
                source.locked
                  ? h(
                      'p',
                      { class: 'bad' },
                      t`Sus credenciales se guardaron con otra VAULT5_SECRET_KEY. Vuelve a escribirlas en Editar.`,
                    )
                  : null,
                source.kind === 'http'
                  ? null
                  : h(
                      'p',
                      {},
                      source.scannedAt === null
                        ? t`Todavía no se ha escaneado.`
                        : t`Último escaneo: ${date(source.scannedAt)}`,
                    ),
              ],
              button(t`Probar`, async () =>
                toast((await api('POST', `/sources/${source.id}/test`)).message),
              ),
              source.kind === 'http'
                ? null
                : button(t`Escanear`, async () => {
                    await api('POST', `/sources/${source.id}/scan`);
                    toast(t`Escaneo en marcha. Síguelo en Trabajos.`);
                  }),
              button(t`Editar`, () => editSource(source)),
            ),
          ),
        ),
    sources.some(({ kind }) => kind !== 'http')
      ? h(
          'div',
          { class: 'section scan' },
          scanTime,
          h(
            'p',
            { class: 'hint' },
            t`Al escanear entran los paquetes nuevos y se avisa de los que ya no están.`,
          ),
        )
      : null,
  ];
}

function sourceField({ label, name, attributes = {}, hint = null }, source) {
  const { secret, multiline, options, checkbox, ...rest } = attributes;
  // Un campo con valor de ejemplo ya indica qué se usa si se deja vacío.
  const caption = rest.required || rest.placeholder ? label : t`${label} (opcional)`;
  const value = secret ? undefined : source?.config[name];
  const stored = secret && source?.storedSecrets.includes(name);
  const help = stored ? t`Hay un valor guardado. Déjalo vacío para conservarlo.` : hint;
  if (options) return select(label, name, options, value);
  if (checkbox) {
    return h(
      'label',
      { class: 'check' },
      h('input', { type: 'checkbox', name, checked: value ?? true }),
      label,
    );
  }
  if (multiline) {
    return h(
      'label',
      {},
      caption,
      h('textarea', { name }),
      help && h('span', { class: 'hint' }, help),
    );
  }
  return field(
    caption,
    name,
    { ...rest, value, autocomplete: secret ? 'new-password' : 'off' },
    help,
  );
}

function readSource(kind, data) {
  const config = {};
  for (const { name, attributes = {} } of KINDS[kind].fields) {
    const value = data.get(name);
    if (attributes.checkbox) config[name] = value !== null;
    else if (name === 'headers') {
      const lines = value.split('\n').filter((line) => line.trim() !== '');
      if (lines.length === 0) continue;
      config.headers = Object.fromEntries(
        lines.map((line) => {
          const at = line.indexOf(':');
          if (at < 1) throw new Error(t`Falta «:» en la cabecera «${line}».`);
          return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
        }),
      );
    } else if (value !== '') config[name] = value;
    // Vaciar un campo normal lo borra; un secreto vacío se conserva.
    else if (['path', 'domain'].includes(name)) config[name] = '';
  }
  return config;
}

function editSource(source, kind = source?.kind ?? 'smb') {
  const kindSelect = select(
    t`Tipo`,
    'kind',
    Object.entries(KINDS).map(([value, { label }]) => [value, label]),
    kind,
  );
  $('select', kindSelect).addEventListener('change', (event) =>
    editSource(null, event.target.value),
  );
  openDialog(
    source ? source.name : t`Añadir origen`,
    form(
      source ? t`Guardar cambios` : t`Añadir`,
      async (data) => {
        const body = { name: data.get('name'), config: readSource(kind, data) };
        if (source) await api('PATCH', `/sources/${source.id}`, body);
        else await api('POST', '/sources', { ...body, kind });
        closeDialog();
        toast(source ? t`Cambios guardados` : t`Origen añadido. Pruébalo antes de escanear.`);
        await render();
      },
      source ? null : kindSelect,
      field(t`Nombre`, 'name', { required: true, value: source?.name }),
      ...KINDS[kind].fields.map((definition) => sourceField(definition, source)),
    ),
    source &&
      button(
        t`Eliminar origen`,
        async () => {
          if (
            !confirm(
              t`¿Eliminar «${source.name}» y quitar sus juegos del catálogo? Los ficheros no se borran.`,
            )
          )
            return;
          await api('DELETE', `/sources/${source.id}`);
          closeDialog();
          await render();
        },
        'danger',
      ),
  );
}

// --- Consolas ---

async function loadConsoles() {
  consoles.clear();
  for (const device of await api('GET', '/devices')) {
    consoles.set(device.id, { ...device, shown: shownState(device) });
  }
}

/** Lo que cambia la estructura de la ficha de una consola, no solo el avance. */
const shownState = ({ connected, pending, jobs, revision }) =>
  JSON.stringify([
    connected,
    revision,
    pending > 0,
    jobs.map(({ id, state, fraction }) => [id, state, fraction === null]),
  ]);

const consoleJob = (job) =>
  h(
    'div',
    { id: `trabajo-${job.id}` },
    h(
      'p',
      { class: { completed: 'good', failed: 'bad' }[job.state] },
      h('strong', {}, job.title),
      ' ',
      h('span', { class: 'message' }, job.message),
    ),
    job.fraction === null
      ? null
      : h('progress', { max: 1, value: job.fraction, 'aria-label': job.title }),
  );

const consoleState = (device) =>
  h(
    'p',
    { class: device.connected ? 'good' : '' },
    device.connected
      ? t`Conectada`
      : device.lastSeenAt === null
        ? t`Sin conexión. Todavía no se ha usado.`
        : t`Sin conexión. Último uso: ${date(device.lastSeenAt)}.`,
  );

/** Las tiendas anteriores a la 0.13 no cuentan nada de la consola. */
const consoleSystem = ({ firmware, storeVersion }) =>
  firmware === null ? t`Vault5 ${storeVersion}.` : t`Firmware ${firmware}, Vault5 ${storeVersion}.`;

const pendingUpdates = (titles) => titles.filter(({ update }) => update).length;

const installedCount = (titles) => {
  const updates = pendingUpdates(titles);
  const games = titles.length === 1 ? t`1 juego instalado` : t`${titles.length} juegos instalados`;
  return updates === 0 ? `${games}.` : t`${games}, ${updates} con actualización.`;
};

const pendingInstalls = (device) =>
  device.pending > 0
    ? h('p', {}, t`Esperando a que la consola recoja lo que le has mandado.`)
    : null;

const consoleJobs = (device) =>
  device.jobs.length > 0 ? h('div', { class: 'stack jobs' }, device.jobs.map(consoleJob)) : null;

function diskName(root) {
  if (root === '/data') return t`Almacenamiento interno`;
  const number = Number(root.slice(-1)) + 1;
  const name = root.startsWith('/mnt/usb') ? t`Disco USB` : t`Almacenamiento ampliado`;
  return number === 1 ? name : `${name} ${number}`;
}

const CHECKS = {
  ok: [t`Bien`, 'good'],
  warning: [t`Revisar`, 'warning'],
  error: [t`Falla`, 'bad'],
};

const reportSection = (report) =>
  h(
    'section',
    { class: 'section' },
    h('h3', {}, t`Diagnóstico`),
    report === null
      ? h(
          'p',
          { class: 'hint' },
          t`En la consola, entra en Servidores y pulsa Diagnóstico. El resultado aparecerá aquí.`,
        )
      : h('p', { class: 'hint' }, t`Hecho: ${date(report.at)}.`),
    report === null
      ? null
      : h(
          'dl',
          { class: 'checks' },
          report.checks.map(({ label, state, detail }) =>
            h(
              'div',
              {},
              h('dt', {}, label, h('span', { class: CHECKS[state][1] }, CHECKS[state][0])),
              h('dd', {}, detail),
            ),
          ),
        ),
  );

const titleRow = (item) =>
  h(
    'tr',
    {},
    h(
      'td',
      {},
      item.gameId === null
        ? (item.title ?? item.titleId)
        : h('a', { href: `#juego/${item.gameId}` }, item.title ?? item.titleId),
      h('small', {}, item.titleId),
    ),
    h('td', {}, item.version ?? ''),
    h('td', {}, item.sizeBytes === null ? '' : size(item.sizeBytes)),
    h('td', { class: item.update ? 'good' : '' }, item.update ? t`Hay una versión nueva` : ''),
  );

/** Una consola con todo lo que ha contado: se guarda, así que se ve aunque esté apagada. */
async function deviceView(id) {
  await loadConsoles();
  const device = consoles.get(id);
  if (!device) throw new Error(t`Esa consola ya no está conectada a este servidor.`);
  const { info } = device;
  const titles = [...(info?.titles ?? [])].sort(
    (a, b) =>
      b.update - a.update || (a.title ?? a.titleId).localeCompare(b.title ?? b.titleId, language),
  );
  return [
    h(
      'div',
      { class: 'bar' },
      h('h2', {}, device.name),
      h('a', { href: '#consolas' }, t`Todas las consolas`),
    ),
    h(
      'section',
      { class: 'section' },
      consoleState(device),
      info && h('p', {}, consoleSystem(info)),
      pendingInstalls(device),
      consoleJobs(device),
    ),
    info === null
      ? h(
          'p',
          { class: 'hint' },
          t`Aún no ha contado qué tiene. Hace falta la versión 0.13.0 de la tienda, abierta unos segundos.`,
        )
      : null,
    info &&
      h(
        'section',
        { class: 'section' },
        h('h3', {}, t`Espacio`),
        info.disks.length === 0
          ? h('p', { class: 'hint' }, t`La consola no informa de su espacio.`)
          : h(
              'div',
              { class: 'measures' },
              info.disks.map(({ root, total, free }) =>
                measure(
                  diskName(root),
                  t`${size(free)} libres de ${size(total)}`,
                  total - free,
                  total,
                ),
              ),
            ),
      ),
    reportSection(device.report),
    info &&
      h(
        'section',
        { class: 'section' },
        h('h3', {}, t`Juegos instalados`),
        h(
          'p',
          { class: 'hint' },
          titles.length === 0 ? t`Ninguno, o no se sabe.` : installedCount(titles),
        ),
        titles.length === 0
          ? null
          : h(
              'div',
              { class: 'scroll' },
              h(
                'table',
                {},
                h(
                  'thead',
                  {},
                  h(
                    'tr',
                    {},
                    [t`Juego`, t`Versión`, t`Tamaño`, t`Estado`].map((name) =>
                      h('th', { scope: 'col' }, name),
                    ),
                  ),
                ),
                h('tbody', {}, titles.map(titleRow)),
              ),
            ),
      ),
  ];
}

async function devicesView() {
  await loadConsoles();
  const list = [...consoles.values()].sort((a, b) => b.connected - a.connected);
  return [
    h(
      'div',
      { class: 'bar' },
      h('h2', {}, t`Consolas`),
      button(t`Conectar consola`, connectConsole, 'primary'),
    ),
    list.length === 0
      ? h(
          'p',
          { class: 'empty' },
          t`Todavía no hay consolas. Abre Vault5 en la PS5, elige este servidor y entra con el QR o con tu cuenta.`,
        )
      : cards(
          list.map((device) =>
            card(
              device.name,
              [
                consoleState(device),
                h(
                  'p',
                  {},
                  [
                    device.username && t`Cuenta: ${device.username}.`,
                    t`Añadida: ${date(device.createdAt)}.`,
                  ]
                    .filter(Boolean)
                    .join(' '),
                ),
                device.info &&
                  h(
                    'p',
                    {},
                    [
                      consoleSystem(device.info),
                      device.info.disks[0] && t`${size(device.info.disks[0].free)} libres.`,
                      installedCount(device.info.titles),
                    ]
                      .filter(Boolean)
                      .join(' '),
                  ),
                device.report?.checks.some(({ state }) => state !== 'ok')
                  ? h(
                      'p',
                      { class: 'warning' },
                      t`El último diagnóstico encontró algo que revisar.`,
                    )
                  : null,
                pendingInstalls(device),
                consoleJobs(device),
              ].filter(Boolean),
              button(t`Ver consola`, () => {
                window.location.hash = `consola/${device.id}`;
              }),
              button(
                t`Desconectar`,
                async () => {
                  if (
                    !confirm(t`¿Quitar el acceso a «${device.name}»? Tendrá que volver a entrar.`)
                  ) {
                    return;
                  }
                  await api('DELETE', `/devices/${device.id}`);
                  await render();
                },
                'danger',
              ),
            ),
          ),
        ),
  ];
}

function connectConsole() {
  openDialog(
    t`Conectar consola`,
    h(
      'p',
      {},
      t`En la PS5, abre Vault5, entra en Servidores y elige este servidor. Escanea el QR con el móvil o escribe aquí el código que aparece debajo.`,
    ),
    codeForm(cancelButton()),
  );
}

const codeForm = (cancel) =>
  buildForm(
    t`Continuar`,
    async (data) => {
      const code = data
        .get('code')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
      await api('GET', `/api/v1/login-requests/${code}`);
      if ($('#dialog').open) closeDialog();
      window.location.hash = `entrar/${code}`;
    },
    [
      field(t`Código`, 'code', {
        required: true,
        maxlength: 12,
        placeholder: 'ABCD 2345',
        autocomplete: 'off',
      }),
    ],
    cancel,
  );

/** La abre el QR de la consola. Sirve a cualquier cuenta, no solo al administrador. */
async function approveView(code) {
  if (code === '') {
    return [
      h('div', { class: 'bar' }, h('h2', {}, t`Conectar una consola`)),
      h('p', { class: 'hint' }, t`Escribe el código que muestra Vault5 en la PS5.`),
      h('div', { class: 'narrow' }, codeForm(null)),
    ];
  }
  const { deviceName } = await api('GET', `/api/v1/login-requests/${encodeURIComponent(code)}`);
  const answer = (approve, message) => async () => {
    await api('POST', `/api/v1/login-requests/${encodeURIComponent(code)}`, { approve });
    $('#view').replaceChildren(
      h('h2', {}, message),
      h('p', { class: 'hint' }, t`Ya puedes cerrar esta página.`),
    );
  };
  return [
    h(
      'div',
      { class: 'stack narrow' },
      h('h2', {}, t`¿Conectar «${deviceName}»?`),
      h(
        'p',
        {},
        t`Podrá ver la biblioteca e instalar juegos con la cuenta de ${account.username}. Comprueba que la consola muestra este código:`,
      ),
      h('p', { class: 'code' }, `${code.slice(0, 4)} ${code.slice(4)}`),
      h(
        'div',
        { class: 'row' },
        button(t`Conectar`, answer(true, t`Consola conectada`), 'primary'),
        button(t`No es mía`, answer(false, t`Acceso rechazado`)),
      ),
    ),
  ];
}

// --- Cuentas ---

const ROLES = [
  ['user', t`Usuario`],
  ['admin', t`Administrador`],
];

/** Una frase con lo que no puede ver una cuenta. */
function limits({ maxAge, hiddenGames }) {
  const hidden = hiddenGames.length;
  const parts = [
    maxAge === null ? null : t`Solo ve juegos hasta ${maxAge} años`,
    hidden === 0 ? null : hidden === 1 ? t`1 juego oculto` : t`${hidden} juegos ocultos`,
  ].filter(Boolean);
  return parts.length === 0 ? t`Ve toda la biblioteca.` : `${parts.join('. ')}.`;
}

async function usersView() {
  const users = await api('GET', '/users');
  return [
    h(
      'div',
      { class: 'bar' },
      h('h2', {}, t`Cuentas`),
      button(t`Añadir cuenta`, () => editUser(null), 'primary'),
    ),
    h(
      'p',
      { class: 'hint' },
      t`Los usuarios entran desde la consola para ver e instalar los juegos. Los administradores, además, usan este panel.`,
    ),
    cards(
      users.map((user) =>
        card(
          user.username,
          [
            h('p', {}, t`${new Map(ROLES).get(user.role)}. Creada: ${date(user.createdAt)}.`),
            user.role === 'user' ? h('p', {}, limits(user)) : null,
          ],
          button(t`Editar`, () => editUser(user)),
          user.username === account.username
            ? null
            : button(
                t`Eliminar`,
                async () => {
                  if (
                    !confirm(
                      t`¿Eliminar la cuenta de «${user.username}» y desconectar sus consolas?`,
                    )
                  ) {
                    return;
                  }
                  await api('DELETE', `/users/${user.id}`);
                  await render();
                },
                'danger',
              ),
        ),
      ),
    ),
  ];
}

function editUser(user) {
  const hidden = new Set(user?.hiddenGames);
  const roles = select(t`Tipo de cuenta`, 'role', ROLES, user?.role ?? 'user');
  const permissions = h(
    'fieldset',
    { class: 'stack' },
    h('legend', {}, t`Qué puede ver`),
    select(
      t`Límite de edad`,
      'maxAge',
      [
        ['', t`Sin límite`],
        ...AGES.slice(0, -1).map((age) => [String(age), t`Juegos hasta ${age} años`]),
      ],
      String(user?.maxAge ?? ''),
    ),
    h(
      'p',
      { class: 'hint' },
      t`Con un límite tampoco ve los juegos sin edad indicada. La edad se lee del paquete o de PlayStation Store, y se puede cambiar en cada ficha.`,
    ),
    gameChecklist(t`Juegos ocultos`, hidden),
  );
  const update = () => (permissions.hidden = $('select', roles).value === 'admin');
  $('select', roles).addEventListener('change', update);
  update();
  openDialog(
    user ? user.username : t`Añadir cuenta`,
    form(
      user ? t`Guardar cambios` : t`Añadir`,
      async (data) => {
        const password = data.get('password');
        const own = user?.username === account.username;
        const maxAge = data.get('maxAge');
        const body = {
          role: data.get('role'),
          maxAge: maxAge === '' ? null : Number(maxAge),
          hiddenGames: [...hidden],
          ...(password ? { password } : {}),
        };
        if (user) await api('PATCH', `/users/${user.id}`, body);
        else await api('POST', '/users', { ...body, username: data.get('username') });
        closeDialog();
        // Cambiar la contraseña cierra las sesiones, también esta.
        if (own && password) return showLogin(t`Contraseña cambiada. Entra con la nueva.`, false);
        toast(user ? t`Cambios guardados` : t`Cuenta añadida`);
        await render();
      },
      user
        ? null
        : field(t`Usuario`, 'username', {
            required: true,
            maxlength: 40,
            autocomplete: 'off',
            autocapitalize: 'none',
          }),
      field(
        user ? t`Contraseña nueva` : t`Contraseña`,
        'password',
        { type: 'password', required: !user, minlength: 8, autocomplete: 'new-password' },
        user ? t`Déjala vacía para no cambiarla.` : t`Al menos 8 caracteres.`,
      ),
      roles,
      permissions,
    ),
  );
}

// --- Trabajos ---

const JOB_STATES = {
  queued: t`En espera`,
  running: t`En marcha`,
  completed: t`Completado`,
  failed: t`Error`,
  cancelled: t`Cancelado`,
};

const jobText = (job) => [JOB_STATES[job.state], job.message].filter(Boolean).join(': ');

async function jobsView() {
  const list = await api('GET', '/jobs');
  return [
    h('div', { class: 'bar' }, h('h2', {}, t`Trabajos`)),
    list.length === 0
      ? h(
          'p',
          { class: 'empty' },
          t`Aquí verás los escaneos, las verificaciones y las búsquedas de fichas.`,
        )
      : cards(
          list.map((job) =>
            card(
              job.label,
              [
                h(
                  'p',
                  {
                    id: `tarea-${job.id}`,
                    'data-state': job.state,
                    class: { completed: 'good', failed: 'bad' }[job.state],
                  },
                  jobText(job),
                ),
                job.state === 'running'
                  ? h('progress', { max: 1, value: job.progress, 'aria-label': job.label })
                  : null,
              ],
              job.finishedAt === null
                ? button(t`Cancelar`, () => api('DELETE', `/jobs/${job.id}`))
                : null,
            ),
          ),
        ),
  ];
}

// --- Copias de seguridad ---

const BACKUP_KINDS = {
  manual: t`Hecha a mano`,
  auto: t`Automática`,
  previa: t`Hecha antes de restaurar otra`,
  subida: t`Subida desde un fichero`,
};
const BACKUP_TIMES = [
  ['0', t`Solo a mano`],
  ['1', t`Cada día`],
  ['7', t`Cada semana`],
  ['30', t`Cada mes`],
];

/** Con un enlace normal no se podría enviar la sesión. */
async function downloadBackup({ name }) {
  const response = await fetch(`${API}/backups/${name}`, {
    headers: { authorization: `Bearer ${token}`, 'accept-language': language },
  });
  if (!response.ok) throw new Error(t`No se pudo descargar la copia (HTTP ${response.status}).`);
  const url = URL.createObjectURL(await response.blob());
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function restoreBackup(backup) {
  openDialog(
    t`¿Restaurar esta copia?`,
    h(
      'p',
      {},
      t`El catálogo, las imágenes, las cuentas, los orígenes y los ajustes volverán a estar como el ${date(backup.createdAt)}.`,
    ),
    h(
      'p',
      { class: 'hint' },
      t`Antes se guarda una copia de lo que hay ahora. Al terminar tendrás que entrar con la contraseña que tenías entonces, y las consolas conectadas después tendrán que volver a entrar.`,
    ),
    form(t`Restaurar`, async () => {
      await api('POST', `/backups/${backup.name}/restore`);
      closeDialog();
      showLogin(t`Copia restaurada. Vuelve a entrar.`, false);
    }),
  );
}

function uploadBackup() {
  const input = h('input', { type: 'file', accept: '.sqlite' });
  const label = h('button', { type: 'button', onclick: () => input.click() }, t`Subir copia`);
  input.addEventListener('change', async () => {
    const [file] = input.files;
    if (!file) return;
    label.disabled = true;
    try {
      // Sin tipo: el navegador podría darle uno que el servidor no espera.
      await api('POST', '/backups/upload', file.slice(0, file.size, 'application/octet-stream'));
      toast(t`Copia subida. Ya puedes restaurarla.`);
    } catch (error) {
      toast(error.message);
    }
    await render();
  });
  return label;
}

async function backupsView() {
  const [backups, settings] = await Promise.all([api('GET', '/backups'), api('GET', '/settings')]);
  const schedule = select(t`Hacer copias`, 'backup', BACKUP_TIMES, String(settings.backupDays));
  $('select', schedule).addEventListener('change', async (event) => {
    try {
      await api('PATCH', '/settings', { backupDays: Number(event.target.value) });
      toast(t`Cambios guardados`);
    } catch (error) {
      toast(error.message);
      await render();
    }
  });
  return [
    h(
      'div',
      { class: 'bar' },
      h('h2', {}, t`Copias de seguridad`),
      uploadBackup(),
      button(
        t`Hacer copia ahora`,
        async () => {
          await api('POST', '/backups');
          toast(t`Copia hecha`);
          await render();
        },
        'primary',
      ),
    ),
    h(
      'p',
      { class: 'hint' },
      t`Guardan el catálogo, las imágenes, las cuentas, los orígenes y los ajustes, pero no los juegos. Descarga alguna de vez en cuando: si se rompe el disco del servidor, se pierden con él. Para usarla en otro servidor hace falta la misma VAULT5_SECRET_KEY.`,
    ),
    backups.length === 0
      ? h('p', { class: 'empty' }, t`Todavía no hay ninguna copia.`)
      : cards(
          backups.map((backup) =>
            card(
              date(backup.createdAt),
              h('p', {}, `${BACKUP_KINDS[backup.kind]}. ${size(backup.sizeBytes)}.`),
              button(t`Restaurar`, () => restoreBackup(backup)),
              button(t`Descargar`, () => downloadBackup(backup)),
              button(
                t`Eliminar`,
                async () => {
                  if (!confirm(t`¿Eliminar la copia del ${date(backup.createdAt)}?`)) return;
                  await api('DELETE', `/backups/${backup.name}`);
                  await render();
                },
                'danger',
              ),
            ),
          ),
        ),
    h(
      'div',
      { class: 'section scan' },
      schedule,
      h(
        'p',
        { class: 'hint' },
        t`Se conservan las 7 últimas automáticas. Las demás no se borran solas.`,
      ),
    ),
  ];
}

// --- Estadísticas ---

/** Un nombre, su valor y una barra que lo compara con el mayor. */
const measure = (title, detail, value, max) =>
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

async function statsView() {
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

// --- Ajustes ---

const NOTICE_SERVICES = [
  ['ntfy', 'ntfy'],
  ['discord', 'Discord'],
  ['json', t`Otro servicio, con JSON`],
];
const NOTICE_HELP = {
  ntfy: t`Instala la aplicación ntfy en el móvil, suscríbete a un tema con un nombre difícil de adivinar y escribe aquí su dirección, como https://ntfy.sh/mi-tema.`,
  discord: t`En Discord, abre los ajustes del canal, entra en Integraciones y crea un webhook. Copia aquí su URL.`,
  json: t`Recibirá un POST con los campos «event», «title» y «message». Sirve, por ejemplo, para Home Assistant o Gotify.`,
};
const NOTICE_EVENTS = [
  ['game', t`Cuando un escaneo encuentra juegos nuevos`],
  ['installed', t`Cuando termina una instalación en una consola`],
  ['failed', t`Cuando falla una instalación`],
];

function noticesForm(notices) {
  const help = h('p', { class: 'hint' }, NOTICE_HELP[notices.format]);
  const service = select(t`Servicio`, 'format', NOTICE_SERVICES, notices.format);
  $('select', service).addEventListener('change', (event) => {
    help.textContent = NOTICE_HELP[event.target.value];
  });
  const element = pageForm(
    t`Guardar cambios`,
    async (data) => {
      const url = data.get('url');
      await api('PUT', '/notifications', {
        ...(url === '' ? {} : { url }),
        format: data.get('format'),
        events: data.getAll('events'),
      });
      toast(t`Cambios guardados`);
      await render();
    },
    service,
    help,
    field(
      t`Dirección`,
      'url',
      { type: 'url', autocomplete: 'off', required: notices.host === null },
      notices.host === null
        ? t`El servicio que elijas verá los títulos de los juegos.`
        : t`Guardada, en ${notices.host}. Déjala vacía para conservarla.`,
    ),
    h(
      'fieldset',
      { class: 'stack' },
      h('legend', {}, t`Avisar`),
      NOTICE_EVENTS.map(([value, label]) =>
        h(
          'label',
          { class: 'check' },
          h('input', {
            type: 'checkbox',
            name: 'events',
            value,
            checked: notices.events.includes(value),
          }),
          label,
        ),
      ),
    ),
  );
  if (notices.host !== null) {
    $('.row', element).append(
      button(t`Enviar uno de prueba`, async () => {
        await api('POST', '/notifications/test');
        toast(t`Aviso enviado. Mira el móvil.`);
      }),
      button(
        t`Dejar de avisar`,
        async () => {
          const { format, events } = notices;
          await api('PUT', '/notifications', { url: null, format, events });
          await render();
        },
        'danger',
      ),
    );
  }
  return element;
}

/** Dónde se ven las imágenes y los tráilers de PlayStation Store. */
function mediaField(saveMedia) {
  const input = h('input', { type: 'checkbox', checked: saveMedia });
  input.addEventListener('change', async () => {
    input.disabled = true;
    try {
      await api('PATCH', '/settings', { saveMedia: input.checked });
      toast(input.checked ? t`Guardando lo que falta. Síguelo en Trabajos.` : t`Cambios guardados`);
    } catch (error) {
      input.checked = !input.checked;
      toast(error.message);
    } finally {
      input.disabled = false;
    }
  });
  return h(
    'label',
    { class: 'check' },
    input,
    t`Guardar en este servidor las imágenes y los tráilers`,
  );
}

async function settingsView() {
  const [notices, { saveMedia }] = await Promise.all([
    api('GET', '/notifications'),
    api('GET', '/settings'),
  ]);
  const languages = [
    ['es', 'Español'],
    ['en', 'English'],
  ];
  const languageField = select(t`Idioma`, 'language', languages, language);
  $('select', languageField).addEventListener('change', async (event) => {
    try {
      await api('PATCH', '/settings', { language: event.target.value });
      changeLanguage(event.target.value);
    } catch (error) {
      toast(error.message);
    }
  });
  return [
    h('div', { class: 'bar' }, h('h2', {}, t`Ajustes`)),
    h(
      'section',
      { class: 'section narrow' },
      languageField,
      h(
        'p',
        { class: 'hint' },
        t`El de este panel, los avisos y los escaneos automáticos. Cada consola tiene el suyo.`,
      ),
    ),
    h(
      'section',
      { class: 'section narrow' },
      h('h3', {}, t`Imágenes y tráilers de PlayStation Store`),
      mediaField(saveMedia),
      h(
        'p',
        { class: 'hint' },
        t`Sin marcar, la consola y este panel los piden directamente a Sony y no ocupan sitio aquí. Si los guardas, se ven aunque no haya internet o la consola tenga bloqueada la conexión con Sony. Cada tráiler ocupa entre 30 y 100 MB.`,
      ),
      h('p', { class: 'hint' }, t`Al desmarcarlo no se borra lo que ya esté guardado.`),
    ),
    h(
      'section',
      { class: 'section narrow' },
      h('h3', {}, t`Avisos en el móvil`),
      notices.failure === null
        ? null
        : h('p', { class: 'bad' }, t`El último aviso no se pudo enviar. ${notices.failure}`),
      noticesForm(notices),
    ),
  ];
}

/** Entre un intento y otro de recuperar los avisos en directo. */
const MIN_WAIT_MS = 3000;
const MAX_WAIT_MS = 30_000;

/** `EventSource` no permite cabeceras, así que el flujo SSE se lee con fetch. */
async function followEvents() {
  eventsAbort?.abort();
  const controller = new AbortController();
  eventsAbort = controller;
  let wait = MIN_WAIT_MS;
  while (!controller.signal.aborted) {
    try {
      const response = await fetch(`${API}/events`, {
        headers: { authorization: `Bearer ${token}`, 'accept-language': language },
        signal: controller.signal,
      });
      if (response.status === 401) return sessionExpired();
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      wait = MIN_WAIT_MS;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split('\n\n');
        buffer = events.pop();
        for (const event of events) {
          const line = (name) =>
            event
              .split('\n')
              .find((text) => text.startsWith(`${name}: `))
              ?.slice(name.length + 2);
          if (line('data') === undefined) continue;
          const data = JSON.parse(line('data'));
          if (line('event') === 'console') onConsole(data);
          else onJob(data);
        }
      }
    } catch {
      // Se reintenta abajo: el servidor puede estar reiniciándose.
    }
    await new Promise((resolve) => setTimeout(resolve, wait));
    wait = Math.min(wait * 2, MAX_WAIT_MS);
  }
}

/** Las consolas informan cada pocos segundos: solo se redibuja su sección. */
function onConsole({ deviceId, ...status }) {
  const known = consoles.get(deviceId);
  for (const job of status.jobs) {
    const before = known?.jobs.find(({ id }) => id === job.id);
    if (before && before.state !== job.state && ['completed', 'failed'].includes(job.state)) {
      toast(`${known.name}: ${job.title}. ${job.message}`);
    }
  }
  if (known) Object.assign(known, status);
  const { name, id } = route();
  const isShown = name === 'consolas' || (name === 'consola' && id === deviceId);
  if (!isShown || $('#dialog').open) return;
  // Si solo avanzan las barras, se mueven sin redibujar para no perder el foco.
  const sameJobs =
    known &&
    known.shown === shownState(known) &&
    status.jobs.every((job) => {
      const row = document.getElementById(`trabajo-${job.id}`);
      if (!row) return false;
      $('.message', row).textContent = job.message;
      if (job.fraction !== null) $('progress', row).value = job.fraction;
      return true;
    });
  if (!sameJobs) render();
}

function onJob(job) {
  const { name } = route();
  if (name === 'trabajos') {
    // Si solo avanza no se vuelve a pedir la lista, ni se cambia el botón que se iba a pulsar.
    const row = document.getElementById(`tarea-${job.id}`);
    if (row?.dataset.state !== job.state) return render();
    row.textContent = jobText(job);
    const bar = $('progress', row.parentElement);
    if (job.progress === null) bar?.removeAttribute('value');
    else if (bar) bar.value = job.progress;
    return;
  }
  if (job.finishedAt === null) return;
  toast(`${job.label}: ${job.message}`);
  const busy = draft !== null || $('#dialog').open || $('#view input:focus');
  if (!busy && (name === 'biblioteca' || name === 'juego')) render();
}

// --- Navegación ---

const views = {
  biblioteca: gamesView,
  juego: gameView,
  sueltos: looseView,
  entrar: approveView,
  cuentas: usersView,
  origenes: sourcesView,
  consolas: devicesView,
  consola: deviceView,
  trabajos: jobsView,
  colecciones: collectionsView,
  copias: backupsView,
  estadisticas: statsView,
  ajustes: settingsView,
};

/** La dirección manda: así funcionan el botón Atrás y los marcadores. Ejemplo: #juego/abc. */
function route(hash = window.location.hash) {
  const [name, id = ''] = hash.slice(1).split('/');
  // Con una cuenta normal solo se pueden conectar consolas.
  if (account && account.role !== 'admin')
    return { name: 'entrar', id: name === 'entrar' ? id : '' };
  return Object.hasOwn(views, name) ? { name, id } : { name: 'biblioteca', id: '' };
}

window.history.scrollRestoration = 'manual';
let libraryScroll = 0;
window.addEventListener('hashchange', async (event) => {
  if (token === null) return;
  if (route(new URL(event.oldURL).hash).name === 'biblioteca') libraryScroll = window.scrollY;
  const { name } = route();
  // Al volver de una ficha se sigue por donde se iba.
  const top = name === 'biblioteca' ? libraryScroll : 0;
  await render();
  window.scrollTo(0, top);
  $('#view').focus({ preventScroll: true });
});

/** La pestaña de las vistas que no tienen una propia. */
const PARENTS = { juego: 'biblioteca', sueltos: 'biblioteca', consola: 'consolas' };
let renders = 0;

async function render() {
  const current = (renders += 1);
  const { name, id } = route();
  if (name !== 'juego' || id !== draft?.id) draft = null;
  for (const link of document.querySelectorAll('.top nav a')) {
    const section = PARENTS[name] ?? name;
    const selected = link.hash === `#${section}`;
    if (selected) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  try {
    const content = await views[name](id);
    // Una respuesta lenta no debe pisar la vista que se abrió después.
    if (current !== renders) return;
    const focused = $('#view').contains(document.activeElement) && document.activeElement.name;
    $('#view').replaceChildren(...content.filter(Boolean));
    if (focused) $(`#view [name="${focused}"]`)?.focus();
  } catch (error) {
    if (current !== renders) return;
    $('#view').replaceChildren(
      h('p', { class: 'error' }, error.message),
      button(t`Reintentar`, () => render()),
    );
  }
}

function showLogin(message = '', isError = true) {
  token = null;
  account = null;
  sessionStorage.removeItem(TOKEN_KEY);
  eventsAbort?.abort();
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#login-reason').hidden = route().name !== 'entrar';
  $('#login .error').textContent = isError ? message : '';
  $('#login-note').textContent = isError ? '' : message;
}

const sessionExpired = () => showLogin(t`La sesión ha caducado. Vuelve a entrar.`);

/** El servidor habla en el idioma del primer administrador que entra, hasta que se elija otro. */
async function shareLanguage() {
  const settings = await api('GET', '/settings');
  if (settings.language === null) await api('PATCH', '/settings', { language });
}

function showApp() {
  const isAdmin = account.role === 'admin';
  $('#login').hidden = true;
  $('#app').hidden = false;
  $('.top nav').hidden = !isAdmin;
  render();
  if (!isAdmin) return;
  loadConsoles().catch(() => undefined);
  followEvents();
  shareLanguage().catch(() => undefined);
  fetch('/api/v1/health')
    .then((response) => response.json())
    .then(({ version }) => ($('#version').textContent = `v${version}`))
    .catch(() => undefined);
}

translatePage();
$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  try {
    const session = await api('POST', '/api/v1/login', Object.fromEntries(new FormData(form)));
    token = session.token;
    account = session;
    sessionStorage.setItem(TOKEN_KEY, token);
    form.reset();
    showApp();
  } catch (error) {
    $('#login .error').textContent = error.message;
  }
});
$('#logout').addEventListener('click', async () => {
  await api('DELETE', '/api/v1/session').catch(() => undefined);
  showLogin();
});

if (token) {
  try {
    account = await api('GET', '/api/v1/session');
    showApp();
  } catch (error) {
    showLogin(error.message);
  }
} else showLogin();
