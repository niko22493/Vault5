/** Panel sin dependencias ni compilación. Todo el texto se inserta como texto, nunca como HTML. */
import { api } from './api.js';
import { $ } from './dom.js';
import { followEvents, stopEvents } from './events.js';
import { language, translatePage } from './i18n.js';
import { render, route, views } from './navigation.js';
import { state, TOKEN_KEY } from './state.js';
import { activityView } from './views/activity.js';
import { looseView } from './views/addons.js';
import { backupsView } from './views/backups.js';
import { collectionsView } from './views/collections.js';
import { approveView, devicesView, deviceView, loadConsoles } from './views/devices.js';
import { gameView } from './views/game.js';
import { jobsView } from './views/jobs.js';
import { gamesView } from './views/library.js';
import { settingsView } from './views/settings.js';
import { sourcesView } from './views/sources.js';
import { statsView } from './views/stats.js';
import { usersView } from './views/users.js';

function showLogin(message = '', isError = true) {
  state.token = null;
  state.account = null;
  sessionStorage.removeItem(TOKEN_KEY);
  stopEvents();
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#login-reason').hidden = route().name !== 'entrar';
  $('#login .error').textContent = isError ? message : '';
  $('#login-note').textContent = isError ? '' : message;
}

window.addEventListener('session-ended', ({ detail }) => showLogin(detail.message, detail.isError));

/** El servidor habla en el idioma del primer administrador que entra, hasta que se elija otro. */
async function shareLanguage() {
  const settings = await api('GET', '/settings');
  if (settings.language === null) await api('PATCH', '/settings', { language });
}

function showApp() {
  const isAdmin = state.account.role === 'admin';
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

Object.assign(views, {
  biblioteca: gamesView,
  juego: gameView,
  sueltos: looseView,
  entrar: approveView,
  cuentas: usersView,
  origenes: sourcesView,
  consolas: devicesView,
  consola: deviceView,
  historial: activityView,
  trabajos: jobsView,
  colecciones: collectionsView,
  copias: backupsView,
  estadisticas: statsView,
  ajustes: settingsView,
});
translatePage();
$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  try {
    const session = await api('POST', '/api/v1/login', Object.fromEntries(new FormData(form)));
    state.token = session.token;
    state.account = session;
    sessionStorage.setItem(TOKEN_KEY, state.token);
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

if (state.token) {
  try {
    state.account = await api('GET', '/api/v1/session');
    showApp();
  } catch (error) {
    showLogin(error.message);
  }
} else showLogin();
