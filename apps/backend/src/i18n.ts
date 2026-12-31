import { AsyncLocalStorage } from 'node:async_hooks';
import { fillText, textKey } from '@vault5/contracts';
import { z } from 'zod';
import { en, es } from 'zod/locales';
import { ENGLISH } from './messages.ts';

/**
 * Idiomas del servidor. Los textos se escriben en español donde se usan, con la etiqueta `t`, y salen
 * en el idioma de quien hace la petición. Una prueba comprueba que no falta ninguna traducción.
 */
export const LANGUAGES = ['es', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];

/** Lo hereda todo lo que empieza una petición, también los trabajos que siguen después. */
const scope = new AsyncLocalStorage<Language>();
/** El de lo que no pide nadie: escaneos programados y avisos. */
let fallback: Language = 'es';

export const setDefaultLanguage = (language: Language): void => void (fallback = language);
export const defaultLanguage = (): Language => fallback;
export const currentLanguage = (): Language => scope.getStore() ?? fallback;

export const inLanguage = <T>(language: Language, work: () => T): T => scope.run(language, work);

/** Idioma de una cabecera `Accept-Language`. El español solo se usa si se pide. */
export function requestLanguage(header: string | undefined): Language {
  if (header === undefined || header.trim() === '*') return fallback;
  return /^\s*es\b/i.test(header) ? 'es' : 'en';
}

export function t(parts: TemplateStringsArray, ...values: (string | number)[]): string {
  const key = textKey(parts);
  return fillText(currentLanguage() === 'es' ? key : (ENGLISH[key] ?? key), values);
}

const ZOD = { es: es(), en: en() };
z.config({ localeError: (issue) => ZOD[currentLanguage()].localeError(issue) });
