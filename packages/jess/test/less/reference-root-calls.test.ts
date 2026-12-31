/**
 * An `@import (reference)` hides what a sheet writes, not what it does: a mixin it calls at
 * its root still defines what the importer uses, and a rule named by a variable from another
 * sheet can still be extended.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const render = async (sheets: Record<string, string>, source: string, collapseNesting: false | 'native' = false): Promise<string> => {
  const dir = mkdtempSync(join(tmpdir(), 'jess-reference-'));
  dirs.push(dir);
  for (const [name, text] of Object.entries(sheets)) {
    writeFileSync(join(dir, `${name}.less`), text);
  }
  const { css, errors } = await new Compiler({ language: { less: { javascriptEnabled: true } }, output: { collapseNesting } })
    .renderToResult({ source, filePath: join(dir, 'entry.less'), extension: '.less' }, { suppressWarnings: true });
  expect(errors).toEqual([]);
  return css.replace(/\s+/g, ' ').trim();
};

describe('a call at the root of a `(reference)` sheet', () => {
  it('defines its mixins and variables', async () => {
    const lib = '.setup() { @size: 2px; .inner() { y: 2; } } .setup(); .shown { z: 1; }';
    expect(await render({ lib }, '@import (reference) "lib"; .x { width: @size; .inner(); }')).toBe('.x { width: 2px; y: 2; }');
  });

  it('runs its inline JavaScript, as Ant Design\'s theme needs', async () => {
    const palette = '.palette() { @f: ~`(function () { this.shade = function (c) { return c + "-dark"; }; })()`; } .palette();';
    expect(await render({ palette: palette, theme: '@import "palette"; @c: ~`shade("red")`;' }, '@import (reference) "theme"; .x { a: @c; }'))
      .toBe('.x { a: red-dark; }');
  });

  it.each([
    'a: 1;',
    '.q { a: 1; }',
    '@media print { .q { a: 1; } }',
    '@media print { a: 1; }',
    '@font-face { font-family: x; }',
    '@keyframes k { from { a: 1; } }',
    '@import url("x.css");',
    '/* c */ .q { a: 1; }',
    'each(1 2, { .e-@{value} { a: 1; } });'
  ])('writes nothing: %s', async (body) => {
    for (const lib of [`.m() { ${body} } .m();`, `@d: { ${body} }; @d();`]) {
      expect(await render({ lib }, '@import (reference) "lib"; .z { y: 0; }')).toBe('.z { y: 0; }');
    }
  });
});

it.each([false, 'native'] as const)('an extend reveals a hidden rule named by another sheet\'s variable: %s', async (mode) => {
  const lib = '@import "names"; .@{p}-btn { a: 1; > i { b: 2; } } .@{p}-tag { c: 3; } @media print { .wrap { .@{p}-btn { d: 4; } } }';
  const css = await render({ names: '@p: ant;', lib: lib }, '@import (reference) "lib"; .x:extend(.ant-btn all) {}', mode);
  expect(css).toBe('.x { a: 1; } .x > i { b: 2; } @media print { .wrap .x { d: 4; } }');
});

describe.each([false, 'native'] as const)('calls elsewhere in a hidden sheet: %s', (mode) => {
  it.each([
    ['@media print { @import (reference) "lib"; .w { .inner(); } }', '@media print { .w { a: 1; } }'],
    ['@layer x { @import (reference) "lib"; .w { .inner(); } }', '@layer x { .w { a: 1; } }'],
    ['@import (reference) "lib" print; .w { .inner(); }', '.w { a: 1; }']
  ])('a sheet hidden in an at-rule defines what its root calls define: %s', async (source, css) => {
    expect(await render({ lib: '.setup() { .inner() { a: 1; } b: 2; .q { c: 3; } } .setup();' }, source, mode)).toBe(css);
  });

  it('an extend reveals what a call in a hidden at-rule places, as Bootstrap 3\'s grid does', async () => {
    const lib = '.grid(@c) { .col-@{c} { w: 1; } d: 2; } .grid(xs); @media (min-width: 9px) { .grid(md); }';
    expect(await render({ lib }, '@import (reference) "lib"; .x:extend(.col-md) {}', mode)).toBe('@media (min-width: 9px) { .x { w: 1; } }');
    expect(await render({ lib }, '@import (reference) "lib"; .x:extend(.other) {}', mode)).toBe('');
  });

  it('an extend reveals what a call in a hidden rule places, as Bootstrap 3\'s navbar form does', async () => {
    const lib = '.inline() { a: 1; .control { b: 2; } @media print { .control { c: 3; } } } .form { d: 4; .inline(); }';
    const css = await render({ lib }, '@import (reference) "lib"; .x:extend(.control all) {}', mode);
    expect(css.replace(/\.form \{ (.*) \}$/, '$1').replaceAll('.form ', '')).toBe('.x { b: 2; } @media print { .x { c: 3; } }');
  });

  it.each([
    ['a rule called as a mixin, as `.clearfix();` is', '.fix { &:after { a: 1; } } .row { .fix(); } .fix; @media print { .fix(); }', '.fix all', '.x:after { a: 1; }'],
    ['a rule called in a loop', '.fix { .in { a: 1; } } each(1 2, { .t@{value} { .fix(); } });', '.fix all', '.x .in { a: 1; }'],
    ['the rules it places', '.fix { .in { a: 1; } } .t { .fix(); }', '.in all', '.fix .x { a: 1; } .t .x { a: 1; }'],
    ['a property the call reads', '.m(@a) { .q { c: @a; } } .t { w: 5px; .m($w); }', '.q all', '.t .x { c: 5px; }'],
    ['a detached ruleset in a rule', '@d: { b: 2; .q { a: 1; } }; .t { @d(); }', '.q all', '.t .x { a: 1; }'],
    ['a detached ruleset in an at-rule', '@d: { b: 2; .q { a: 1; } }; @media print { @d(); }', '.q all', '@media print { .x { a: 1; } }']
  ])('nothing hidden is written: %s', async (_name, lib, target, css) => {
    expect(await render({ lib }, `@import (reference) "lib"; .x:extend(${target}) {}`, mode)).toBe(css);
  });

  it('defines mixins for a rule in an at-rule in a rule', async () => {
    const css = await render({ lib: '.n() { a: 1; } b: 2;' }, '.w { @media print { @import (reference) "lib"; .n(); } }', mode);
    expect(css).toBe(mode === false ? '.w { @media print { a: 1; } }' : '@media print { .w { a: 1; } }');
  });
});
