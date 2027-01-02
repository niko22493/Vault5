import { api } from '../api.js';
import {
  $,
  button,
  card,
  cards,
  closeDialog,
  field,
  form,
  h,
  openDialog,
  select,
  toast,
} from '../dom.js';
import { date } from '../format.js';
import { t } from '../i18n.js';
import { render } from '../navigation.js';
import { state } from '../state.js';

export const text = (label, name, attributes, hint) => ({ label, name, attributes, hint });

const KINDS = {
  http: {
    label: t`HTTP o HTTPS`,
    fields: [
      text(
        t`Dirección base`,
        'baseUrl',
        { type: 'url', required: true },
        t`Las rutas de los juegos parten de aquí.`,
      ),
      text(
        t`Cabeceras`,
        'headers',
        { secret: true, multiline: true },
        t`Una por línea. Ejemplo: Authorization: Bearer abc`,
      ),
    ],
  },
  smb: {
    label: t`SMB o Samba`,
    fields: [
      text(t`Servidor`, 'host', { required: true }),
      text(t`Recurso compartido`, 'share', { required: true }),
      text(t`Carpeta`, 'path'),
      text(t`Usuario`, 'username', { required: true }),
      text(t`Contraseña`, 'password', { secret: true, type: 'password' }),
      text(t`Dominio`, 'domain'),
      text(t`Puerto`, 'port', { type: 'number', placeholder: '445' }),
    ],
  },
  ftp: {
    label: t`FTP o FTPS`,
    fields: [
      text(t`Servidor`, 'host', { required: true }),
      text(t`Puerto`, 'port', { type: 'number', placeholder: '21' }),
      text(t`Carpeta`, 'path'),
      text(t`Usuario`, 'username', { placeholder: 'anonymous' }),
      text(t`Contraseña`, 'password', { secret: true, type: 'password' }),
      text(t`Cifrado`, 'security', {
        options: [
          ['none', t`Ninguno (FTP)`],
          ['explicit', t`FTPS explícito`],
          ['implicit', t`FTPS implícito`],
        ],
      }),
      text(t`Comprobar el certificado del servidor`, 'verifyCertificate', { checkbox: true }),
    ],
  },
  sftp: {
    label: 'SFTP',
    fields: [
      text(t`Servidor`, 'host', { required: true }),
      text(t`Puerto`, 'port', { type: 'number', placeholder: '22' }),
      text(t`Carpeta`, 'path'),
      text(t`Usuario`, 'username', { required: true }),
      text(t`Contraseña`, 'password', { secret: true, type: 'password' }),
      text(t`Clave privada`, 'privateKey', { secret: true, multiline: true }),
      text(t`Contraseña de la clave`, 'passphrase', { secret: true, type: 'password' }),
      text(
        t`Huella del servidor`,
        'hostFingerprint',
        {},
        t`Prueba la conexión para verla y cópiala aquí.`,
      ),
    ],
  },
  local: {
    label: t`Carpeta del servidor`,
    fields: [text(t`Subcarpeta`, 'path', {}, t`Dentro de la biblioteca montada en el contenedor.`)],
  },
};

export const loadSources = async () => (state.sources = await api('GET', '/sources'));

const SCAN_TIMES = [
  ['0', t`Solo a mano`],
  ['15', t`Cada 15 minutos`],
  ['60', t`Cada hora`],
  ['360', t`Cada 6 horas`],
  ['1440', t`Cada día`],
];

export async function sourcesView() {
  const [settings] = await Promise.all([api('GET', '/settings'), loadSources()]);
  const scanTime = select(t`Escanear solo`, 'scan', SCAN_TIMES, String(settings.scanMinutes));
  $('select', scanTime).addEventListener('change', async (event) => {
    try {
      await api('PATCH', '/settings', { scanMinutes: Number(event.target.value) });
      toast(t`Cambios guardados`);
    } catch (error) {
      toast(error.message);
      await render();
    }
  });
  return [
    h(
      'div',
      { class: 'bar' },
      h('h2', {}, t`Orígenes`),
      button(t`Añadir origen`, () => editSource(null), 'primary'),
    ),
    state.sources.length === 0
      ? h(
          'p',
          { class: 'empty' },
          t`Un origen es el sitio donde están los paquetes: una carpeta, un NAS o un servidor web. Añade el primero para llenar el catálogo.`,
        )
      : cards(
          state.sources.map((source) =>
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
                    t`toda la biblioteca`,
                ),
                source.locked
                  ? h(
                      'p',
                      { class: 'bad' },
                      t`Sus credenciales se guardaron con otra VAULT5_SECRET_KEY. Vuelve a escribirlas en Editar.`,
                    )
                  : null,
                source.kind === 'http'
                  ? null
                  : h(
                      'p',
                      {},
                      source.scannedAt === null
                        ? t`Todavía no se ha escaneado.`
                        : t`Último escaneo: ${date(source.scannedAt)}`,
                    ),
              ],
              button(t`Probar`, async () =>
                toast((await api('POST', `/sources/${source.id}/test`)).message),
              ),
              source.kind === 'http'
                ? null
                : button(t`Escanear`, async () => {
                    await api('POST', `/sources/${source.id}/scan`);
                    toast(t`Escaneo en marcha. Síguelo en Trabajos.`);
                  }),
              button(t`Editar`, () => editSource(source)),
            ),
          ),
        ),
    state.sources.some(({ kind }) => kind !== 'http')
      ? h(
          'div',
          { class: 'section scan' },
          scanTime,
          h(
            'p',
            { class: 'hint' },
            t`Al escanear entran los paquetes nuevos y se avisa de los que ya no están.`,
          ),
        )
      : null,
  ];
}

function sourceField({ label, name, attributes = {}, hint = null }, source) {
  const { secret, multiline, options, checkbox, ...rest } = attributes;
  // Un campo con valor de ejemplo ya indica qué se usa si se deja vacío.
  const caption = rest.required || rest.placeholder ? label : t`${label} (opcional)`;
  const value = secret ? undefined : source?.config[name];
  const stored = secret && source?.storedSecrets.includes(name);
  const help = stored ? t`Hay un valor guardado. Déjalo vacío para conservarlo.` : hint;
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
          if (at < 1) throw new Error(t`Falta «:» en la cabecera «${line}».`);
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
    t`Tipo`,
    'kind',
    Object.entries(KINDS).map(([value, { label }]) => [value, label]),
    kind,
  );
  $('select', kindSelect).addEventListener('change', (event) =>
    editSource(null, event.target.value),
  );
  openDialog(
    source ? source.name : t`Añadir origen`,
    form(
      source ? t`Guardar cambios` : t`Añadir`,
      async (data) => {
        const body = { name: data.get('name'), config: readSource(kind, data) };
        if (source) await api('PATCH', `/sources/${source.id}`, body);
        else await api('POST', '/sources', { ...body, kind });
        closeDialog();
        toast(source ? t`Cambios guardados` : t`Origen añadido. Pruébalo antes de escanear.`);
        await render();
      },
      source ? null : kindSelect,
      field(t`Nombre`, 'name', { required: true, value: source?.name }),
      ...KINDS[kind].fields.map((definition) => sourceField(definition, source)),
    ),
    source &&
      button(
        t`Eliminar origen`,
        async () => {
          if (
            !confirm(
              t`¿Eliminar «${source.name}» y quitar sus juegos del catálogo? Los ficheros no se borran.`,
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
