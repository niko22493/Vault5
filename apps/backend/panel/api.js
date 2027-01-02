import { language, t } from './i18n.js';
import { state } from './state.js';

export const API = '/api/v1/admin';

/** Lo atiende panel.js, que vuelve a pedir la contraseña. */
export const endSession = (message, isError = true) =>
  window.dispatchEvent(new window.CustomEvent('session-ended', { detail: { message, isError } }));

export const sessionExpired = () => endSession(t`La sesión ha caducado. Vuelve a entrar.`);

/** Sin prefijo, la ruta es de administración. */
export async function api(method, path, body) {
  const isFile = body instanceof window.Blob;
  const type = isFile ? body.type || 'application/octet-stream' : 'application/json';
  const response = await fetch(path.startsWith('/api/') ? path : API + path, {
    method,
    headers: {
      authorization: `Bearer ${state.token}`,
      'accept-language': language,
      ...(body === undefined ? {} : { 'content-type': type }),
    },
    body: body === undefined || isFile ? body : JSON.stringify(body),
  });
  if (response.status === 401 && state.token !== null) sessionExpired();
  const text = await response.text();
  const data = text === '' ? null : JSON.parse(text);
  if (!response.ok) throw new Error(data?.error?.message ?? t`Error HTTP ${response.status}`);
  return data;
}
