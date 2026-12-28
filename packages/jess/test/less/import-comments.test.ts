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

  /* A `//` in an unquoted url opens no comment. */
  it.each([true, false])('stay after an unquoted url (collapseNesting: %s)', async (collapseNesting) => {
    writeFileSync(path.join(directory, 'one.less'), '.one { a: b; }\n');
    const one = '.one {\n  a: b;\n}\n';
    for (const [language, source, expected] of [
      ['less', '/* 1 */\n@import url(https://x.y/z.css);\n/* 2 */\n@import "one";\n/* 3 */\n', `/* 1 */\n@import url(https://x.y/z.css);\n/* 2 */\n${one}/* 3 */\n`],
      ['less', '@import url(a.css) screen /* in */, print;\n/* 1 */\n', '@import url(a.css) screen /* in */, print;\n/* 1 */\n'],
      ['less', '@bg: url(http://x/y.png);\n/*! license */\n@import "one";\n', `/*! license */\n${one}`],
      ['less', '.m() { background: url(//x/y.png); }\n/* 1 */\n@import "one";\n', `/* 1 */\n${one}`],
      ['less', '.r { a: b; }\n@bg: url(http://x/y.png);\n/* 1 */\n', '.r {\n  a: b;\n}\n/* 1 */\n'],
      ['jess', '/* 1 */\n@-import "one.less";\n/* 2 */\n', `/* 1 */\n${one}/* 2 */\n`],
      ['jess', '$bg: url(http://x/y.png);\n/* 1 */', '/* 1 */\n']
    ] as const) {
      const compiler = new Compiler({ output: { collapseNesting } });
      try {
        const result = await compiler.renderToResult({ source, filePath: path.join(directory, `entry.${language}`), language });
        expect(result.errors).toEqual([]);
        expect(result.css, source).toBe(expected);
      } finally {
        compiler.dispose();
      }
    }
  });

  it.each([true, false])('leave out what a line comment holds (collapseNesting: %s)', async (collapseNesting) => {
    const rule = '.r {\n  a: b;\n}\n';
    for (const [source, expected] of [
      ['.r { a: b }\n// .old { color: red } /* legacy */', rule],
      ['.r { a: b }\n// see src/*.less\n/* real */\n', `${rule}/* real */\n`],
      ['.r { a: b }\r\n// x /* y */\r\n/* real */', `${rule}/* real */\n`],
      ['.r { a: b }\n// x /* y */\n.r { a: b }', rule + rule]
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
  });
});
