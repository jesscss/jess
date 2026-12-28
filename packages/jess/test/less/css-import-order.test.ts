/**
 * css-import-order.test.ts — a CSS `@import` counts only ahead of every rule (CSS Cascade 5
 * §2), so the output writes them first, in the order the sheets have them: a `.css` file, a
 * web address and one with a query alike, with the `@layer a, b;` before them that sets the
 * order of the layers they name.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

const FONT = '@import "https://f.com/a"';

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'jess-css-import-order-'));
  writeFileSync(join(dir, 'rule.less'), '.r { k: 1; }\n');
  writeFileSync(join(dir, 'fonts.less'), `.w { k: 1; }\n${FONT};\n${FONT} tv;\n`);
  writeFileSync(join(dir, 'layers.less'), '@layer one, two;\n@import "o.css" layer(one);\n');
  writeFileSync(join(dir, 'media.less'), '@media print { .p { k: 1; } }\n@import "rule" tv;\n');
  writeFileSync(join(dir, 'late.less'), '@f: "fonts";\n@import "https://l.com/1";\n');
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe.each([['nested', false], ['flattened', true]])('%s output', (_name, collapseNesting) => {
  const render = async (source: string): Promise<string> => {
    const result = await new Compiler({ output: { collapseNesting } })
      .renderToResult({ source, language: 'less', extension: '.less', filePath: join(dir, 'main.less') });
    return result.errors.length > 0 ? `error: ${result.errors[0]!.reason}` : result.css.replace(/\s+/gu, ' ').trim();
  };

  it.each([
    ['a web address before a .css file', `${FONT}; @import "x.css"; .z { a: b; }`, `${FONT}; @import "x.css"; .z { a: b; }`],
    ['a web address after a rule', `.z { a: b; } ${FONT};`, `${FONT}; .z { a: b; }`],
    ['a query', `${FONT} screen; @import "x.css"; .z { a: b; }`, `${FONT} screen; @import "x.css"; .z { a: b; }`],
    ['one named by a variable declared later', `@import "@{h}/a"; @import "x.css"; @h: "https://f.com";`, `${FONT}; @import "x.css";`],
    ['a .css file a variable is part of', `@import "@{p}/x.css"; ${FONT}; @p: "q";`, `@import "q/x.css"; ${FONT};`],
    ['one after a rule', '.z { a: b; } @import (css) "@{p}/x" screen; @p: "q";', '@import "q/x" screen; .z { a: b; }'],
    ['an imported sheet', '@import "x.css"; @import "fonts"; @import "y.css";', `@import "x.css"; ${FONT}; ${FONT} tv; @import "y.css"; .w { k: 1; }`],
    ['an imported sheet found late', '@import "x.css"; @import "@{f}"; @import "late"; @import "y.css";', `@import "x.css"; ${FONT}; ${FONT} tv; @import "https://l.com/1"; @import "y.css"; .w { k: 1; }`],
    ['a sheet in a query keeps its own', '@import "fonts" print; @import "x.css";', `@import "x.css"; @media print { .w { k: 1; } ${FONT}; ${FONT} tv; }`],
    ['a layer a file goes in, named before it', `@import "rule" layer(r); @import "x.css" layer(f); @import "rule" layer(a);`, '@layer r; @import "x.css" layer(f); @layer r { .r { k: 1; } } @layer a { .r { k: 1; } }'],
    ['a layer named once, after a rule and in a query', `.z { a: b; } @import "rule" layer(r) screen; @import "media" layer(r); ${FONT};`, `@layer r; ${FONT}; .z { a: b; } @media screen { @layer r { .r { k: 1; } } } @layer r { @media print { .p { k: 1; } } @media tv { .r { k: 1; } } }`],
    ['a layer with no CSS import after it', '@import "rule" layer(r);', '@layer r { .r { k: 1; } }'],
    ['a layer of a reference import', '@import (reference) "rule" layer(r); @import "x.css";', '@import "x.css";'],
    ['a web address alone in a block', '@media print { @import "https://f.com/a"; }', `${FONT} print;`],
    ['a sheet imported for reference has none', '@import (reference) "fonts"; @import "x.css";', '@import "x.css";']
  ])('writes CSS imports in order: %s', async (_what, source, expected) => {
    await expect(render(source)).resolves.toBe(expected);
  });

  it('warns about a CSS import browsers ignore, inside a block or a file imported into one', async () => {
    const warned = async (source: string) => (await new Compiler({ output: { collapseNesting } })
      .renderToResult({ source, language: 'less', extension: '.less', filePath: join(dir, 'main.less') })).warnings.map(warning => warning.code);
    for (const source of ['.a { @import "x.css"; }', '@media print { .a { b: c; } @import "x.css"; }', '@import "late" layer(base);']) {
      expect(await warned(source), source).toContain('css/nested-import');
    }
    expect(await warned(`${FONT} layer(f); .z { a: b; } @import "late"; @import "rule" layer(r); @import (reference) "fonts" print;`)).toEqual([]);
  });

  it.each([
    ['before a .css file', '@layer reset, base; @import "x.css" layer(base);', '@layer reset, base; @import "x.css" layer(base);'],
    ['in any case', `@Layer reset, base; ${FONT};`, `@Layer reset, base; ${FONT};`],
    ['before a web address', `@layer reset, base; ${FONT};`, `@layer reset, base; ${FONT};`],
    ['after variables and mixins', '@n: base; .m() { a: b; } @layer reset, @{n}; @import "x.css";', '@layer reset, base; @import "x.css";'],
    ['between imports', '@layer a; @import "x.css"; @layer b; @import "y.css";', '@layer a; @import "x.css"; @layer b; @import "y.css";'],
    ['in an imported sheet', '@import "layers"; @import "x.css";', '@layer one, two; @import "o.css" layer(one); @import "x.css";'],
    ['with rules before the import', '@layer a; @import "rule"; @import "x.css";', '@layer a; @import "x.css"; .r { k: 1; }'],
    ['after a sheet that prints nothing', '@import (reference) "media"; @layer a; @import "x.css";', '@layer a; @import "x.css";'],
    ['with no import', '@layer a; .z { a: b; }', '@layer a; .z { a: b; }'],
    ['after a rule it stays there', '@layer a { .q { r: s; } } @layer b, a; @import "x.css";', '@import "x.css"; @layer a { .q { r: s; } } @layer b, a;'],
    ['after inlined CSS it stays there', '@import (inline) "rule.less"; @layer b; @import "x.css";', '@import "x.css"; .r { k: 1; } @layer b;'],
    ['after inlined CSS in a query', '@import (inline) "rule.less" tv; @layer b; @import "x.css";', '@import "x.css"; @media tv { .r { k: 1; } } @layer b;']
  ])('keeps @layer ahead of the imports it orders: %s', async (_what, source, expected) => {
    await expect(render(source)).resolves.toBe(expected);
  });
});
