import { $, button, h } from './dom.js';
import { t } from './i18n.js';
import { state } from './state.js';

/** Las rellena panel.js: así las secciones pueden usar `render` sin conocerse entre ellas. */
export const views = {};

/** La dirección manda: así funcionan el botón Atrás y los marcadores. Ejemplo: #juego/abc. */
export function route(hash = window.location.hash) {
  const [name, id = ''] = hash.slice(1).split('/');
  // Con una cuenta normal solo se pueden conectar consolas.
  if (state.account && state.account.role !== 'admin')
    return { name: 'entrar', id: name === 'entrar' ? id : '' };
  return Object.hasOwn(views, name) ? { name, id } : { name: 'biblioteca', id: '' };
}

/** La pestaña de las vistas que no tienen una propia. */
const PARENTS = {
  ...{ juego: 'biblioteca', sueltos: 'biblioteca' },
  ...{ consola: 'consolas', historial: 'consolas' },
};
let renders = 0;

export async function render() {
  const current = (renders += 1);
  const { name, id } = route();
  if (name !== 'juego' || id !== state.draft?.id) state.draft = null;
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

window.history.scrollRestoration = 'manual';
let libraryScroll = 0;
window.addEventListener('hashchange', async (event) => {
  if (state.token === null) return;
  if (route(new URL(event.oldURL).hash).name === 'biblioteca') libraryScroll = window.scrollY;
  const { name } = route();
  // Al volver de una ficha se sigue por donde se iba.
  const top = name === 'biblioteca' ? libraryScroll : 0;
  await render();
  window.scrollTo(0, top);
  $('#view').focus({ preventScroll: true });
});
