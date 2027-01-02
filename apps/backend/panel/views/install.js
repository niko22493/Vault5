import { api } from '../api.js';
import { button, cancelButton, closeDialog, form, h, openDialog, select, toast } from '../dom.js';
import { isNewer, size } from '../format.js';
import { fileState } from '../games.js';
import { t } from '../i18n.js';
import { consoles } from '../state.js';
import { addonName } from './addons.js';
import { loadConsoles } from './devices.js';

/** Elige una consola conectada y qué paquetes instalar en ella. */
export async function installGame(game) {
  await loadConsoles();
  const online = [...consoles.values()].filter(({ connected }) => connected);
  if (online.length === 0) {
    openDialog(
      t`Ninguna consola conectada`,
      h('p', {}, t`Abre Vault5 en la PS5 y déjalo en pantalla. En unos segundos aparecerá aquí.`),
      h(
        'div',
        { class: 'row' },
        button(t`Volver a mirar`, () => installGame(game), 'primary'),
        cancelButton(),
      ),
    );
    return;
  }
  // De las actualizaciones basta con la más nueva, que es la primera.
  const unusable = ({ missing, integrity }) => missing || integrity === 'mismatch';
  const newest = game.addons.find((addon) => addon.kind === 'update' && !unusable(addon));
  const files = new Map([game, ...game.addons].map((file) => [file.id, file]));
  const warning = h('p', { class: 'warning', role: 'status' });
  /** El paquete más exigente de los marcados, comparado con la consola elegida. */
  const checkFirmware = (data) => {
    const firmware = consoles.get(data.get('device'))?.info?.firmware;
    const required = [...(data.has('game') ? [game.id] : []), ...data.getAll('addon')]
      .map((id) => files.get(id).minFirmware)
      .filter(Boolean)
      .reduce((highest, item) => (highest && isNewer(highest, item) ? highest : item), null);
    warning.textContent =
      firmware && required && isNewer(required, firmware)
        ? t`Pide el firmware ${required} y esa consola tiene el ${firmware}. Si no está adaptado, se instalará pero no se abrirá.`
        : '';
  };
  const option = (name, value, label, file, checked) => {
    const broken = unusable(file);
    return h(
      'label',
      { class: 'check' },
      h('input', { type: 'checkbox', name, value, checked: checked && !broken, disabled: broken }),
      `${label} (${size(file.sizeBytes)})`,
      broken ? fileState(file) : null,
    );
  };
  const chooser = form(
    t`Instalar`,
    async (data) => {
      const id = data.get('device');
      await api('POST', `/devices/${id}/installs`, {
        gameId: game.id,
        game: data.has('game'),
        addonIds: data.getAll('addon'),
      });
      closeDialog();
      toast(t`Enviado a ${consoles.get(id).name}. Síguelo en Consolas.`);
    },
    select(
      t`Consola`,
      'device',
      online.map(({ id, name, username }) => [id, username ? t`${name}, de ${username}` : name]),
    ),
    option('game', 'on', t`Juego`, game, true),
    ...game.addons.map((addon) =>
      option('addon', addon.id, addonName(addon), addon, addon === newest),
    ),
    warning,
  );
  chooser.addEventListener('change', () => checkFirmware(new FormData(chooser)));
  checkFirmware(new FormData(chooser));
  openDialog(t`Instalar ${game.title}`, chooser);
}
