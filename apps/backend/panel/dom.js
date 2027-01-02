import { t } from './i18n.js';

export const $ = (selector, root = document) => root.querySelector(selector);

/** Crea un elemento: h('p', { class: 'hint' }, 'texto', otroElemento). */
export function h(tag, attributes = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (value === true) element.setAttribute(key, '');
    else if (value !== false && value !== null && value !== undefined) {
      element.setAttribute(key, value);
    }
  }
  element.append(...children.flat().filter((child) => child !== null && child !== undefined));
  return element;
}

let toastTimer;

export function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (element.hidden = true), 6000);
}

/** Ejecuta una acción con el botón bloqueado y muestra el error si falla. */
const action = (work) => async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await work();
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
};

export const button = (label, work, className = '') =>
  h('button', { type: 'button', class: className, onclick: action(work) }, label);

export function openDialog(title, ...content) {
  const dialog = $('#dialog');
  dialog.replaceChildren(h('div', { class: 'stack' }, h('h2', {}, title), ...content));
  if (!dialog.open) dialog.showModal();
}

export const closeDialog = () => $('#dialog').close();

export const cancelButton = () =>
  h('button', { type: 'button', onclick: closeDialog }, t`Cancelar`);

export function buildForm(submitLabel, onSubmit, fields, cancel) {
  const error = h('p', { class: 'error', role: 'alert' });
  const submit = h('button', { class: 'primary' }, submitLabel);
  return h(
    'form',
    {
      class: 'stack',
      onsubmit: async (event) => {
        event.preventDefault();
        submit.disabled = true;
        error.textContent = '';
        try {
          await onSubmit(new FormData(event.target));
        } catch (failure) {
          error.textContent = failure.message;
        } finally {
          submit.disabled = false;
        }
      },
    },
    ...fields,
    error,
    h('div', { class: 'row' }, submit, cancel),
  );
}

/** Formulario de un diálogo. */
export const form = (label, onSubmit, ...fields) =>
  buildForm(label, onSubmit, fields, cancelButton());

export const pageForm = (label, onSubmit, ...fields) => buildForm(label, onSubmit, fields, null);

export const field = (label, name, attributes = {}, hint = null) =>
  h(
    'label',
    {},
    label,
    h('input', { name, ...attributes }),
    hint && h('span', { class: 'hint' }, hint),
  );

export const select = (label, name, options, current) =>
  h(
    'label',
    {},
    label,
    h(
      'select',
      { name },
      options.map(([value, text]) => h('option', { value, selected: value === current }, text)),
    ),
  );

/** Fila de una lista: título, detalles y botones. */
export const card = (title, details, ...actions) =>
  h(
    'div',
    { class: 'card' },
    h('div', {}, h('h3', {}, title), details),
    h('div', { class: 'row' }, actions.filter(Boolean)),
  );

export const cards = (items) => h('div', { class: 'cards' }, items);
