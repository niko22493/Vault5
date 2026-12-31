/**
 * Idiomas del panel. Los textos se escriben en español donde se usan, con la etiqueta `t`. El idioma
 * se fija al cargar la página y al cambiarlo se vuelve a cargar.
 */
import { ENGLISH } from './english.js';

const KEY = 'vault5-language';
const browser = /^es\b/i.test(navigator.language) ? 'es' : 'en';

export const language = window.localStorage.getItem(KEY) ?? browser;

export function changeLanguage(next) {
  window.localStorage.setItem(KEY, next);
  window.location.reload();
}

const translate = (text) => (language === 'es' ? text : (ENGLISH[text] ?? text));

export const t = (parts, ...values) =>
  translate(parts.reduce((text, part, index) => `${text}{${index - 1}}${part}`)).replace(
    /\{(\d)\}/g,
    (_hole, index) => String(values[index]),
  );

/** Traduce lo que ya viene escrito en index.html. */
export function translatePage() {
  document.documentElement.lang = language;
  document.title = translate(document.title);
  const texts = document.createTreeWalker(document.body, window.NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const { data } = texts.currentNode;
    const clean = data.trim().replace(/\s+/g, ' ');
    if (clean !== '') texts.currentNode.data = data.replace(data.trim(), () => translate(clean));
  }
  for (const element of document.querySelectorAll('[aria-label]')) {
    element.setAttribute('aria-label', translate(element.getAttribute('aria-label')));
  }
}
