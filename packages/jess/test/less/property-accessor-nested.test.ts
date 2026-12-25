import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { Compiler } from '../../src/index.js';
import lessPlugin from '@jesscss/plugin-less';

/*
 * A `$name` property accessor must resolve the same declarations whether the
 * output is nested (the Less 5 default) or collapsed; the nested emitter used
 * to skip publishing declarations to the accessor timeline, so `$width` was a
 * name-not-found error under the default and fine under collapseNesting.
 */
const render = (source: string, collapseNesting: boolean) =>
  new Compiler({ output: { collapseNesting }, compile: { plugins: [lessPlugin()] } })
    .renderToResult({ source, language: 'less', extension: '.less' }, {});

const cases: [string, string, RegExp][] = [
  ['sibling', '.a { width: 100px; height: ($width / 2); }', /height: 50px/],
  ['parent from nested rule', '.a { width: 100px; .b { height: $width; } }', /height: 100px/],
  ['last wins', '.a { color: red; color: blue; b: $color; }', /b: blue/],
  ['from a mixin body', '.m() { width: 100px; } .a { .m(); height: $width; }', /height: 100px/]
];

describe('$property accessor resolves identically nested and collapsed', () => {
  for (const [name, source, expected] of cases) {
    it(name, async () => {
      const nested = await render(source, false);
      const flat = await render(source, true);
      expect(nested.errors, `${name} nested`).toHaveLength(0);
      expect(flat.errors, `${name} collapsed`).toHaveLength(0);
      expect(nested.css, `${name} nested`).toMatch(expected);
      expect(flat.css, `${name} collapsed`).toMatch(expected);
    });
  }
});

/*
 * Ledger V19: a `$name` in a nested rule reads the last declaration of the whole
 * rule it cascades from, as the docs page says, whichever output is written. An
 * at-rule's body is written in place in both, so there it is the last so far.
 */
describe('$property read in a nested body is the last declaration in both outputs', () => {
  it.each([
    ['the docs example', '.block { color: red; .inner { background-color: $color; } color: blue; }', 'background-color: blue'],
    ['two levels down', '.a { color: red; .b { .c { x: $color; } } color: blue; }', 'x: blue'],
    ['before a nested rule', '.a { color: red; x: $color; .b { c: d; } color: blue; }', 'x: blue'],
    ['set by a later mixin', '.m() { color: blue; } .a { color: red; .b { x: $color; } .m(); }', 'x: blue'],
    ['set in a mixin\'s if()', '.m() { if((true), { margin: blue; }); } .a { margin: red; .m(); x: $margin; }', 'x: blue'],
    ['placed by a mixin', '.m() { .b { x: $color; } } .a { color: red; .m(); color: blue; }', 'x: blue'],
    ['in a loop', '.a { color: red; each(1 2, { .b-@{value} { x: $color; } }); color: blue; }', 'x: blue'],
    ['in a guard', '.a { color: red; .b when ($color = blue) { x: y; } color: blue; }', 'x: y'],
    ['merged', '.a { color+: red; .b { x: $color; } color+: blue; }', 'x: red, blue'],
    ['in an at-rule', '.a { color: red; @media print { x: $color; } color: blue; }', 'x: blue'],
    ['the at-rule\'s own', '.a { color: red; @media print { color: green; x: $color; } color: blue; }', 'x: green'],
    ['the at-rule\'s own, in a rule in it', '.a { color: red; @media print { color: green; .c { x: $color; } } color: blue; }', 'x: green'],
    ['the at-rule\'s own, in a mixin', '.m() { @media print { color: green; x: $color; } } .a { color: red; .m(); color: blue; }', 'x: green'],
    ['the rule\'s, where the at-rule\'s own comes after', '.a { color: red; @media print { .c { x: $color; } color: green; } color: blue; }', 'x: blue'],
    ['the rule\'s, where the at-rule\'s own comes after, with a mixin', '.m() { z: 1; } .a { color: red; @media print { .c { x: $color; } color: green; .m(); } color: blue; }', 'x: blue'],
    ['two properties that read each other', '.a { width: 1px; margin: 2px; @supports (a: b) { margin: $width; .c { d: e; } width: $margin; } }', 'width: 2px'],
    ['at-rule in an at-rule', '@media print { color: red; @media screen { x: $color; } color: blue; }', 'x: red'],
    ['a page margin box', '@page { margin: 1cm; @top-left { x: $margin; } margin: 2cm; }', 'x: 1cm'],
    ['in a rule whose `&` builds a name', '.a { &-lg { width: 1px; @media print { width: 2px; x: $width; } } }', 'x: 1px'],
    ['a descriptor', '@font-face { font-family: a; x: $font-family; }', 'x: a'],
    ['an at-rule prelude', '.a { width: 1px; @media (min-width: $width) { x: y; } width: 2px; }', '(min-width: 2px)'],
    ['a variable a later mixin leaves', '.v() { @v: 1px; } .a { .c { x: @v; } .v(); }', 'x: 1px']
  ])('%s', async (_name, source, expected) => {
    for (const collapseNesting of [false, true]) {
      const { css, errors } = await render(source, collapseNesting);
      expect(errors).toHaveLength(0);
      expect(css).toContain(expected);
    }
  });

  it('writes a nested body in the order it is written, comments included', async () => {
    const source = '.m() { /*m*/ e: f; .g { h: i; } } @media print { a: b; /*1*/ .m(); /*2*/ .c { d: e; } /*3*/ x: y; }';
    const { css } = await render(source, false);
    expect(css.replace(/\s+/g, ' ').trim()).toBe(
      '@media print { a: b; /*1*/ /*m*/ e: f; .g { h: i; } /*2*/ .c { d: e; } /*3*/ x: y; }'
    );
    expect((await render(source, true)).css).toBe(css);
  });

  it('keeps an imported sheet, its first comment included, where the import stands', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'jess-prop-'));
    try {
      await writeFile(join(dir, 'sheet.less'), '/*! lead */\n.s { p: $x; }\n');
      await writeFile(join(dir, 'main.less'), '@media print { x: 1; .z { y: $x; } @import "sheet.less"; x: 2; }\n');
      for (const collapseNesting of [false, true]) {
        const { css } = await new Compiler({ output: { collapseNesting }, compile: { plugins: [lessPlugin()] } })
          .renderToResult(join(dir, 'main.less'));
        expect(css.replace(/\s+/g, ' ').trim()).toBe('@media print { x: 1; .z { y: 1; } /*! lead */ .s { p: 1; } x: 2; }');
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
