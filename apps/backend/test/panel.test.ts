/** El panel no se compila, así que un nombre mal importado solo fallaría en el navegador. */
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/** Módulo que no existe, y nombre que no exporta (con sus variantes si se parece a otro). */
const BROKEN_IMPORTS = [2305, 2307, 2459, 2614, 2724];

describe('módulos del panel', () => {
  it('cada uno exporta lo que los demás le piden', () => {
    const entry = fileURLToPath(new URL('../panel/panel.js', import.meta.url));
    const program = ts.createProgram([entry], {
      ...{ allowJs: true, checkJs: true, noEmit: true, types: [] },
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.Latest,
    });
    const files = program.getSourceFiles().filter(({ isDeclarationFile }) => !isDeclarationFile);
    expect(files.length).toBeGreaterThan(20);
    const broken = files
      .flatMap((file) => program.getSemanticDiagnostics(file))
      .filter(({ code }) => BROKEN_IMPORTS.includes(code))
      .map(({ file, messageText }) => `${file?.fileName}: ${String(messageText)}`);
    expect(broken).toEqual([]);
  });
});
