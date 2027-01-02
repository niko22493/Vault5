export const TOKEN_KEY = 'vault5-session';

/** Lo que comparten las secciones. */
export const state = {
  /** Se borra al cerrar la pestaña. */
  token: sessionStorage.getItem(TOKEN_KEY),
  /** Cuenta con la que se ha entrado: { username, role }. */
  account: null,
  /** Cambios sin guardar en la ficha de un juego: { id, values }. Se conservan al redibujarla. */
  draft: null,
  sources: [],
};
export const consoles = new Map();
