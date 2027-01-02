import { API, sessionExpired } from './api.js';
import { $, toast } from './dom.js';
import { language } from './i18n.js';
import { render, route } from './navigation.js';
import { consoles, state } from './state.js';
import { shownState } from './views/devices.js';
import { jobText } from './views/jobs.js';

/** Entre un intento y otro de recuperar los avisos en directo. */
const MIN_WAIT_MS = 3000;

const MAX_WAIT_MS = 30_000;
let connection = null;

export const stopEvents = () => connection?.abort();

/** `EventSource` no permite cabeceras, así que el flujo SSE se lee con fetch. */
export async function followEvents() {
  stopEvents();
  const controller = new AbortController();
  connection = controller;
  let wait = MIN_WAIT_MS;
  while (!controller.signal.aborted) {
    try {
      const response = await fetch(`${API}/events`, {
        headers: { authorization: `Bearer ${state.token}`, 'accept-language': language },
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
  const busy = state.draft !== null || $('#dialog').open || $('#view input:focus');
  if (!busy && (name === 'biblioteca' || name === 'juego')) render();
}
