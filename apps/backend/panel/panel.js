/** Panel sin dependencias ni compilación. Todo el texto se inserta como texto, nunca como HTML. */
const API = '/api/v1/admin';
const TOKEN_KEY = 'vault5-admin';
const $ = (selector, root = document) => root.querySelector(selector);

// Se borra al cerrar la pestaña.
let token = sessionStorage.getItem(TOKEN_KEY);
let view = 'games';
let sources = [];
let eventsAbort = null;
const jobs = new Map();
const catalog = { q: '', page: 1 };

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

function form(submitLabel, onSubmit, ...fields) {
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
    h('div', { class: 'row' }, submit, cancelButton()),
  );
}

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

const table = (headers, rows) =>
  h(
    'div',
    { class: 'table' },
    h(
      'table',
      {},
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          headers.map((text) => h('th', { scope: 'col' }, text)),
        ),
      ),
      h(
        'tbody',
        {},
        rows.map((cells) =>
          h(
            'tr',
            {},
            cells.map((cell) => h('td', {}, cell)),
          ),
        ),
      ),
    ),
  );

// --- Juegos ---

const INTEGRITY = {
  unverified: ['Sin verificar', ''],
  verified: ['Verificado', 'good'],
  mismatch: ['No coincide', 'bad'],
};

async function gamesView() {
  const query = new URLSearchParams({ q: catalog.q, page: catalog.page, pageSize: 50 });
  const [page] = await Promise.all([api('GET', `/games?${query}`), loadSources()]);
  const search = h('input', {
    type: 'search',
    'aria-label': 'Buscar juegos',
    placeholder: 'Título o ID',
    value: catalog.q,
    onchange: (event) => {
      catalog.q = event.target.value;
      catalog.page = 1;
      render();
    },
  });
  const goTo = (number) => () => {
    catalog.page = number;
    return render();
  };
  const empty =
    catalog.q !== ''
      ? 'Ningún juego coincide con la búsqueda.'
      : sources.length === 0
        ? 'El catálogo está vacío. Empieza por añadir un origen en la pestaña Orígenes.'
        : 'El catálogo está vacío. Escanea un origen o añade un juego por su ruta.';
  const previous = button('Anterior', goTo(page.page - 1));
  const next = button('Siguiente', goTo(page.page + 1));
  previous.disabled = page.page <= 1;
  next.disabled = page.page >= page.totalPages;
  return [
    h(
      'div',
      { class: 'bar' },
      h('h2', {}, 'Juegos'),
      search,
      sources.length > 0 ? button('Añadir juego', addGame, 'primary') : null,
    ),
    page.items.length === 0
      ? h('p', { class: 'empty' }, empty)
      : table(
          ['', 'Título', 'ID', 'Versión', 'Tamaño', 'Integridad', ''],
          page.items.map((game) => {
            const [label, tone] = INTEGRITY[game.integrity];
            return [
              game.coverPath
                ? h('img', { src: game.coverPath, alt: '', loading: 'lazy' })
                : h('span', { class: 'no-cover' }),
              game.title,
              game.titleId ?? '',
              game.version ?? '',
              size(game.sizeBytes),
              h('span', { class: tone }, label),
              button('Editar', () => editGame(game)),
            ];
          }),
        ),
    page.totalPages > 1
      ? h('div', { class: 'bar' }, previous, `Página ${page.page} de ${page.totalPages}`, next)
      : null,
  ];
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
        await api('POST', '/games', {
          sourceId: data.get('sourceId'),
          path: data.get('path'),
          ...Object.fromEntries(optional.map((key) => [key, data.get(key)])),
        });
        closeDialog();
        toast('Juego añadido');
        await render();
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

function editGame(game) {
  const cover = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp' });
  const notes = h('textarea', { name: 'notes' });
  notes.value = game.notes;
  openDialog(
    game.title,
    h('p', { class: 'hint' }, game.path),
    form(
      'Guardar cambios',
      async (data) => {
        await api('PATCH', `/games/${game.id}`, Object.fromEntries(data));
        if (cover.files[0]) await api('PUT', `/games/${game.id}/cover`, cover.files[0]);
        closeDialog();
        toast('Cambios guardados');
        await render();
      },
      field('Título', 'title', { value: game.title, required: true }),
      field('ID', 'titleId', { value: game.titleId, maxlength: 9 }),
      field('Versión', 'version', { value: game.version }),
      select(
        'Plataforma',
        'platform',
        [
          ['ps4', 'PS4'],
          ['ps5', 'PS5'],
        ],
        game.platform,
      ),
      h('label', {}, 'Notas', notes),
      field('SHA-256 de referencia', 'sha256', { value: game.sha256, pattern: '[0-9a-fA-F]{64}' }),
      h('label', {}, 'Carátula nueva', cover),
    ),
    h(
      'div',
      { class: 'row' },
      button('Verificar integridad', async () => {
        await api('POST', `/games/${game.id}/verify`);
        closeDialog();
        toast('Verificación en marcha. Síguela en Trabajos.');
      }),
      button(
        'Quitar del catálogo',
        async () => {
          if (!confirm(`¿Quitar «${game.title}» del catálogo? El fichero no se borra.`)) return;
          await api('DELETE', `/games/${game.id}`);
          closeDialog();
          await render();
        },
        'danger',
      ),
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
      : table(
          ['Nombre', 'Tipo', 'Dirección', ''],
          sources.map((source) => [
            source.name,
            KINDS[source.kind].label,
            source.config.baseUrl ||
              [source.config.host, source.config.share, source.config.path]
                .filter(Boolean)
                .join('/') ||
              'Toda la biblioteca',
            h(
              'div',
              {},
              button('Probar', async () =>
                toast((await api('POST', `/sources/${source.id}/test`)).message),
              ),
              ' ',
              source.kind === 'http'
                ? null
                : button('Escanear', async () => {
                    await api('POST', `/sources/${source.id}/scan`);
                    toast('Escaneo en marcha. Síguelo en Trabajos.');
                  }),
              ' ',
              button('Editar', () => editSource(source)),
            ),
          ]),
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
      : table(
          ['Nombre', 'Emparejada', 'Último uso', ''],
          devices.map((device) => [
            device.name,
            date(device.createdAt),
            date(device.lastSeenAt),
            button(
              'Revocar',
              async () => {
                if (!confirm(`¿Revocar el acceso de «${device.name}»?`)) return;
                await api('DELETE', `/devices/${device.id}`);
                await render();
              },
              'danger',
            ),
          ]),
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
      ? h('p', { class: 'empty' }, 'Aquí verás los escaneos y las verificaciones.')
      : table(
          ['Trabajo', 'Estado', 'Detalle', ''],
          list.map((job) => [
            job.label,
            h(
              'span',
              { class: { completed: 'good', failed: 'bad' }[job.state] },
              JOB_STATES[job.state],
            ),
            h(
              'div',
              {},
              job.message,
              job.state === 'running'
                ? h('progress', { max: 1, value: job.progress, 'aria-label': job.label })
                : null,
            ),
            job.finishedAt === null
              ? button('Cancelar', () => api('DELETE', `/jobs/${job.id}`))
              : '',
          ]),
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
  if (view === 'jobs') render();
  else if (job.finishedAt !== null) {
    toast(`${job.label}: ${job.message}`);
    if (view === 'games' && !$('#dialog').open) render();
  }
}

// --- Navegación ---

const views = { games: gamesView, sources: sourcesView, devices: devicesView, jobs: jobsView };
let renders = 0;

async function render() {
  const current = (renders += 1);
  for (const tab of document.querySelectorAll('[data-view]')) {
    if (tab.dataset.view === view) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  try {
    const content = await views[view]();
    // Una respuesta lenta no debe pisar la vista que se abrió después.
    if (current === renders) $('#view').replaceChildren(...content.filter(Boolean));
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
for (const tab of document.querySelectorAll('[data-view]')) {
  tab.addEventListener('click', () => {
    view = tab.dataset.view;
    render();
  });
}

if (token) showApp();
else showLogin();
