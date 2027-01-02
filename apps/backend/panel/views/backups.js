import { api, API } from '../api.js';
import { $, button, card, cards, closeDialog, form, h, openDialog, select, toast } from '../dom.js';
import { date, size } from '../format.js';
import { language, t } from '../i18n.js';
import { render } from '../navigation.js';
import { showLogin } from '../panel.js';
import { state } from '../state.js';

const BACKUP_KINDS = {
  manual: t`Hecha a mano`,
  auto: t`Automática`,
  previa: t`Hecha antes de restaurar otra`,
  subida: t`Subida desde un fichero`,
};

const BACKUP_TIMES = [
  ['0', t`Solo a mano`],
  ['1', t`Cada día`],
  ['7', t`Cada semana`],
  ['30', t`Cada mes`],
];

/** Con un enlace normal no se podría enviar la sesión. */
async function downloadBackup({ name }) {
  const response = await fetch(`${API}/backups/${name}`, {
    headers: { authorization: `Bearer ${state.token}`, 'accept-language': language },
  });
  if (!response.ok) throw new Error(t`No se pudo descargar la copia (HTTP ${response.status}).`);
  const url = URL.createObjectURL(await response.blob());
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function restoreBackup(backup) {
  openDialog(
    t`¿Restaurar esta copia?`,
    h(
      'p',
      {},
      t`El catálogo, las imágenes, las cuentas, los orígenes y los ajustes volverán a estar como el ${date(backup.createdAt)}.`,
    ),
    h(
      'p',
      { class: 'hint' },
      t`Antes se guarda una copia de lo que hay ahora. Al terminar tendrás que entrar con la contraseña que tenías entonces, y las consolas conectadas después tendrán que volver a entrar.`,
    ),
    form(t`Restaurar`, async () => {
      await api('POST', `/backups/${backup.name}/restore`);
      closeDialog();
      showLogin(t`Copia restaurada. Vuelve a entrar.`, false);
    }),
  );
}

function uploadBackup() {
  const input = h('input', { type: 'file', accept: '.sqlite' });
  const label = h('button', { type: 'button', onclick: () => input.click() }, t`Subir copia`);
  input.addEventListener('change', async () => {
    const [file] = input.files;
    if (!file) return;
    label.disabled = true;
    try {
      // Sin tipo: el navegador podría darle uno que el servidor no espera.
      await api('POST', '/backups/upload', file.slice(0, file.size, 'application/octet-stream'));
      toast(t`Copia subida. Ya puedes restaurarla.`);
    } catch (error) {
      toast(error.message);
    }
    await render();
  });
  return label;
}

export async function backupsView() {
  const [backups, settings] = await Promise.all([api('GET', '/backups'), api('GET', '/settings')]);
  const schedule = select(t`Hacer copias`, 'backup', BACKUP_TIMES, String(settings.backupDays));
  $('select', schedule).addEventListener('change', async (event) => {
    try {
      await api('PATCH', '/settings', { backupDays: Number(event.target.value) });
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
      h('h2', {}, t`Copias de seguridad`),
      uploadBackup(),
      button(
        t`Hacer copia ahora`,
        async () => {
          await api('POST', '/backups');
          toast(t`Copia hecha`);
          await render();
        },
        'primary',
      ),
    ),
    h(
      'p',
      { class: 'hint' },
      t`Guardan el catálogo, las imágenes, las cuentas, los orígenes y los ajustes, pero no los juegos. Descarga alguna de vez en cuando: si se rompe el disco del servidor, se pierden con él. Para usarla en otro servidor hace falta la misma VAULT5_SECRET_KEY.`,
    ),
    backups.length === 0
      ? h('p', { class: 'empty' }, t`Todavía no hay ninguna copia.`)
      : cards(
          backups.map((backup) =>
            card(
              date(backup.createdAt),
              h('p', {}, `${BACKUP_KINDS[backup.kind]}. ${size(backup.sizeBytes)}.`),
              button(t`Restaurar`, () => restoreBackup(backup)),
              button(t`Descargar`, () => downloadBackup(backup)),
              button(
                t`Eliminar`,
                async () => {
                  if (!confirm(t`¿Eliminar la copia del ${date(backup.createdAt)}?`)) return;
                  await api('DELETE', `/backups/${backup.name}`);
                  await render();
                },
                'danger',
              ),
            ),
          ),
        ),
    h(
      'div',
      { class: 'section scan' },
      schedule,
      h(
        'p',
        { class: 'hint' },
        t`Se conservan las 7 últimas automáticas. Las demás no se borran solas.`,
      ),
    ),
  ];
}
