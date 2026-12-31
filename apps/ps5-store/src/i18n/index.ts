/**
 * Idiomas de la tienda. Los textos se escriben en español donde se usan, con la etiqueta `t`, y
 * `messages.ts` tiene sus traducciones. Una prueba comprueba que no falta ninguna.
 */
import { fillText, textKey } from '@vault5/contracts';
import { MESSAGES } from './messages.ts';

/** `es` es el de los textos del código; los demás, en el orden de las traducciones. */
export const LANGUAGES = ['es', 'en', 'fr', 'de', 'it', 'pt'] as const;
export type Language = (typeof LANGUAGES)[number];

/** Cada uno en su propio idioma, para encontrarlo aunque no se entienda el actual. */
export const LANGUAGE_NAMES: Record<Language, string> = {
  es: 'Español',
  en: 'English',
  fr: 'Français',
  de: 'Deutsch',
  it: 'Italiano',
  pt: 'Português',
};

type Value = string | number;

let current: Language = 'es';

export const language = (): Language => current;

export function setLanguage(next: Language): void {
  current = next;
}

/** Idioma para una etiqueta como «pt-BR». Si no lo hay, inglés. */
export function languageFor(tag: string | null | undefined): Language {
  const code = (tag ?? '').toLowerCase().split('-')[0];
  return LANGUAGES.find((item) => item === code) ?? 'en';
}

/** Traduce un texto que ya está escrito en otro sitio. Lo que no conoce lo devuelve igual. */
export function tr(text: string, ...values: Value[]): string {
  const translated = current === 'es' ? text : MESSAGES[text]?.[LANGUAGES.indexOf(current) - 1];
  return fillText(translated ?? text, values);
}

/** Texto en el idioma actual: t`Versión ${version}`. */
export const t = (parts: TemplateStringsArray, ...values: Value[]): string =>
  tr(textKey(parts), ...values);

/** Marca un texto que se guarda en una constante. Al mostrarlo hay que pasarlo por `tr`. */
export const msg = (parts: TemplateStringsArray): string => textKey(parts);
