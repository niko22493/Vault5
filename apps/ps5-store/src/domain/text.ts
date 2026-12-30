/** ps5-react corta cada texto a los 255 bytes de UTF-8, así que los largos se reparten en varios. */
export const MAX_TEXT_BYTES = 250;

/** Sin TextEncoder, que la consola no garantiza. */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** Une piezas mientras quepan. Una pieza demasiado larga se vuelve a partir con `split`. */
function pack(pieces: string[], split: (piece: string) => string[]): string[] {
  const packed: string[] = [];
  let line = '';
  for (const piece of pieces) {
    if (utf8Length(line + piece.trimEnd()) <= MAX_TEXT_BYTES) {
      line += piece;
      continue;
    }
    if (line.trim() !== '') packed.push(line.trim());
    line = '';
    if (utf8Length(piece.trimEnd()) <= MAX_TEXT_BYTES) line = piece;
    else packed.push(...split(piece));
  }
  if (line.trim() !== '') packed.push(line.trim());
  return packed;
}

const byCharacter = (word: string) => pack([...word], () => []);
const byWord = (sentence: string) => pack(sentence.match(/\S+\s*/g) ?? [], byCharacter);

/** Párrafos que caben en un texto cada uno, cortados al final de una frase si es posible. */
export function paragraphs(text: string): string[] {
  return text
    .split(/\n+/)
    .flatMap((line) => pack(line.match(/[^.!?…]+[.!?…]*\s*|[.!?…]+\s*/g) ?? [], byWord));
}

/** Principio de un texto, para los resúmenes de pocas líneas. */
export function excerpt(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (utf8Length(clean) <= MAX_TEXT_BYTES) return clean;
  let short = '';
  for (const word of clean.split(' ')) {
    if (utf8Length(`${short} ${word}…`) > MAX_TEXT_BYTES) break;
    short = short === '' ? word : `${short} ${word}`;
  }
  return `${short.replace(/[\s.,;:…]+$/, '')}…`;
}
