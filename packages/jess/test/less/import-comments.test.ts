import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

const directory = mkdtempSync(path.join(tmpdir(), 'jess-import-comments-'));
writeFileSync(path.join(directory, 'buttons.less'), '@charset "utf-8";\n/* Buttons */\n.btn { a: b; }\n\n/* Links */\n.btn-link { c: d; }\n');
afterAll(() => rmSync(directory, { recursive: true, force: true }));

/* The importing file's statements must not hide a comment whose offset in the imported file falls inside one of them. */
describe('the comments of an imported file', () => {
  it.each([true, false])('stay in place whatever follows the import (collapseNesting: %s)', async (collapseNesting) => {
    const kept = '@charset "utf-8";\n/* Buttons */\n.btn {\n  a: b;\n}\n/* Links */\n.btn-link {\n  c: d;\n}\n';
    for (const [after, css] of [
      ['', ''],
      ['.page { margin: 0; padding: 0; color: black; background: white; border: 0; }', '.page {\n  margin: 0;\n  padding: 0;\n  color: black;\n  background: white;\n  border: 0;\n}\n'],
      ['.m() { margin: 0; padding: 0; color: black; background: white; border: 0; }', ''],
      ['@import (reference) "buttons"; @import (reference) "buttons"; @import (reference) "buttons";', '']
    ] as const) {
      for (const directive of ['@import', '@compose']) {
        const compiler = new Compiler({ output: { collapseNesting } });
        try {
          const result = await compiler.renderToResult({ source: `${directive} "buttons";\n${after}`, filePath: path.join(directory, 'entry.less'), language: 'less' });
          expect(result.errors).toEqual([]);
          expect(result.css, `${directive} ${after}`).toBe(kept + css);
        } finally {
          compiler.dispose();
        }
      }
    }
  });
});

/* Nested output writes a document in runs, split at its imports: each run has the comments of its own stretch. */
describe('the comments around imports', () => {
  it.each([true, false])('stay where they are written (collapseNesting: %s)', async (collapseNesting) => {
    writeFileSync(path.join(directory, 'one.less'), '.one { a: b; }\n');
    writeFileSync(path.join(directory, 'two.less'), '.two { a: b; }\n');
    const one = '.one {\n  a: b;\n}\n';
    const two = '.two {\n  a: b;\n}\n';
    const rule = '.rule-with-a-long-name {\n  a: b;\n}\n';
    for (const directive of ['@import', '@compose']) {
      const imports = `/* 1 */\n${directive} "one";\n/* 2 */ /* 3 */\n${directive} "two";\n/* 4 */\n`;
      const css = `/* 1 */\n${one}/* 2 */\n/* 3 */\n${two}/* 4 */\n`;
      for (const [source, expected] of [
        [imports, css],
        [rule + imports, rule + css],
        [imports + rule, css + rule],
        [`${rule}${imports}${rule}/* 5 */\n`, `${rule}${css}${rule}/* 5 */\n`]
      ] as const) {
        const compiler = new Compiler({ output: { collapseNesting } });
        try {
          const result = await compiler.renderToResult({ source, filePath: path.join(directory, 'entry.less'), language: 'less' });
          expect(result.errors).toEqual([]);
          expect(result.css, source).toBe(expected);
        } finally {
          compiler.dispose();
        }
      }
    }
  });
});
