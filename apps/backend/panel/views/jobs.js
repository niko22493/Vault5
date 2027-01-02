import { api } from '../api.js';
import { button, card, cards, h } from '../dom.js';
import { t } from '../i18n.js';

const JOB_STATES = {
  queued: t`En espera`,
  running: t`En marcha`,
  completed: t`Completado`,
  failed: t`Error`,
  cancelled: t`Cancelado`,
};

export const jobText = (job) => [JOB_STATES[job.state], job.message].filter(Boolean).join(': ');

export async function jobsView() {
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
