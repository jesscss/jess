import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/** `-webkit-calc()` and `-moz-calc()` are `calc()` under its first name: their math is CSS's (ledger V18, P35). */
async function render(source: string, language: 'less' | 'scss' = 'less', collapseNesting = false) {
  const { css, warnings } = await new Compiler({ output: { collapseNesting } }).renderToResult({ filePath: `in.${language}`, source, language });
  return { css: css.replace(/\s+/g, ' ').trim(), warnings: warnings.map(warning => warning.code) };
}

describe('a prefixed calc()', () => {
  it.each([
    ['100% - @g', '100% - 10px'],
    ['100% - (@g * 2)', '100% - (10px * 2)'],
    ['(100% - @g) / 2', '(100% - 10px) / 2'],
    ['100% / (3 + 1) / 2', '100% / (3 + 1) / 2'],
    ['((100% - @g))', '((100% - 10px))'],
    ['10px + 5px', '10px + 5px'],
    ['100% - calc(@g + 1em)', '100% - calc(10px + 1em)'],
    ['100% - ceil(1.5px)', '100% - 2px'],
    ['var(--x) - @g', 'var(--x) - 10px']
  ])('keeps %s as calc() does', async (math, kept) => {
    for (const name of ['calc', '-webkit-calc', '-moz-calc']) {
      for (const collapseNesting of [false, true]) {
        await expect(render(`@g: 10px; .a { w: ${name}(${math}); }`, 'less', collapseNesting)).resolves
          .toEqual({ css: `.a { w: ${name}(${kept}); }`, warnings: [] });
      }
    }
  });

  it('holds math a variable computed once, with no calc() inside', async () => {
    const { css } = await render('@k: 100% - 10px; .a { w: -webkit-calc(@k); }');
    expect(css).toBe('.a { w: -webkit-calc(100% - 10px); }');
  });

  it('holds .scss math with no calc() inside', async () => {
    const { css } = await render('$g: 10px; .a { w: -webkit-calc(100% - $g); }', 'scss');
    expect(css).toBe('.a { w: -webkit-calc(100% - 10px); }');
  });

  it('is a number to a built-in where calc() is', async () => {
    const { css } = await render('.a { a: percentage(-webkit-calc(1 + 1)); b: ceil(-moz-calc(1.2px + 1px)); c: ceil(-webkit-calc(100% - 10px)); }');
    expect(css).toBe('.a { a: 200%; b: 3px; c: ceil(-webkit-calc(100% - 10px)); }');
  });
});
