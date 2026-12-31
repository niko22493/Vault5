/** Comprueba que la tienda, el servidor y el panel tienen traducidos todos sus textos. */
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { textKey } from '@vault5/contracts';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { MESSAGES } from '../../ps5-store/src/i18n/messages.ts';
import { ENGLISH } from '../src/messages.ts';

const APPS = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PANEL = join(APPS, 'backend/panel');

/** Textos marcados con `t` o `msg` en un fichero. `fail` marca los de los contratos. */
function keysIn(name: string, code: string): string[] {
  const keys: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isTaggedTemplateExpression(node) && /^(t|msg)$/.test(node.tag.getText())) {
      const { template } = node;
      keys.push(
        ts.isNoSubstitutionTemplateLiteral(template)
          ? template.text
          : textKey([template.head.text, ...template.templateSpans.map((s) => s.literal.text)]),
      );
    }
    if (ts.isCallExpression(node) && node.expression.getText() === 'fail') {
      const text = node.arguments[1];
      if (text && ts.isStringLiteral(text)) keys.push(text.text);
    }
    ts.forEachChild(node, visit);
  };
  const kind = name.endsWith('.tsx') ? ts.ScriptKind.TSX : undefined;
  visit(ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, kind));
  return keys;
}

async function keysUnder(folder: string): Promise<string[]> {
  const names = await readdir(folder, { recursive: true });
  const sources = names.filter((name) => /\.(tsx?|js)$/.test(name) && !name.includes('.test.'));
  const found = await Promise.all(
    sources.map(async (name) => keysIn(name, await readFile(join(folder, name), 'utf8'))),
  );
  return found.flat();
}

const holes = (text: string) => [...new Set(text.match(/\{\d\}/g))].sort();
const sorted = (keys: Iterable<string>) => [...new Set(keys)].sort();

/** Faltan, sobran o tienen otros huecos. */
function problems(keys: string[], translations: Record<string, readonly string[]>, count: number) {
  return {
    missing: sorted(keys).filter((key) => !Object.hasOwn(translations, key)),
    unused: sorted(Object.keys(translations)).filter((key) => !keys.includes(key)),
    wrong: Object.entries(translations).flatMap(([key, texts]) =>
      texts.length === count &&
      texts.every((text) => text !== '' && `${holes(text)}` === `${holes(key)}`)
        ? []
        : [key],
    ),
  };
}
const NONE = { missing: [], unused: [], wrong: [] };
const single = (texts: Record<string, string>) =>
  Object.fromEntries(Object.entries(texts).map(([key, text]) => [key, [text]]));

describe('traducciones', () => {
  it('la tienda está en los cinco idiomas además del español', async () => {
    const contracts = join(APPS, '../packages/contracts/src');
    const keys = [
      ...(await keysUnder(join(APPS, 'ps5-store/src'))),
      ...(await keysUnder(contracts)),
    ];
    expect(problems(keys, MESSAGES, 5)).toEqual(NONE);
  });

  it('el servidor está en inglés', async () => {
    const keys = await keysUnder(join(APPS, 'backend/src'));
    expect(problems(keys, single(ENGLISH), 1)).toEqual(NONE);
  });

  it('el panel está en inglés', async () => {
    const module = (await import(new URL('../panel/english.js', import.meta.url).href)) as {
      ENGLISH: Record<string, string>;
    };
    const page = await readFile(join(PANEL, 'index.html'), 'utf8');
    const written = [...page.matchAll(/>([^<>]+)<|aria-label="([^"]+)"/g)]
      .map(([, text, label]) => (text ?? label ?? '').trim().replace(/\s+/g, ' '))
      .filter((text) => text !== '' && text !== 'Vault5');
    expect(problems([...written, ...(await keysUnder(PANEL))], single(module.ENGLISH), 1)).toEqual(
      NONE,
    );
  });
});
