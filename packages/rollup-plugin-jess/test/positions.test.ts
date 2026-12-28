import { Compiler } from 'jess';
import { beforeAll, describe, expect, it, vi } from 'vitest';

/** A value of each kind, and another of it. */
const VALUES: ReadonlyArray<readonly [string, string]> = [['red', 'blue'], ['#c00', '#0c0'], ['4px', '5px'], ['foo', 'bar'], ['3', '4'], ['"q"', '"w"'], ['50%', '60%']];

/** Each place a stylesheet may read a variable. */
const POSITIONS = [
  '@container (min-width: @x) { .a { b: c } }',
  '@container @{x} (min-width: 1px) { .a { b: c } }',
  '@layer @{x} { .a { b: c } }',
  '@scope (.@{x}) { .a { b: c } }',
  '@supports (width: @x) { .a { b: c } }',
  '@supports (width: @{x}) { .a { b: c } }',
  '@media @x { .a { b: c } }',
  '@media screen and (min-width: (@x * 2)) { .a { b: c } }',
  '@keyframes @x { from { b: c } }',
  '@keyframes k { @{x} { b: c } }',
  '.a[data-x="@{x}"] { b: c }',
  '.a:nth-child(@{x}) { b: c }',
  '.a { &-@{x} { b: c } }',
  '.a { @{x}: c }',
  '.a { p-@{x}: c }',
  '.a { b: c !@{x} }',
  '@foo @x { .a { b: c } }',
  '@foo bar(@x);',
  '@page { margin: @x }',
  '@page { @top-left { content: @x } }',
  '@counter-style z { system: @x; symbols: a }',
  '@counter-style z { .m(); } .m() { suffix: @x }',
  '@namespace @x url(a);',
  '.a { --v: @x }',
  '.a { --v: @{x} }',
  '.a { --v: { c: @{x} } }',
  '.a { b: @less.each(@x, {c: d}) }',
  '.a { @less.each(1 2, { c-@{value}: @x }); }',
  '.m(@n) { p-@{n}: v } .a { .m(@x); }',
  '.m(@n) when (iscolor(@n)) { b: v } .a { .m(@x); }',
  '.m(@n) when (default()) { b: @n } .a { .m(@x); }',
  '.m(@n; @r...) { b: @arguments; c: @less.length(@r); d: @n } .a { .m(@x; @x, 2); }',
  '.m(foo) { b: 1 } .m(@z) when (default()) { b: 2 } .a { .m(@x); }',
  '.m() { @r: @x; } .a { @k: .m(); b: @k[@r]; }',
  '.a { b: @less.svg-gradient(to right, @x, #000) }',
  '.a { b: @less.get-unit(@x) @less.isnumber(@x) @less.iscolor(@x) @less.iskeyword(@x) @less.isstring(@x) }',
  '.a { b: @less.unit(@x, em) @less.convert(@x, cm) }',
  '.a { b: @less.%("%s", @x) }',
  '.a { b: @less.data-uri("text/plain", "a@{x}") }',
  '@import (css) url("a@{x}.css");',
  '@import "a.css" screen and (min-width: @x);',
  '.a { b: if(style(--k: @x): 1; else: 2) }',
  '.a { filter: alpha(opacity=@x) }',
  '.a { b: ~"a@{x}" ; c: @less.e("@{x}") }',
  '.a { b: @less.selector(".a@{x}") }',
  '@k: ~".b-@{x}"; @{k} { b: c }',
  '@d: { b: @x }; @media (width) { @d(); }',
  '.a { b+: @x; b+: 2; c+_: @x; c+_: 3 }',
  '.a { b: @x; c: $b; d: @less.if(($b = red), 1, 2) }',
  '.a { @k: @less.if((@x = red), "y", "z"); .c-@{k} { b: c } }',
  '.a:extend(.b@{x}) { b: c } .bred { d: e }',
  '@less.if((@x = red), { .a { b: c } });',
  '.a { b: attr(data-@{x}) }',
  '.a { grid-template-areas: "@{x} b" "c d" }',
  '.a { b: @less.color(@x) }',
  '.a { b: calc(1px + @x) max(@x, 2px) }',
  '.a { b: -@x +@x }',
  '.a { b: @x/2 (@x/2) @x / 2 }',
  '.a { b: U+26, @x }',
  '@font-feature-values @x { @styleset { a: 1 } }',
  '@view-transition { navigation: @x }',
  '@property --z { syntax: "<color>"; initial-value: @x; inherits: true }',
  '.a { transition+: @x 1s }',
  '.a { b: @x !important; .b(@x) !important; } .b(@q) { r: (@q) }',
  '.g { .m(@v) { b: @v } } .a { .g.m(@x); }',
  '@r: @less.range(3); .a { b: @less.extract(@r, 2) @x }',
  '@s: { k: @x; n: { z: @x } }; .a { b: @s[k] @s[n][z]; }',
  '.a { @m: { b: @x }; @m(); c: d }',
  '.lp(@i) when (@i > 0) { w-@{i}: (@x * @i); .lp((@i - 1)); } .a { .lp(2); }',
  '.lp(@i) when (@i > 0) { w: @i; .lp((@i - 1)); } .a { .lp(@x); }'
];

const compiler = new Compiler();
const compile = (source: string) => compiler.renderToResult({ filePath: 'entry.less', source: `@use "#less";\n${source}`, language: 'less' });

/**
 * Wherever a stylesheet reads an exposed variable, its CSS follows `set()` or the
 * compile says it cannot: never the old value written for good. And exposing is
 * the only thing the error is about.
 */
describe('an exposed variable read', () => {
  /* Most of these are errors, which a compile prints. */
  beforeAll(() => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  it.each(POSITIONS)('follows, or is an error: %s', async (rules) => {
    for (const [value, other] of VALUES) {
      const [exposed, now, later] = await Promise.all([`@expose x;\n@x: ${value};`, `@x: ${value};`, `@x: ${other};`].map(declared => compile(`${declared}\n${rules}`)));
      if (exposed!.errors.length > 0) {
        if (now!.errors.length === 0) {
          expect(exposed!.errors[0]!.code, value).toMatch(/^eval\/expose-/);
        }
      } else {
        expect(now!.errors, value).toEqual([]);
        if (now!.css !== later!.css) {
          expect(exposed!.css, value).toContain('var(--x');
        }
      }
    }
  });
});
