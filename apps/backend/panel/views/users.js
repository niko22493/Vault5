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
import { AGES } from '../games.js';
import { t } from '../i18n.js';
import { render } from '../navigation.js';
import { showLogin } from '../panel.js';
import { gameChecklist } from '../pickers.js';
import { state } from '../state.js';

const ROLES = [
  ['user', t`Usuario`],
  ['admin', t`Administrador`],
];

/** Una frase con lo que no puede ver una cuenta. */
function limits({ maxAge, hiddenGames }) {
  const hidden = hiddenGames.length;
  const parts = [
    maxAge === null ? null : t`Solo ve juegos hasta ${maxAge} años`,
    hidden === 0 ? null : hidden === 1 ? t`1 juego oculto` : t`${hidden} juegos ocultos`,
  ].filter(Boolean);
  return parts.length === 0 ? t`Ve toda la biblioteca.` : `${parts.join('. ')}.`;
}

export async function usersView() {
  const users = await api('GET', '/users');
  return [
    h(
      'div',
      { class: 'bar' },
      h('h2', {}, t`Cuentas`),
      button(t`Añadir cuenta`, () => editUser(null), 'primary'),
    ),
    h(
      'p',
      { class: 'hint' },
      t`Los usuarios entran desde la consola para ver e instalar los juegos. Los administradores, además, usan este panel.`,
    ),
    cards(
      users.map((user) =>
        card(
          user.username,
          [
            h('p', {}, t`${new Map(ROLES).get(user.role)}. Creada: ${date(user.createdAt)}.`),
            user.role === 'user' ? h('p', {}, limits(user)) : null,
          ],
          button(t`Editar`, () => editUser(user)),
          user.username === state.account.username
            ? null
            : button(
                t`Eliminar`,
                async () => {
                  if (
                    !confirm(
                      t`¿Eliminar la cuenta de «${user.username}» y desconectar sus consolas?`,
                    )
                  ) {
                    return;
                  }
                  await api('DELETE', `/users/${user.id}`);
                  await render();
                },
                'danger',
              ),
        ),
      ),
    ),
  ];
}

function editUser(user) {
  const hidden = new Set(user?.hiddenGames);
  const roles = select(t`Tipo de cuenta`, 'role', ROLES, user?.role ?? 'user');
  const permissions = h(
    'fieldset',
    { class: 'stack' },
    h('legend', {}, t`Qué puede ver`),
    select(
      t`Límite de edad`,
      'maxAge',
      [
        ['', t`Sin límite`],
        ...AGES.slice(0, -1).map((age) => [String(age), t`Juegos hasta ${age} años`]),
      ],
      String(user?.maxAge ?? ''),
    ),
    h(
      'p',
      { class: 'hint' },
      t`Con un límite tampoco ve los juegos sin edad indicada. La edad se lee del paquete o de PlayStation Store, y se puede cambiar en cada ficha.`,
    ),
    gameChecklist(t`Juegos ocultos`, hidden),
  );
  const update = () => (permissions.hidden = $('select', roles).value === 'admin');
  $('select', roles).addEventListener('change', update);
  update();
  openDialog(
    user ? user.username : t`Añadir cuenta`,
    form(
      user ? t`Guardar cambios` : t`Añadir`,
      async (data) => {
        const password = data.get('password');
        const own = user?.username === state.account.username;
        const maxAge = data.get('maxAge');
        const body = {
          role: data.get('role'),
          maxAge: maxAge === '' ? null : Number(maxAge),
          hiddenGames: [...hidden],
          ...(password ? { password } : {}),
        };
        if (user) await api('PATCH', `/users/${user.id}`, body);
        else await api('POST', '/users', { ...body, username: data.get('username') });
        closeDialog();
        // Cambiar la contraseña cierra las sesiones, también esta.
        if (own && password) return showLogin(t`Contraseña cambiada. Entra con la nueva.`, false);
        toast(user ? t`Cambios guardados` : t`Cuenta añadida`);
        await render();
      },
      user
        ? null
        : field(t`Usuario`, 'username', {
            required: true,
            maxlength: 40,
            autocomplete: 'off',
            autocapitalize: 'none',
          }),
      field(
        user ? t`Contraseña nueva` : t`Contraseña`,
        'password',
        { type: 'password', required: !user, minlength: 8, autocomplete: 'new-password' },
        user ? t`Déjala vacía para no cambiarla.` : t`Al menos 8 caracteres.`,
      ),
      roles,
      permissions,
    ),
  );
}
