/** Panel sin dependencias ni compilación. Todo el texto se inserta como texto, nunca como HTML. */
const API = '/api/v1/admin';
const TOKEN_KEY = 'vault5-admin';
const $ = (selector, root = document) => root.querySelector(selector);

// Se borra al cerrar la pestaña.
let token = sessionStorage.getItem(TOKEN_KEY);
/** Hay cambios sin guardar en la ficha abierta: no se debe redibujar por su cuenta. */
let dirty = false;
let sources = [];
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

async function api(method, path, body) {
  const isFile = body instanceof window.Blob;
  const response = await fetch(API + path, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': isFile ? body.type : 'application/json' }),
    },
    body: body === undefined || isFile ? body : JSON.stringify(body),
  });
  if (response.status === 401) showLogin('El token no es válido.');
  if (response.status === 204) return null;
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message ?? `Error HTTP ${response.status}`);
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
    h('div', { class: 'row' }, actions),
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
const platformName = (platform) => new Map(PLATFORMS).get(platform);

const cover = (game) =>
  game.coverPath
    ? h('img', { class: 'cover', src: game.coverPath, alt: '', loading: 'lazy' })
    : h('span', { class: 'cover' }, game.title);

const gameCard = (game) =>
  h(
    'a',
    { class: 'game', href: `#juego/${game.id}` },
    cover(game),
    h('small', {}, game.genres[0] ?? platformName(game.platform)),
    game.title,
    h(
      'small',
      {},
      game.score === null ? null : h('span', { class: 'score' }, game.score),
      size(game.sizeBytes),
      game.integrity === 'mismatch' ? h('span', { class: 'bad' }, INTEGRITY.mismatch[0]) : null,
    ),
  );

async function gamesView() {
  const query = new URLSearchParams(Object.entries(catalog).filter(([, value]) => value !== ''));
  query.set('pageSize', 48);
  const [page, genres, info] = await Promise.all([
    api('GET', `/games?${query}`),
    api('GET', '/genres'),
    api('GET', '/info'),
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
  const { items } = await api('GET', `/games?ids=${encodeURIComponent(id)}`);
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
          h('span', {}, size(game.sizeBytes)),
          h('span', { class: tone }, integrity),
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
          button('Buscar ficha', () => findGameInfo(game), 'primary'),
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
    h('section', { class: 'section' }, h('h3', {}, 'Datos'), gameForm(game)),
    h(
      'section',
      { class: 'section' },
      h('h3', {}, 'Fichero'),
      h('p', { class: 'hint path' }, game.path),
      h(
        'div',
        { class: 'row' },
        button('Verificar integridad', async () => {
          await api('POST', `${path}/verify`);
          toast('Verificación en marcha. Síguela en Trabajos.');
        }),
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

function gameForm(game) {
  const area = (label, name, maxlength) => {
    const input = h('textarea', { name, maxlength });
    input.value = game[name];
    return h('label', { class: 'wide' }, label, input);
  };
  const number = (value) => (value === '' ? null : Number(value));
  const element = pageForm(
    'Guardar cambios',
    async (data) => {
      const { genres, year, score, ...fields } = Object.fromEntries(data);
      await api('PATCH', `/games/${game.id}`, {
        ...fields,
        genres: genres
          .split(',')
          .map((name) => name.trim())
          .filter(Boolean),
        year: number(year),
        score: number(score),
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

function addGame() {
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
    browser.replaceChildren(
      ...(folder === '' ? [] : [button('Subir un nivel', () => browse(parent))]),
      ...entries
        .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name))
        .map((entry) =>
          entry.type === 'directory'
            ? button(`${entry.name}/`, () => browse(entry.path))
            : button(`${entry.name} (${size(entry.size)})`, () => (path.value = entry.path)),
        ),
    );
  };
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
      sourceSelect,
      h('label', {}, 'Ruta dentro del origen', path),
      button('Explorar carpetas', () => browse('')),
      browser,
      field('Título', 'title', {}, 'Si lo dejas vacío, se lee del paquete o del nombre.'),
      field('SHA-256 de referencia', 'sha256', { pattern: '[0-9a-fA-F]{64}' }, 'Opcional.'),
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

async function sourcesView() {
  await loadSources();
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

async function devicesView() {
  const devices = await api('GET', '/devices');
  return [
    h(
      'div',
      { class: 'bar' },
      h('h2', {}, 'Consolas'),
      button('Emparejar consola', pairDevice, 'primary'),
    ),
    devices.length === 0
      ? h(
          'p',
          { class: 'empty' },
          'Todavía no hay consolas. Genera un código y escríbelo en la aplicación de la PS5.',
        )
      : cards(
          devices.map((device) =>
            card(
              device.name,
              h(
                'p',
                {},
                `Emparejada: ${date(device.createdAt)}. Último uso: ${date(device.lastSeenAt)}.`,
              ),
              button(
                'Revocar',
                async () => {
                  if (!confirm(`¿Revocar el acceso de «${device.name}»?`)) return;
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

async function pairDevice() {
  const { code, expiresAt } = await api('POST', '/pairing-codes');
  openDialog(
    'Emparejar consola',
    h('p', {}, 'Escribe este código en la PS5, en Servidores:'),
    h('p', { class: 'code' }, `${code.slice(0, 4)} ${code.slice(4)}`),
    h('p', { class: 'hint' }, `Sirve una sola vez y caduca el ${date(expiresAt)}.`),
    button(
      'Listo',
      async () => {
        closeDialog();
        await render();
      },
      'primary',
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
          const data = event.split('\n').find((line) => line.startsWith('data: '));
          if (data) onJob(JSON.parse(data.slice(6)));
        }
      }
    } catch {
      // Se reintenta abajo: el servidor puede estar reiniciándose.
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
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
  origenes: sourcesView,
  consolas: devicesView,
  trabajos: jobsView,
};

/** La dirección manda: así funcionan el botón Atrás y los marcadores. Ejemplo: #juego/abc. */
function route(hash = window.location.hash) {
  const [name, id = ''] = hash.slice(1).split('/');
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
    const selected = link.hash === `#${name === 'juego' ? 'biblioteca' : name}`;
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

function showLogin(message = '') {
  token = null;
  sessionStorage.removeItem(TOKEN_KEY);
  eventsAbort?.abort();
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#login .error').textContent = message;
}

function showApp() {
  $('#login').hidden = true;
  $('#app').hidden = false;
  render();
  followEvents();
  fetch('/api/v1/health')
    .then((response) => response.json())
    .then(({ version }) => ($('#version').textContent = `v${version}`))
    .catch(() => undefined);
}

$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  token = new FormData(event.target).get('token').trim();
  try {
    await api('GET', '/sources');
    sessionStorage.setItem(TOKEN_KEY, token);
    event.target.reset();
    showApp();
  } catch (error) {
    $('#login .error').textContent = error.message;
  }
});
$('#logout').addEventListener('click', () => showLogin());
if (token) showApp();
else showLogin();
