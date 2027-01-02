import { api } from '../api.js';
import { button, h } from '../dom.js';
import { date } from '../format.js';
import { t } from '../i18n.js';
import { render } from '../navigation.js';

const filters = { result: '', user: '', page: 1 };

const row = (entry) =>
  h(
    'tr',
    {},
    h(
      'td',
      {},
      entry.gameId === null ? entry.title : h('a', { href: `#juego/${entry.gameId}` }, entry.title),
      entry.failure && h('small', {}, entry.failure),
    ),
    h('td', { class: entry.failure ? 'bad' : 'good' }, entry.failure ? t`Falló` : t`Instalado`),
    h('td', {}, entry.device, entry.username && h('small', {}, entry.username)),
    h('td', {}, date(entry.at)),
  );

/** Con `device`, solo lo de esa consola. */
export async function activityView(device) {
  const query = new URLSearchParams(
    Object.entries({ ...filters, device }).filter(([, value]) => value !== ''),
  );
  const { items, page, total, totalPages, devices, usernames } = await api(
    'GET',
    `/activity?${query}`,
  );
  // Al vaciarlo o filtrarlo desde otra pestaña, la página en la que se estaba puede no existir.
  if (page > totalPages) {
    filters.page = totalPages;
    return activityView(device);
  }
  const goTo = (number) => () => {
    filters.page = number;
    window.scrollTo(0, 0);
    return render();
  };
  const choose = (label, name, options, current, onchange) =>
    h(
      'select',
      { name, 'aria-label': label, onchange },
      options.map(([value, text]) => h('option', { value, selected: value === current }, text)),
    );
  const change = ({ target }) => {
    filters[target.name] = target.value;
    filters.page = 1;
    render();
  };
  const previous = button(t`Anterior`, goTo(page - 1));
  const next = button(t`Siguiente`, goTo(page + 1));
  previous.disabled = page <= 1;
  next.disabled = page >= totalPages;
  const filtered = device !== '' || filters.result !== '' || filters.user !== '';
  const isEmpty = total === 0 && !filtered;
  return [
    h(
      'div',
      { class: 'bar' },
      h('h2', {}, t`Historial`),
      ...(isEmpty
        ? []
        : [
            choose(
              t`Resultado`,
              'result',
              [
                ['', t`Todo`],
                ['failed', t`Solo lo que falló`],
              ],
              filters.result,
              change,
            ),
            choose(
              t`Consola`,
              'device',
              [['', t`Todas las consolas`], ...devices.map(({ id, name }) => [id, name])],
              device,
              ({ target }) => {
                filters.page = 1;
                window.location.hash = target.value ? `historial/${target.value}` : 'historial';
              },
            ),
            choose(
              t`Cuenta`,
              'user',
              [['', t`Todas las cuentas`], ...usernames.map((name) => [name, name])],
              filters.user,
              change,
            ),
            button(
              t`Vaciar historial`,
              async () => {
                if (!confirm(t`¿Borrar todo el historial? Los juegos instalados no se tocan.`))
                  return;
                await api('DELETE', '/activity');
                Object.assign(filters, { result: '', user: '', page: 1 });
                if (device === '') await render();
                else window.location.hash = 'historial';
              },
              'danger',
            ),
          ]),
    ),
    items.length === 0
      ? h(
          'p',
          { class: 'empty' },
          filtered
            ? t`Nada coincide con los filtros.`
            : t`Aquí verás lo que se instale en las consolas a partir de ahora: quién, cuándo y, si falla, por qué.`,
        )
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
                [t`Juego`, t`Resultado`, t`Consola`, t`Cuándo`].map((name) =>
                  h('th', { scope: 'col' }, name),
                ),
              ),
            ),
            h('tbody', {}, items.map(row)),
          ),
        ),
    totalPages > 1
      ? h('div', { class: 'row pages' }, previous, t`Página ${page} de ${totalPages}`, next)
      : null,
  ];
}
