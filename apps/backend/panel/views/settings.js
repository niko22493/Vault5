import { api } from '../api.js';
import { $, button, field, h, pageForm, select, toast } from '../dom.js';
import { changeLanguage, language, t } from '../i18n.js';
import { render } from '../navigation.js';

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

export async function settingsView() {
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
