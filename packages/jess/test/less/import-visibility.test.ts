/**
 * import-visibility.test.ts — what an importing sheet can use from the sheet it imports.
 * A media query on the `@import` wraps the sheet's CSS and nothing else, and an `if()` at
 * the top level of the sheet declares what its arm declares, as one written in the
 * importing sheet does.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'jess-import-visibility-'));
  writeFileSync(join(dir, 'lib.less'), '@c: red; @r: { dr: 1; };\n.m() { m: 1; }\n.lib { a: @c; }\n');
  writeFileSync(join(dir, 'nested.less'), '@import "lib" print;\n');
  writeFileSync(join(dir, 'theme.less'), [
    '@theme: dark;',
    '@accent: none;',
    'if((@theme = dark), { @bg: black; @accent: gold; .m() { m: dark; } .q { r: s; } }, { @bg: white; .m() { m: light; } });',
    ''
  ].join('\n'));
  writeFileSync(join(dir, 'after.less'), 'if((true), { @v: arm; });\n@v: later;\n');
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const LIB = '@media screen { .lib { a: red; } }';

describe.each([['nested', false], ['flattened', true]])('%s output', (_name, collapseNesting) => {
  const render = async (source: string): Promise<string> => {
    const result = await new Compiler({ output: { collapseNesting } })
      .renderToResult({ source, language: 'less', extension: '.less', filePath: join(dir, 'main.less') });
    return result.errors.length > 0 ? `error: ${result.errors[0]!.reason}` : result.css.replace(/\s+/gu, ' ').trim();
  };

  it.each([
    ['after it', '@import "lib" screen; .z { b: @c; .m(); @r(); }', `${LIB} .z { b: red; m: 1; dr: 1; }`],
    ['before it', '.z { b: @c; .m(); } @import "lib" screen;', `.z { b: red; m: 1; } ${LIB}`],
    ['from a (reference) import', '@import (reference) "lib" screen; .z { b: @c; .m(); }', '.z { b: red; m: 1; }'],
    ['through another import', '@import "nested"; .z { b: @c; .m(); }', '@media print { .lib { a: red; } } .z { b: red; m: 1; }'],
    ['over an earlier declaration', '@c: blue; @import "lib" screen; .z { b: @c; }', `${LIB} .z { b: red; }`],
    ['under a later declaration', '@import "lib" screen; @c: blue; .z { b: @c; }', '@media screen { .lib { a: blue; } } .z { b: blue; }']
  ])('an @import with a media query declares into the importing sheet: %s', async (_case, source, css) => {
    await expect(render(source)).resolves.toBe(css);
  });

  /* The second one prints nothing, as import-once has it (ledger J14), and still gives its scope the names. */
  it.each([
    ['a ruleset of the same selector', '.a { @import "lib"; b: @c; } .a { @import "lib"; .m(); c: @c; }', ['b: red;', 'm: 1; c: red;']],
    ['an at-rule block of the same prelude', '@media screen { @import "lib"; .p { b: @c; } } @media screen { @import "lib"; .q { .m(); c: @c; } }', ['.p { b: red; }', '.q { m: 1; c: red; }']],
    ['a loop\'s next turn', 'each(1 2, { @import "lib"; .f-@{value} { b: @c; .m(); @r(); } });', ['.f-1 { b: red; m: 1; dr: 1; }', '.f-2 { b: red; m: 1; dr: 1; }']],
    ['a mixin called again', '.k(@p) { @import "lib"; b@{p}: @c; } .z { .k(1); .k(2); }', ['b1: red;', 'b2: red;']],
    ['what the sheet itself imports', 'each(1 2, { @import "nested"; .f-@{value} { b: @c; } });', ['.f-1 { b: red; }', '.f-2 { b: red; }']]
  ])('gives the names of a sheet imported again to %s', async (_case, source, parts) => {
    const css = await render(source);
    for (const part of parts) {
      expect(css).toContain(part);
    }
    expect(css.split('.lib').length).toBe(2);
  });

  it('extends a repeated import\'s rules once, where they are written', async () => {
    await expect(render('each(1 2, { @import "lib"; .f-@{value}:extend(.lib) { z: @c; } });'))
      .resolves.toBe('.lib, .f-1, .f-2 { a: red; } .f-1 { z: red; } .f-2 { z: red; }');
  });

  it('does not let a repeated import outrank what its scope already reads', async () => {
    await expect(render('@import "lib"; @c: blue; each(1, { @import "lib"; .z { b: @c; } });')).resolves.toBe('.lib { a: blue; } .z { b: blue; }');
    await expect(render('@import "lib"; @c: blue; @import "lib"; .z { b: @c; }')).resolves.toBe('.lib { a: blue; } .z { b: blue; }');
  });

  it('keeps an authored @media block a scope of its own', async () => {
    await expect(render('@media screen { @import "lib"; } .z { b: @c; }')).resolves.toBe('error: "@c" is undefined in this scope.');
    await expect(render('@media screen { @import "lib"; .z { b: @c; .m(); } }'))
      .resolves.toBe('@media screen { .lib { a: red; } .z { b: red; m: 1; } }');
  });

  it.each([
    ['its arm\'s variables and mixins', '@import "theme"; .z { .m(); b: @bg; c: @accent; }', '.q { r: s; } .z { m: dark; b: black; c: gold; }'],
    ['a variable read before the import', '.z { b: @bg; } @import "theme";', '.z { b: black; } .q { r: s; }'],
    ['the arm the importing sheet\'s own value picks', '@import "theme"; @theme: light; .z { .m(); b: @bg; c: @accent; }', '.z { m: light; b: white; c: none; }'],
    ['a (reference) sheet\'s arm', '@import (reference) "theme"; .z { .m(); b: @bg; }', '.z { m: dark; b: black; }'],
    ['a later declaration of the same sheet', '@import "after"; .z { b: @v; }', '.z { b: later; }'],
    ['a later declaration of the importing sheet', '@import "theme"; @bg: grey; .z { b: @bg; }', '.q { r: s; } .z { b: grey; }']
  ])('an if() in an imported sheet declares into the importing sheet: %s', async (_case, source, css) => {
    await expect(render(source)).resolves.toBe(css);
  });

  it.each([
    ['a mixin added to one the sheet declares', '.btn() { color: black; } if((true), { .btn() { color: white; } });', '@import "case" screen; .z { .btn(); }', '.z { color: black; color: white; }'],
    ['a mixin only the arm declares', 'if((true), { .m() { m: 1; } });', '@import "case" screen; .z { .m(); }', '.z { m: 1; }'],
    ['the same in a (reference) sheet', 'if((true), { .m() { m: 1; } });', '@import (reference) "case" screen; .z { .m(); }', '.z { m: 1; }'],
    ['an arm in an arm', 'if((true), { if((true), { @v: 1; }); });', '@import "case" screen; .z { b: @v; }', '.z { b: 1; }'],
    ['an import in an arm', 'if((true), { @v: arm; });', 'if((true), { @import "case" screen; }); .z { b: @v; }', '.z { b: arm; }'],
    ['a condition on a variable a mixin leaked', '.set() { @t: 1; } .set(); if((@t = 1), { .q { a: b; } }, { .r { a: b; } });', '@import "case" screen;', '@media screen { .q { a: b; } }'],
    ['one arm for the variables and the CSS', '@n: 1; if((@n = 1), { @n: 2; .one { a: @n; } }, { .two { a: @n; } });', '@import "case" screen; .z { b: @n; }', '@media screen { .one { a: 2; } } .z { b: 2; }']
  ])('an if() in a sheet imported with a media query: %s', async (_case, sheet, source, css) => {
    writeFileSync(join(dir, 'case.less'), sheet);
    await expect(render(source)).resolves.toBe(css);
  });

  /* Another language's functions exist, and its variables are live, once its sheet runs: the arm is chosen then. */
  it.each([
    ['.scss', '@if true { .k { a: b; } } @import "fn";', 'fn.scss', '@function rtl() { @return false; }\n@if rtl() { .r { float: left; } } @else { .r { float: right; } }', '.k { a: b; } .r { float: right; }'],
    ['.less', '@gap: 4px; .y { gap: @gap; } @import "fn.scss";', 'fn.scss', '@function dark() { @return false; }\n@if not dark() { .light { a: b; } }', '.y { gap: 4px; } .light { a: b; }'],
    ['.less', '@gap: 4px; .y { gap: @gap; } @import "fn.scss";', 'fn.scss', '@if type-of(1px) == number { .n { a: b; } } @else { .x { a: b; } }', '.y { gap: 4px; } .n { a: b; }'],
    ['.scss', '@if true { .y { b: 1; } } @import "fn.less";', 'fn.less', '@c: red; if((iscolor(@c)), { .q { a: b; } }, { .r { a: b; } });', '.y { b: 1; } .q { a: b; }']
  ])('a condition that calls a function of its own language waits for its sheet: %s %s', async (extension, source, name, sheet, css) => {
    writeFileSync(join(dir, name), sheet);
    const result = await new Compiler({ output: { collapseNesting } })
      .renderToResult({ source, language: extension.slice(1), extension, filePath: join(dir, `main${extension}`) });
    expect(result.errors).toEqual([]);
    expect(result.css.replace(/\s+/gu, ' ').trim()).toBe(css);
  });

  it.each([
    ['a CSS function', '@primary: var(--primary); @text: black; .btn { color: @text; } if((iscolor(@primary)), { @text: contrast(@primary); }, { @text: inherit; });', '.btn { color: inherit; }'],
    ['and an if() after it', '.z { b: @w; } @s: drop-shadow(0 0 1px red); if((@s = none), { @q: 1; }); if((true), { @w: 1; });', '.z { b: 1; }']
  ])('a condition on %s is still decided before the reads above it, in one sheet and in an imported one', async (_case, sheet, css) => {
    writeFileSync(join(dir, 'case.less'), sheet);
    await expect(render(sheet)).resolves.toBe(css);
    await expect(render('@import "case";')).resolves.toBe(css);
  });

  it.each([
    ['a mixin that reads a $ variable of its sheet', '.scss', '$x: 1; @mixin m() { n: $x; } .r { @include m; }', '.r { n: 1; }'],
    ['the same, under a name the importer has', '.scss', '$x: 1; @mixin m() { n: $x; } .r { @include m; }', '.r { n: 1; }', '@x: 9; '],
    ['a mixin that calls a function of its sheet', '.scss', '@function f() { @return 1; } @mixin m() { n: f(); } .r { @include m; }', '.r { n: 1; }'],
    ['a mixin that calls a module of its sheet', '.scss', '@use "sass:math"; @mixin m() { n: math.div(4, 2); } .r { @include m; }', '.r { n: 2; }'],
    ['a variable made from one a mixin leaked', '.less', '.set() { @t: 1; } .set(); @v: @t + 1; .r { a: @v; }', '.r { a: 2; }'],
    ['a mixin that reads a JSON module of its sheet', '.less', '@use "./data.json"; .m() { n: @data.k; } .r { .m(); }', '.r { n: 1; }']
  ])('a sheet with a media query keeps what it declares for itself: %s', async (_case, extension, sheet, css, before = '') => {
    writeFileSync(join(dir, 'data.json'), '{ "k": 1 }');
    writeFileSync(join(dir, `own${extension}`), sheet);
    await expect(render(`${before}@import "own${extension}" screen;`)).resolves.toBe(`@media screen { ${css} }`);
  });

  it('a rule that imports a sheet places it again when its own sheet is placed in another block', async () => {
    writeFileSync(join(dir, 't.less'), '.t { a: b; }');
    writeFileSync(join(dir, 'rule.less'), '.r { @import "t"; }');
    expect((await render('@import "rule" screen; @import "rule";')).split('a: b;')).toHaveLength(3);
  });

  it.each(['@import "other.scss";', '@import (reference) "other.scss";', '@import "other.scss" screen;'])('an if() calls its own language\'s functions whatever is imported first: %s', async (statement) => {
    writeFileSync(join(dir, 'other.scss'), '$b: 0; @if true { $b: 1; }');
    await expect(render(`${statement} if((iscolor(red)), { .q { a: b; } }, { .r { a: b; } });`)).resolves.toBe('.q { a: b; }');
  });

  it.each([
    ['in an at-rule', '@media print { if((iscolor(red)), { .q { a: b; } }, { .r { a: b; } }); }', '@media print { .q { a: b; } }'],
    ['in a loop', 'each(1, { if((iscolor(red)), { .q { a: b; } }, { .r { a: b; } }); });', '.q { a: b; }']
  ])('an if() of a Less sheet that a Sass sheet imports calls Less functions: %s', async (_case, sheet, css) => {
    writeFileSync(join(dir, 'language.less'), sheet);
    writeFileSync(join(dir, 'imports-less.scss'), '@import "language.less";');
    await expect(render('@import "imports-less.scss";')).resolves.toBe(css);
  });

  it('a rule under an interpolated selector places its import once in each block its sheet is placed in', async () => {
    writeFileSync(join(dir, 't.less'), '.t { a: b; }');
    writeFileSync(join(dir, 'rule.less'), '@n: q; .@{n} { @import "t"; }');
    expect((await render('@import "rule" screen; @import "rule" print; @import "rule";')).split('a: b;')).toHaveLength(4);
  });

  it('a $prop in a sheet imported with a media query inside a rule reads that sheet\'s own declarations', async () => {
    writeFileSync(join(dir, 'box.less'), 'width: 10px; height: $width;');
    await expect(render('.r { width: 5px; @import "box" screen; }')).resolves.toContain('height: 10px;');
  });
});
