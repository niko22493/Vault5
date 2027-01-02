import { api } from '../api.js';
import {
  $,
  buildForm,
  button,
  cancelButton,
  card,
  cards,
  closeDialog,
  field,
  h,
  openDialog,
} from '../dom.js';
import { date, size } from '../format.js';
import { language, t } from '../i18n.js';
import { render } from '../navigation.js';
import { consoles, state } from '../state.js';
import { measure } from './stats.js';

export async function loadConsoles() {
  consoles.clear();
  for (const device of await api('GET', '/devices')) {
    consoles.set(device.id, { ...device, shown: shownState(device) });
  }
}

/** Lo que cambia la estructura de la ficha de una consola, no solo el avance. */
export const shownState = ({ connected, pending, jobs, revision }) =>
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
export async function deviceView(id) {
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
      h('a', { href: `#historial/${id}` }, t`Historial`),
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

export async function devicesView() {
  await loadConsoles();
  const list = [...consoles.values()].sort((a, b) => b.connected - a.connected);
  return [
    h(
      'div',
      { class: 'bar' },
      h('h2', {}, t`Consolas`),
      button(t`Historial`, () => {
        window.location.hash = 'historial';
      }),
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
export async function approveView(code) {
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
        t`Podrá ver la biblioteca e instalar juegos con la cuenta de ${state.account.username}. Comprueba que la consola muestra este código:`,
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
