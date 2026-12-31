/**
 * Textos traducibles, compartidos por la tienda y el servidor. Se escriben en español donde se usan;
 * la clave de cada uno es el propio texto, con `{0}`, `{1}`… en los huecos.
 */
export const textKey = (parts: readonly string[]): string =>
  parts.reduce((text, part, index) => `${text}{${index - 1}}${part}`);

export const fillText = (text: string, values: readonly (string | number)[]): string =>
  text.replace(/\{(\d)\}/g, (hole, index) => String(values[Number(index)] ?? hole));
