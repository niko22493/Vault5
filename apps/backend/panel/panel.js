/** Panel sin dependencias ni compilación. Todo el texto se inserta como texto, nunca como HTML. */
const API = '/api/v1/admin';
const TOKEN_KEY = 'vault5-session';
const $ = (selector, root = document) => root.querySelector(selector);

// Se borra al cerrar la pestaña.
let token = sessionStorage.getItem(TOKEN_KEY);
/** Hay cambios sin guardar en la ficha abierta: no se debe redibujar por su cuenta. */
let dirty = false;
/** Cuenta con la que se ha entrado: { username, role }. */
let account = null;
let sources = [];
const consoles = new Map();
let eventsAbort = null;
const jobs = new Map();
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
      ...(body === undefined ? {} : { 'content-type': type }),
    },
    body: body === undefined || isFile ? body : JSON.stringify(body),
  });
  if (response.status === 401 && token !== null)
    showLogin('La sesión ha caducado. Vuelve a entrar.');
  const text = await response.text();
  const data = text === '' ? null : JSON.parse(text);
  if (!response.ok) throw new Error(data?.error?.message ?? `Error HTTP ${response.status}`);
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
const cancelButton = () => h('button', { type: 'button', onclick: closeDialog }, 'Cancelar');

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
  if (bytes === null) return 'Desconocido';
  const units = ['B', 'KB', 'MB', 'GB'];
  const unit = Math.min(units.length - 1, Math.floor(Math.log10(Math.max(bytes, 1)) / 3));
  const format = new Intl.NumberFormat('es', { maximumFractionDigits: unit < 2 ? 0 : 1 });
  return `${format.format(bytes / 1000 ** unit)} ${units[unit]}`;
}
const date = (iso) =>
  iso === null
    ? 'Nunca'
    : new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(iso),
      );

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
  unverified: ['Sin verificar', ''],
  verified: ['Verificado', 'good'],
  mismatch: ['El hash no coincide', 'bad'],
};
const PLATFORMS = [
  ['ps5', 'PS5'],
  ['ps4', 'PS4'],
];
const SORTS = [
  ['title', 'Por título'],
  ['recent', 'Más recientes'],
  ['score', 'Mejor valorados'],
  ['size', 'Más grandes'],
];
/** Los juegos que no son un paquete los monta ShadowMount+ en la consola. */
const FORMATS = { image: 'Imagen de disco', folder: 'Carpeta' };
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
    h('small', {}, game.genres[0] ?? 'Sin género'),
    game.title,
    h(
      'small',
      {},
      game.score === null ? null : h('span', { class: 'score' }, game.score),
      size(game.sizeBytes),
      game.missing
        ? h('span', { class: 'bad' }, 'No está en el origen')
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
        ? `«${titles[0]}» ya no está en su origen. Las consolas no lo ven, y volverá solo si el fichero reaparece.`
        : `${titles.length} paquetes ya no están en su origen. Las consolas no los ven, y volverán solos si los ficheros reaparecen.`,
    ),
    button(one ? 'Quitar' : 'Quitar todos', async () => {
      const shown = titles.slice(0, 10).join('\n');
      const rest = titles.length > 10 ? `\ny ${titles.length - 10} más` : '';
      const question = 'Se borrarán del catálogo su ficha y sus imágenes. ¿Quitar?';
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
    ? 'Ningún juego coincide con los filtros.'
    : sources.length === 0
      ? 'La biblioteca está vacía. Empieza por añadir un origen en la pestaña Orígenes.'
      : 'La biblioteca está vacía. Escanea un origen o añade un juego por su ruta.';
  const previous = button('Anterior', goTo(page.page - 1));
  const next = button('Siguiente', goTo(page.page + 1));
  previous.disabled = page.page <= 1;
  next.disabled = page.page >= page.totalPages;
  return [
    h(
      'div',
      { class: 'bar' },
      h(
        'h2',
        {},
        'Biblioteca',
        h('small', {}, page.total === 1 ? '1 juego' : `${page.total} juegos`),
      ),
      h('input', {
        type: 'search',
        name: 'q',
        'aria-label': 'Buscar juegos',
        placeholder: 'Título o ID',
        value: catalog.q,
        onchange: change,
      }),
      filter('Plataforma', 'platform', [['', 'PS5 y PS4'], ...PLATFORMS]),
      genres.length === 0
        ? null
        : filter('Género', 'genre', [
            ['', 'Todos los géneros'],
            ...genres.map(({ name, count }) => [name, `${name} (${count})`]),
          ]),
      filter('Orden', 'sort', SORTS),
      info.mode !== 'off' && info.missing > 0
        ? button('Buscar fichas', () => findAllInfo(info))
        : null,
      sources.length > 0 ? button('Añadir juego', addGame, 'primary') : null,
    ),
    missingNotice(missing),
    loose.length === 0
      ? null
      : h(
          'a',
          { class: 'notice', href: '#sueltos' },
          loose.length === 1
            ? 'Hay 1 actualización o DLC sin juego. Elige de cuál es.'
            : `Hay ${loose.length} actualizaciones o DLC sin juego. Elige de cuál es cada uno.`,
        ),
    page.items.length === 0
      ? h('p', { class: 'empty' }, empty)
      : h('div', { class: 'games' }, page.items.map(gameCard)),
    page.totalPages > 1
      ? h(
          'div',
          { class: 'row pages' },
          previous,
          `Página ${page.page} de ${page.totalPages}`,
          next,
        )
      : null,
  ];
}

const STORE_NOTICE =
  'La información viene de PlayStation Store. Para buscarla, este servidor le envía el ID y el título de cada juego.';

/** Los títulos salen de la red local, así que siempre se avisa antes de buscar. */
function findAllInfo({ pending, missing }) {
  const failed = Math.max(0, missing - pending);
  openDialog(
    'Buscar fichas',
    h(
      'p',
      {},
      `Se completarán la descripción, los géneros, la nota y las capturas de los juegos sin ficha. ${STORE_NOTICE}`,
    ),
    form(
      'Buscar fichas',
      async (data) => {
        await api('POST', '/info', { retry: pending === 0 || data.has('retry') });
        closeDialog();
        toast('Búsqueda en marcha. Síguela en Trabajos.');
      },
      pending > 0 && failed > 0
        ? h(
            'label',
            { class: 'check' },
            h('input', { type: 'checkbox', name: 'retry' }),
            `Volver a probar con los ${failed} que no se encontraron`,
          )
        : null,
    ),
  );
}

// --- Ficha de un juego ---

function findGameInfo(game) {
  openDialog(
    'Buscar ficha',
    h('p', { class: 'hint' }, STORE_NOTICE),
    form(
      'Buscar ficha',
      async (data) => {
        await api('POST', `/games/${game.id}/info`, { query: data.get('query') });
        closeDialog();
        toast('Buscando la ficha…');
      },
      field(
        'Título, ID o dirección en PlayStation Store',
        'query',
        { value: game.title, required: true, maxlength: 200 },
        'Si el resultado es otro juego, escribe su ID (CUSA o PPSA) o pega la dirección de su página en la tienda.',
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
        if (file.size > MAX_IMAGE_BYTES) throw new Error(`«${file.name}» ocupa más de 4 MB.`);
        await api(method, path, file);
      }
      toast(input.files.length === 1 ? 'Imagen guardada' : 'Imágenes guardadas');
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
      h('p', { class: 'empty' }, 'Este juego ya no está en la biblioteca.'),
      h('a', { href: '#biblioteca' }, 'Volver a la biblioteca'),
    ];
  }
  const path = `/games/${game.id}`;
  const [integrity, tone] = INTEGRITY[game.integrity];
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
          game.minAge === null ? null : h('span', {}, `Desde ${game.minAge} años`),
          game.missing
            ? h('span', { class: 'bad' }, 'No está en el origen')
            : h('span', { class: tone }, integrity),
        ),
        h(
          'p',
          { class: game.description === '' ? 'hint' : '' },
          game.description ||
            'Sin descripción. Búscala en PlayStation Store o escríbela más abajo.',
        ),
        h(
          'div',
          { class: 'row' },
          button('Instalar en la consola', () => installGame(game), 'primary'),
          button('Buscar ficha', () => findGameInfo(game)),
          uploadButton('Cambiar carátula', 'PUT', `${path}/cover`),
          uploadButton(backdrop ? 'Cambiar fondo' : 'Añadir fondo', 'PUT', `${path}/backdrop`),
          backdrop ? button('Quitar fondo', removeImage(backdrop)) : null,
        ),
      ),
    ),
    h(
      'section',
      { class: 'section' },
      h(
        'div',
        { class: 'row' },
        h('h3', {}, 'Capturas'),
        uploadButton('Añadir capturas', 'POST', `${path}/screenshots`, true),
      ),
      screenshots.length === 0
        ? h('p', { class: 'hint' }, 'PNG o JPEG, de 4 MB como máximo.')
        : h(
            'div',
            { class: 'shots' },
            screenshots.map((image, index) =>
              h(
                'div',
                { class: 'shot' },
                h('img', { src: image.path, alt: `Captura ${index + 1}`, loading: 'lazy' }),
                button('Quitar', removeImage(image)),
              ),
            ),
          ),
    ),
    addonsSection(game),
    collectionsSection(game, collections),
    h('section', { class: 'section' }, h('h3', {}, 'Datos'), gameForm(game)),
    h(
      'section',
      { class: 'section' },
      h('h3', {}, 'Fichero'),
      h('p', { class: 'hint path' }, game.path),
      h(
        'div',
        { class: 'row' },
        game.format === 'folder'
          ? null
          : button('Verificar integridad', async () => {
              await api('POST', `${path}/verify`);
              toast('Verificación en marcha. Síguela en Trabajos.');
            }),
        game.format === 'pkg'
          ? button('Es una actualización o un DLC', () => convertGame(game))
          : null,
        button(
          'Quitar de la biblioteca',
          async () => {
            if (!confirm(`¿Quitar «${game.title}» de la biblioteca? El fichero no se borra.`)) {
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
  ['update', 'Actualización'],
  ['dlc', 'DLC'],
];
const addonName = (addon) =>
  addon.kind === 'update'
    ? `Actualización ${addon.version ?? 'sin versión'}`
    : `DLC: ${addon.title}`;

const addonCard = (addon) =>
  card(
    addonName(addon),
    [
      addon.missing
        ? h('p', { class: 'bad' }, 'No está en el origen')
        : h('p', {}, size(addon.sizeBytes)),
      h('p', { class: 'path' }, addon.path),
    ],
    button('Editar', () => editAddon(addon)),
    button(
      'Quitar',
      async () => {
        if (!confirm(`¿Quitar «${addonName(addon)}»? El fichero no se borra.`)) return;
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
      h('h3', {}, 'Actualizaciones y DLC'),
      button('Añadir paquete', () => addPackage(game)),
    ),
    game.addons.length === 0
      ? h(
          'p',
          { class: 'hint' },
          'Al escanear un origen se asocian solos los paquetes con el mismo ID. También puedes añadirlos a mano.',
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
    placeholder: 'Título o ID',
    'aria-label': 'Buscar el juego',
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
      'Guardar cambios',
      async (data) => {
        await api('PATCH', `/addons/${addon.id}`, {
          kind: data.get('kind'),
          title: data.get('title'),
          version: data.get('version'),
          ...(data.get('gameId') ? { gameId: data.get('gameId') } : {}),
        });
        closeDialog();
        toast('Cambios guardados');
        await render();
      },
      select('Tipo', 'kind', ADDON_KINDS, addon.kind),
      field('Título', 'title', { value: addon.title, required: true, maxlength: 200 }),
      field('Versión', 'version', { value: addon.version, maxlength: 20 }),
      addon.gameId === null ? gamePicker('Juego al que pertenece') : null,
    ),
    addon.gameId === null
      ? null
      : button('Separar de este juego', async () => {
          await api('PATCH', `/addons/${addon.id}`, { gameId: null });
          closeDialog();
          toast('Separado. Lo encontrarás en la Biblioteca, entre los paquetes sin juego.');
          await render();
        }),
  );
}

function convertGame(game) {
  openDialog(
    'Asociar a otro juego',
    h(
      'p',
      { class: 'hint' },
      `«${game.title}» dejará de aparecer como juego y se instalará desde la ficha del que elijas. Se pierden su carátula y sus datos.`,
    ),
    form(
      'Asociar',
      async (data) => {
        const gameId = data.get('gameId');
        await api('POST', `/games/${game.id}/convert`, { gameId, kind: data.get('kind') });
        closeDialog();
        window.location.hash = `juego/${gameId}`;
      },
      select('Tipo', 'kind', ADDON_KINDS, 'update'),
      gamePicker('Juego al que pertenece', game.id),
    ),
  );
}

async function looseView() {
  const loose = await api('GET', '/addons');
  return [
    h('div', { class: 'bar' }, h('h2', {}, 'Paquetes sin juego')),
    h(
      'p',
      { class: 'hint' },
      'Son actualizaciones y DLC de juegos que no están en la biblioteca, o cuyo ID no coincide. Pulsa Editar para elegir el juego.',
    ),
    loose.length === 0
      ? h('p', { class: 'empty' }, 'No queda ninguno.')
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
      ...(shown.length === 0 ? [h('p', { class: 'hint' }, 'Ningún juego coincide.')] : []),
      ...(total > items.length ? [h('p', { class: 'hint' }, 'Busca para ver los demás.')] : []),
    );
  };
  let timer;
  const search = h('input', {
    type: 'search',
    placeholder: 'Título o ID',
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

const countGames = (count) => (count === 1 ? '1 juego' : `${count} juegos`);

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
      h('h2', {}, 'Colecciones'),
      button('Crear colección', () => editCollection(null), 'primary'),
    ),
    h(
      'p',
      { class: 'hint' },
      'Cada colección es una fila de Descubrir en la consola, en este orden. Las vacías no se ven.',
    ),
    collections.length === 0
      ? h(
          'p',
          { class: 'empty' },
          'Todavía no hay ninguna. Crea la primera, por ejemplo «Para jugar en familia».',
        )
      : cards(
          collections.map((collection, index) =>
            card(
              collection.name,
              h('p', {}, countGames(collection.gameIds.length)),
              index > 0 ? button('Subir', move(index, -1)) : null,
              index < ids.length - 1 ? button('Bajar', move(index, 1)) : null,
              button('Editar', () => editCollection(collection)),
              button(
                'Eliminar',
                async () => {
                  if (!confirm(`¿Eliminar «${collection.name}»? Los juegos no se borran.`)) return;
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

function editCollection(collection) {
  const chosen = new Set(collection?.gameIds);
  openDialog(
    collection ? collection.name : 'Crear colección',
    form(
      collection ? 'Guardar cambios' : 'Crear',
      async (data) => {
        const body = { name: data.get('name'), gameIds: [...chosen] };
        if (collection) await api('PATCH', `/collections/${collection.id}`, body);
        else await api('POST', '/collections', body);
        closeDialog();
        toast(collection ? 'Cambios guardados' : 'Colección creada');
        await render();
      },
      field('Nombre', 'name', { value: collection?.name, required: true, maxlength: 60 }),
      gameChecklist('Juegos', chosen),
    ),
  );
}

const collectionsSection = (game, collections) =>
  h(
    'section',
    { class: 'section' },
    h('h3', {}, 'Colecciones'),
    collections.length === 0
      ? h(
          'p',
          { class: 'hint' },
          'Agrupa juegos en filas propias de Descubrir desde la sección Colecciones.',
        )
      : h(
          'div',
          { class: 'row' },
          collections.map((collection) =>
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
                    await api('PATCH', `/collections/${collection.id}`, { gameIds: [...gameIds] });
                    toast('Cambios guardados');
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
      'Ninguna consola conectada',
      h('p', {}, 'Abre Vault5 en la PS5 y déjalo en pantalla. En unos segundos aparecerá aquí.'),
      h(
        'div',
        { class: 'row' },
        button('Volver a mirar', () => installGame(game), 'primary'),
        cancelButton(),
      ),
    );
    return;
  }
  // De las actualizaciones basta con la más nueva, que es la primera.
  const newest = game.addons.find(({ kind }) => kind === 'update');
  const option = (name, value, label, bytes, checked) =>
    h(
      'label',
      { class: 'check' },
      h('input', { type: 'checkbox', name, value, checked }),
      `${label} (${size(bytes)})`,
    );
  openDialog(
    `Instalar ${game.title}`,
    form(
      'Instalar',
      async (data) => {
        const id = data.get('device');
        await api('POST', `/devices/${id}/installs`, {
          gameId: game.id,
          game: data.has('game'),
          addonIds: data.getAll('addon'),
        });
        closeDialog();
        toast(`Enviado a ${consoles.get(id).name}. Síguelo en Consolas.`);
      },
      select(
        'Consola',
        'device',
        online.map(({ id, name, username }) => [id, username ? `${name}, de ${username}` : name]),
      ),
      option('game', 'on', 'Juego', game.sizeBytes, true),
      ...game.addons.map((addon) =>
        option('addon', addon.id, addonName(addon), addon.sizeBytes, addon === newest),
      ),
    ),
  );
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
    'Guardar cambios',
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
      toast('Cambios guardados');
      await render();
    },
    h(
      'div',
      { class: 'fields' },
      field('Título', 'title', { value: game.title, required: true, maxlength: 200 }),
      field('Géneros', 'genres', { value: game.genres.join(', ') }, 'Separados por comas.'),
      field('Compañía', 'developer', { value: game.developer, maxlength: 120 }),
      field('Año', 'year', { value: game.year, type: 'number', min: 1950, max: 2100 }),
      field(
        'Nota',
        'score',
        { value: game.score, type: 'number', min: 0, max: 100 },
        'De 0 a 100.',
      ),
      select('Plataforma', 'platform', PLATFORMS, game.platform),
      select(
        'Edad recomendada',
        'minAge',
        [
          ['', 'Sin indicar'],
          ...ages.sort((a, b) => a - b).map((age) => [String(age), `Desde ${age} años`]),
        ],
        String(game.minAge ?? ''),
      ),
      field('ID', 'titleId', { value: game.titleId, maxlength: 9 }),
      field('Versión', 'version', { value: game.version, maxlength: 20 }),
      area('Descripción', 'description', 1000),
      area('Notas', 'notes', 5000),
      h(
        'div',
        { class: 'wide' },
        field('SHA-256 de referencia', 'sha256', {
          value: game.sha256,
          pattern: '[0-9a-fA-F]{64}',
        }),
      ),
    ),
  );
  element.addEventListener('input', () => (dirty = true));
  return element;
}

/** Campos para elegir un fichero de un origen. */
function packageFields() {
  const path = h('input', { name: 'path', required: true });
  const browser = h('div', { class: 'browser', hidden: true });
  const sourceSelect = select(
    'Origen',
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
      ...(folder === '' ? [] : [button('Subir un nivel', () => browse(parent))]),
      ...(isGame ? [button('Elegir esta carpeta', () => (path.value = folder))] : []),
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
    h('label', {}, 'Ruta dentro del origen', path),
    button('Explorar carpetas', () => browse('')),
    browser,
  ];
}

function addGame() {
  openDialog(
    'Añadir juego',
    form(
      'Añadir',
      async (data) => {
        const optional = ['title', 'sha256'].filter((key) => data.get(key));
        const game = await api('POST', '/games', {
          sourceId: data.get('sourceId'),
          path: data.get('path'),
          ...Object.fromEntries(optional.map((key) => [key, data.get(key)])),
        });
        closeDialog();
        toast('Juego añadido');
        window.location.hash = `juego/${game.id}`;
      },
      ...packageFields(),
      field('Título', 'title', {}, 'Si lo dejas vacío, se lee del paquete o del nombre.'),
      field('SHA-256 de referencia', 'sha256', { pattern: '[0-9a-fA-F]{64}' }, 'Opcional.'),
    ),
  );
}

async function addPackage(game) {
  await loadSources();
  openDialog(
    'Añadir actualización o DLC',
    form(
      'Añadir',
      async (data) => {
        await api('POST', `/games/${game.id}/addons`, {
          sourceId: data.get('sourceId'),
          path: data.get('path'),
          kind: data.get('kind') || null,
        });
        closeDialog();
        toast('Paquete añadido');
        await render();
      },
      ...packageFields(),
      select('Tipo', 'kind', [['', 'Detectar'], ...ADDON_KINDS], ''),
    ),
  );
}

// --- Orígenes ---

const text = (label, name, attributes, hint) => ({ label, name, attributes, hint });
const KINDS = {
  http: {
    label: 'HTTP o HTTPS',
    fields: [
      text(
        'Dirección base',
        'baseUrl',
        { type: 'url', required: true },
        'Las rutas de los juegos parten de aquí.',
      ),
      text(
        'Cabeceras',
        'headers',
        { secret: true, multiline: true },
        'Una por línea. Ejemplo: Authorization: Bearer abc',
      ),
    ],
  },
  smb: {
    label: 'SMB o Samba',
    fields: [
      text('Servidor', 'host', { required: true }),
      text('Recurso compartido', 'share', { required: true }),
      text('Carpeta', 'path'),
      text('Usuario', 'username', { required: true }),
      text('Contraseña', 'password', { secret: true, type: 'password' }),
      text('Dominio', 'domain'),
      text('Puerto', 'port', { type: 'number', placeholder: '445' }),
    ],
  },
  ftp: {
    label: 'FTP o FTPS',
    fields: [
      text('Servidor', 'host', { required: true }),
      text('Puerto', 'port', { type: 'number', placeholder: '21' }),
      text('Carpeta', 'path'),
      text('Usuario', 'username', { placeholder: 'anonymous' }),
      text('Contraseña', 'password', { secret: true, type: 'password' }),
      text('Cifrado', 'security', {
        options: [
          ['none', 'Ninguno (FTP)'],
          ['explicit', 'FTPS explícito'],
          ['implicit', 'FTPS implícito'],
        ],
      }),
      text('Comprobar el certificado del servidor', 'verifyCertificate', { checkbox: true }),
    ],
  },
  sftp: {
    label: 'SFTP',
    fields: [
      text('Servidor', 'host', { required: true }),
      text('Puerto', 'port', { type: 'number', placeholder: '22' }),
      text('Carpeta', 'path'),
      text('Usuario', 'username', { required: true }),
      text('Contraseña', 'password', { secret: true, type: 'password' }),
      text('Clave privada', 'privateKey', { secret: true, multiline: true }),
      text('Contraseña de la clave', 'passphrase', { secret: true, type: 'password' }),
      text(
        'Huella del servidor',
        'hostFingerprint',
        {},
        'Prueba la conexión para verla y cópiala aquí.',
      ),
    ],
  },
  local: {
    label: 'Carpeta del servidor',
    fields: [text('Subcarpeta', 'path', {}, 'Dentro de la biblioteca montada en el contenedor.')],
  },
};

const loadSources = async () => (sources = await api('GET', '/sources'));

const SCAN_TIMES = [
  ['0', 'Solo a mano'],
  ['15', 'Cada 15 minutos'],
  ['60', 'Cada hora'],
  ['360', 'Cada 6 horas'],
  ['1440', 'Cada día'],
];

async function sourcesView() {
  const [settings] = await Promise.all([api('GET', '/settings'), loadSources()]);
  const scanTime = select('Escanear solo', 'scan', SCAN_TIMES, String(settings.scanMinutes));
  $('select', scanTime).addEventListener('change', async (event) => {
    try {
      await api('PATCH', '/settings', { scanMinutes: Number(event.target.value) });
      toast('Cambios guardados');
    } catch (error) {
      toast(error.message);
      await render();
    }
  });
  return [
    h(
      'div',
      { class: 'bar' },
      h('h2', {}, 'Orígenes'),
      button('Añadir origen', () => editSource(null), 'primary'),
    ),
    sources.length === 0
      ? h(
          'p',
          { class: 'empty' },
          'Un origen es el sitio donde están los paquetes: una carpeta, un NAS o un servidor web. Añade el primero para llenar el catálogo.',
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
                    'toda la biblioteca',
                ),
                source.kind === 'http'
                  ? null
                  : h('p', {}, `Último escaneo: ${date(source.scannedAt).toLowerCase()}`),
              ],
              button('Probar', async () =>
                toast((await api('POST', `/sources/${source.id}/test`)).message),
              ),
              source.kind === 'http'
                ? null
                : button('Escanear', async () => {
                    await api('POST', `/sources/${source.id}/scan`);
                    toast('Escaneo en marcha. Síguelo en Trabajos.');
                  }),
              button('Editar', () => editSource(source)),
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
            'Al escanear entran los paquetes nuevos y se avisa de los que ya no están.',
          ),
        )
      : null,
  ];
}

function sourceField({ label, name, attributes = {}, hint = null }, source) {
  const { secret, multiline, options, checkbox, ...rest } = attributes;
  // Un campo con valor de ejemplo ya indica qué se usa si se deja vacío.
  const caption = rest.required || rest.placeholder ? label : `${label} (opcional)`;
  const value = secret ? undefined : source?.config[name];
  const stored = secret && source?.storedSecrets.includes(name);
  const help = stored ? 'Hay un valor guardado. Déjalo vacío para conservarlo.' : hint;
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
          if (at < 1) throw new Error(`Falta «:» en la cabecera «${line}».`);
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
    'Tipo',
    'kind',
    Object.entries(KINDS).map(([value, { label }]) => [value, label]),
    kind,
  );
  $('select', kindSelect).addEventListener('change', (event) =>
    editSource(null, event.target.value),
  );
  openDialog(
    source ? source.name : 'Añadir origen',
    form(
      source ? 'Guardar cambios' : 'Añadir',
      async (data) => {
        const body = { name: data.get('name'), config: readSource(kind, data) };
        if (source) await api('PATCH', `/sources/${source.id}`, body);
        else await api('POST', '/sources', { ...body, kind });
        closeDialog();
        toast(source ? 'Cambios guardados' : 'Origen añadido. Pruébalo antes de escanear.');
        await render();
      },
      source ? null : kindSelect,
      field('Nombre', 'name', { required: true, value: source?.name }),
      ...KINDS[kind].fields.map((definition) => sourceField(definition, source)),
    ),
    source &&
      button(
        'Eliminar origen',
        async () => {
          if (
            !confirm(
              `¿Eliminar «${source.name}» y quitar sus juegos del catálogo? Los ficheros no se borran.`,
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
const shownState = ({ connected, pending, jobs }) =>
  JSON.stringify([
    connected,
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

async function devicesView() {
  await loadConsoles();
  const list = [...consoles.values()].sort((a, b) => b.connected - a.connected);
  return [
    h(
      'div',
      { class: 'bar' },
      h('h2', {}, 'Consolas'),
      button('Conectar consola', connectConsole, 'primary'),
    ),
    list.length === 0
      ? h(
          'p',
          { class: 'empty' },
          'Todavía no hay consolas. Abre Vault5 en la PS5, elige este servidor y entra con el QR o con tu cuenta.',
        )
      : cards(
          list.map((device) =>
            card(
              device.name,
              [
                h(
                  'p',
                  { class: device.connected ? 'good' : '' },
                  device.connected
                    ? 'Conectada'
                    : device.lastSeenAt === null
                      ? 'Sin conexión. Todavía no se ha usado.'
                      : `Sin conexión. Último uso: ${date(device.lastSeenAt)}.`,
                ),
                h(
                  'p',
                  {},
                  [
                    device.username && `Cuenta: ${device.username}.`,
                    `Añadida: ${date(device.createdAt)}.`,
                  ]
                    .filter(Boolean)
                    .join(' '),
                ),
                device.pending > 0
                  ? h('p', {}, 'Esperando a que la consola recoja lo que le has mandado.')
                  : null,
                device.jobs.length > 0
                  ? h('div', { class: 'stack jobs' }, device.jobs.map(consoleJob))
                  : null,
              ],
              button(
                'Desconectar',
                async () => {
                  if (
                    !confirm(`¿Quitar el acceso a «${device.name}»? Tendrá que volver a entrar.`)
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
    'Conectar consola',
    h(
      'p',
      {},
      'En la PS5, abre Vault5, entra en Servidores y elige este servidor. Escanea el QR con el móvil o escribe aquí el código que aparece debajo.',
    ),
    codeForm(cancelButton()),
  );
}

const codeForm = (cancel) =>
  buildForm(
    'Continuar',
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
      field('Código', 'code', {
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
      h('div', { class: 'bar' }, h('h2', {}, 'Conectar una consola')),
      h('p', { class: 'hint' }, 'Escribe el código que muestra Vault5 en la PS5.'),
      h('div', { class: 'narrow' }, codeForm(null)),
    ];
  }
  const { deviceName } = await api('GET', `/api/v1/login-requests/${encodeURIComponent(code)}`);
  const answer = (approve, message) => async () => {
    await api('POST', `/api/v1/login-requests/${encodeURIComponent(code)}`, { approve });
    $('#view').replaceChildren(
      h('h2', {}, message),
      h('p', { class: 'hint' }, 'Ya puedes cerrar esta página.'),
    );
  };
  return [
    h(
      'div',
      { class: 'stack narrow' },
      h('h2', {}, `¿Conectar «${deviceName}»?`),
      h(
        'p',
        {},
        `Podrá ver la biblioteca e instalar juegos con la cuenta de ${account.username}. Comprueba que la consola muestra este código:`,
      ),
      h('p', { class: 'code' }, `${code.slice(0, 4)} ${code.slice(4)}`),
      h(
        'div',
        { class: 'row' },
        button('Conectar', answer(true, 'Consola conectada'), 'primary'),
        button('No es mía', answer(false, 'Acceso rechazado')),
      ),
    ),
  ];
}

// --- Cuentas ---

const ROLES = [
  ['user', 'Usuario'],
  ['admin', 'Administrador'],
];

/** Una frase con lo que no puede ver una cuenta. */
function limits({ maxAge, hiddenGames }) {
  const hidden = hiddenGames.length;
  const parts = [
    maxAge === null ? null : `Solo ve juegos hasta ${maxAge} años`,
    hidden === 0 ? null : `${countGames(hidden)} ${hidden === 1 ? 'oculto' : 'ocultos'}`,
  ].filter(Boolean);
  return parts.length === 0 ? 'Ve toda la biblioteca.' : `${parts.join('. ')}.`;
}

async function usersView() {
  const users = await api('GET', '/users');
  return [
    h(
      'div',
      { class: 'bar' },
      h('h2', {}, 'Cuentas'),
      button('Añadir cuenta', () => editUser(null), 'primary'),
    ),
    h(
      'p',
      { class: 'hint' },
      'Los usuarios entran desde la consola para ver e instalar los juegos. Los administradores, además, usan este panel.',
    ),
    cards(
      users.map((user) =>
        card(
          user.username,
          [
            h('p', {}, `${new Map(ROLES).get(user.role)}. Creada: ${date(user.createdAt)}.`),
            user.role === 'user' ? h('p', {}, limits(user)) : null,
          ],
          button('Editar', () => editUser(user)),
          user.username === account.username
            ? null
            : button(
                'Eliminar',
                async () => {
                  if (
                    !confirm(
                      `¿Eliminar la cuenta de «${user.username}» y desconectar sus consolas?`,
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
  const roles = select('Tipo de cuenta', 'role', ROLES, user?.role ?? 'user');
  const permissions = h(
    'fieldset',
    { class: 'stack' },
    h('legend', {}, 'Qué puede ver'),
    select(
      'Límite de edad',
      'maxAge',
      [
        ['', 'Sin límite'],
        ...AGES.slice(0, -1).map((age) => [String(age), `Juegos hasta ${age} años`]),
      ],
      String(user?.maxAge ?? ''),
    ),
    h(
      'p',
      { class: 'hint' },
      'Con un límite tampoco ve los juegos sin edad indicada. La edad se lee del paquete o de PlayStation Store, y se puede cambiar en cada ficha.',
    ),
    gameChecklist('Juegos ocultos', hidden),
  );
  const update = () => (permissions.hidden = $('select', roles).value === 'admin');
  $('select', roles).addEventListener('change', update);
  update();
  openDialog(
    user ? user.username : 'Añadir cuenta',
    form(
      user ? 'Guardar cambios' : 'Añadir',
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
        if (own && password) return showLogin('Contraseña cambiada. Entra con la nueva.', false);
        toast(user ? 'Cambios guardados' : 'Cuenta añadida');
        await render();
      },
      user
        ? null
        : field('Usuario', 'username', {
            required: true,
            maxlength: 40,
            autocomplete: 'off',
            autocapitalize: 'none',
          }),
      field(
        user ? 'Contraseña nueva' : 'Contraseña',
        'password',
        { type: 'password', required: !user, minlength: 8, autocomplete: 'new-password' },
        user ? 'Déjala vacía para no cambiarla.' : 'Al menos 8 caracteres.',
      ),
      roles,
      permissions,
    ),
  );
}

// --- Trabajos ---

const JOB_STATES = {
  queued: 'En espera',
  running: 'En marcha',
  completed: 'Completado',
  failed: 'Error',
  cancelled: 'Cancelado',
};

async function jobsView() {
  for (const job of await api('GET', '/jobs')) jobs.set(job.id, job);
  const list = [...jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return [
    h('div', { class: 'bar' }, h('h2', {}, 'Trabajos')),
    list.length === 0
      ? h(
          'p',
          { class: 'empty' },
          'Aquí verás los escaneos, las verificaciones y las búsquedas de fichas.',
        )
      : cards(
          list.map((job) =>
            card(
              job.label,
              [
                h(
                  'p',
                  { class: { completed: 'good', failed: 'bad' }[job.state] },
                  [JOB_STATES[job.state], job.message].filter(Boolean).join(': '),
                ),
                job.state === 'running'
                  ? h('progress', { max: 1, value: job.progress, 'aria-label': job.label })
                  : null,
              ],
              job.finishedAt === null
                ? button('Cancelar', () => api('DELETE', `/jobs/${job.id}`))
                : null,
            ),
          ),
        ),
  ];
}

// --- Copias de seguridad ---

const BACKUP_KINDS = {
  manual: 'Hecha a mano',
  auto: 'Automática',
  previa: 'Hecha antes de restaurar otra',
  subida: 'Subida desde un fichero',
};
const BACKUP_TIMES = [
  ['0', 'Solo a mano'],
  ['1', 'Cada día'],
  ['7', 'Cada semana'],
  ['30', 'Cada mes'],
];

/** Con un enlace normal no se podría enviar la sesión. */
async function downloadBackup({ name }) {
  const response = await fetch(`${API}/backups/${name}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error(`No se pudo descargar la copia (HTTP ${response.status}).`);
  const url = URL.createObjectURL(await response.blob());
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function restoreBackup(backup) {
  openDialog(
    '¿Restaurar esta copia?',
    h(
      'p',
      {},
      `El catálogo, las imágenes, las cuentas, los orígenes y los ajustes volverán a estar como el ${date(backup.createdAt)}.`,
    ),
    h(
      'p',
      { class: 'hint' },
      'Antes se guarda una copia de lo que hay ahora. Al terminar tendrás que entrar con la contraseña que tenías entonces, y las consolas conectadas después tendrán que volver a entrar.',
    ),
    form('Restaurar', async () => {
      await api('POST', `/backups/${backup.name}/restore`);
      closeDialog();
      showLogin('Copia restaurada. Vuelve a entrar.', false);
    }),
  );
}

function uploadBackup() {
  const input = h('input', { type: 'file', accept: '.sqlite' });
  const label = h('button', { type: 'button', onclick: () => input.click() }, 'Subir copia');
  input.addEventListener('change', async () => {
    const [file] = input.files;
    if (!file) return;
    label.disabled = true;
    try {
      // Sin tipo: el navegador podría darle uno que el servidor no espera.
      await api('POST', '/backups/upload', file.slice(0, file.size, 'application/octet-stream'));
      toast('Copia subida. Ya puedes restaurarla.');
    } catch (error) {
      toast(error.message);
    }
    await render();
  });
  return label;
}

async function backupsView() {
  const [backups, settings] = await Promise.all([api('GET', '/backups'), api('GET', '/settings')]);
  const schedule = select('Hacer copias', 'backup', BACKUP_TIMES, String(settings.backupDays));
  $('select', schedule).addEventListener('change', async (event) => {
    try {
      await api('PATCH', '/settings', { backupDays: Number(event.target.value) });
      toast('Cambios guardados');
    } catch (error) {
      toast(error.message);
      await render();
    }
  });
  return [
    h(
      'div',
      { class: 'bar' },
      h('h2', {}, 'Copias de seguridad'),
      uploadBackup(),
      button(
        'Hacer copia ahora',
        async () => {
          await api('POST', '/backups');
          toast('Copia hecha');
          await render();
        },
        'primary',
      ),
    ),
    h(
      'p',
      { class: 'hint' },
      'Guardan el catálogo, las imágenes, las cuentas, los orígenes y los ajustes, pero no los juegos. Descarga alguna de vez en cuando: si se rompe el disco del servidor, se pierden con él. Para usarla en otro servidor hace falta la misma VAULT5_SECRET_KEY.',
    ),
    backups.length === 0
      ? h('p', { class: 'empty' }, 'Todavía no hay ninguna copia.')
      : cards(
          backups.map((backup) =>
            card(
              date(backup.createdAt),
              h('p', {}, `${BACKUP_KINDS[backup.kind]}. ${size(backup.sizeBytes)}.`),
              button('Restaurar', () => restoreBackup(backup)),
              button('Descargar', () => downloadBackup(backup)),
              button(
                'Eliminar',
                async () => {
                  if (!confirm(`¿Eliminar la copia del ${date(backup.createdAt)}?`)) return;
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
        'Se conservan las 7 últimas automáticas. Las demás no se borran solas.',
      ),
    ),
  ];
}

/** `EventSource` no permite cabeceras, así que el flujo SSE se lee con fetch. */
async function followEvents() {
  eventsAbort?.abort();
  const controller = new AbortController();
  eventsAbort = controller;
  while (!controller.signal.aborted) {
    try {
      const response = await fetch(`${API}/events`, {
        headers: { authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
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
    await new Promise((resolve) => setTimeout(resolve, 3000));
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
  if (route().name !== 'consolas' || $('#dialog').open) return;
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
  jobs.set(job.id, job);
  const { name } = route();
  if (name === 'trabajos') return render();
  if (job.finishedAt === null) return;
  toast(`${job.label}: ${job.message}`);
  const busy = dirty || $('#dialog').open || $('#view input:focus');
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
  trabajos: jobsView,
  colecciones: collectionsView,
  copias: backupsView,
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

let renders = 0;

async function render() {
  const current = (renders += 1);
  const { name, id } = route();
  for (const link of document.querySelectorAll('.top nav a')) {
    const section = ['juego', 'sueltos'].includes(name) ? 'biblioteca' : name;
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
    dirty = false;
    if (focused) $(`#view [name="${focused}"]`)?.focus();
  } catch (error) {
    if (current !== renders) return;
    $('#view').replaceChildren(
      h('p', { class: 'error' }, error.message),
      button('Reintentar', () => render()),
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

function showApp() {
  const isAdmin = account.role === 'admin';
  $('#login').hidden = true;
  $('#app').hidden = false;
  $('.top nav').hidden = !isAdmin;
  render();
  if (!isAdmin) return;
  loadConsoles().catch(() => undefined);
  followEvents();
  fetch('/api/v1/health')
    .then((response) => response.json())
    .then(({ version }) => ($('#version').textContent = `v${version}`))
    .catch(() => undefined);
}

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
