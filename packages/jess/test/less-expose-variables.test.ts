import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Compiler } from '../src/index.js';
import { unkeyed, unkeyedNames } from './unkeyed.js';

/**
 * Ledger A4 (owner 2026-11-01): a variable named by `@expose` publishes a
 * custom property (`@expose brand, gap;`, A20). Every CSS value that reads it is `var(--name, <its
 * compile-time value>)`; a read where a `var()` cannot stand in is an error,
 * and an exposed variable nothing reads is a no-op. Browser-runtime spec, slice 1.
 */
async function render(source: string, compress = false): Promise<string> {
  const compiler = new Compiler(compress ? { output: { compress: true } } : {});
  return unkeyed(String(await compiler.renderString(source, { filePath: 'entry.less', extension: '.less', suppressWarnings: true })));
}

async function result(source: string) {
  return new Compiler({}).renderToResult({ filePath: 'entry.less', source, language: 'less' });
}

async function runtime(source: string): Promise<unknown> {
  return unkeyedNames((await new Compiler({}).renderToResult({ filePath: 'entry.less', source, language: 'less' })).runtime);
}

describe('Less @expose variables (A4)', () => {
  /* Chrome 156: a percentage beside number channels is invalid in the comma syntax; `--r: 0.1` is rgb(26, 0, 0). */
  it.each([
    ['@r: 10; .x { v: @less.rgb(@r, 0, 0); }', 'v: rgb(var(--r, 10), 0, 0);'],
    ['@r: 10%; .x { v: @less.rgb(@r, 0, 0); }', 'v: rgb(calc(var(--r, 0.1) * 100 * 2.55), 0, 0);'],
    ['@r: 10%; .x { v: @less.rgba(@r, 128, 0, .5); }', 'v: rgba(calc(var(--r, 0.1) * 100 * 2.55), 128, 0, 0.5);'],
    ['@r: 10%; .x { v: @less.rgb(@r, 0%, 0%); }', 'v: rgb(calc(var(--r, 0.1) * 100%), 0%, 0%);'],
    ['@r: 2px; .x { v: @less.rgb(@r, 0, 0); }', 'v: rgb(calc(var(--r, 2px) / 1px), 0, 0);'],
    ['@h: 30; .x { v: @less.hsv(@h, 50%, 75%); }', 'v: hwb(var(--h, 30) 37.5% 25%);'],
    ['@h: 30deg; .x { v: @less.hsv(@h, 50%, 75%); }', 'v: hwb(var(--h, 30deg) 37.5% 25%);'],
    ['@h: 30px; .x { v: @less.hsv(@h, 50%, 75%); }', 'v: hwb(calc(var(--h, 30px) / 1px) 37.5% 25%);'],
    ['@a: 50%; .x { v: @less.rgba(#c00, @a); }', 'v: rgb(from #c00 r g b / calc(var(--a, 0.5) * 100%));'],
    ['@a: 2px; .x { v: @less.rgba(#c00, @a); }', 'v: rgb(from #c00 r g b / calc(var(--a, 2px) / 1px));'],
    ['@b: 5px; .x { v: @less.mod(10px, @b); }', 'v: rem(10px, var(--b, 5px));'],
    ['@b: 5px; .x { v: @less.mod(10em, @b); }', 'v: rem(10em, var(--b, 5px) / 1px * 1em);']
  ])('one slot field answers whether a form holds the value: %s', async (source, written) => {
    const name = /@(\w+):/.exec(source)?.[1];
    await expect(render(`@use "#less";\n@expose ${name};\n${source}`)).resolves.toContain(written);
  });

  /* The runtime sets a `%` export as its ratio (`vars({ r: '50%' })` is `--r: 0.5`), so a colour written as CSS reads it as every other value does. */
  it.each([
    ['@use "#less";\n', 'rgb(@r, 0, 0)', 'rgb(calc(var(--r, 0.1) * 100%), 0, 0)'],
    ['@use "#less";\n', 'rgb(@r 0 0)', 'rgb(calc(var(--r, 0.1) * 100%) 0 0)'],
    ['@use "#less";\n', 'hsl(120, @r, 50%)', 'hsl(120, calc(var(--r, 0.1) * 100%), 50%)'],
    ['@use "#less";\n', 'hsl(120 50% 50% / @r)', 'hsl(120 50% 50% / calc(var(--r, 0.1) * 100%))'],
    ['', 'rgb(@r, 0, 0)', 'rgb(calc(var(--r, 0.1) * 100%), 0, 0)'],
    ['', 'hsl(120, @r, 50%)', 'hsl(120, calc(var(--r, 0.1) * 100%), 50%)']
  ])('a colour written as CSS reads an exposed percentage as its ratio: %s%s', async (use, written, printed) => {
    const exported = await result(`${use}@expose r;\n@r: 10%;\n.x { v: ${written}; }`);
    expect(exported.css).toContain(`v: ${printed};`);
    expect(exported.runtime?.ratios).toEqual(['r']);
  });

  it('a colour written as CSS reads an export of an exposed percentage as its ratio', async () => {
    await expect(render('@use "#less";\n@expose a, b;\n@a: 10%;\n@b: @a;\n.x { v: rgb(@b, 0%, 0%); }')).resolves.toContain('v: rgb(calc(var(--b, var(--a, 0.1)) * 100%), 0%, 0%);');
  });

  it.each([
    ['@less.rgb(1 2 3)', 'rgb(1 2 3)'],
    ['@less.rgba(10% 20% 30% / 50%)', 'rgb(10% 20% 30% / 50%)'],
    ['@less.rgb(@c)', 'rgb(1 2 3)'],
    ['@less.rgb((1 + 1) 2 3)', 'rgb(2 2 3)'],
    ['@less.hsl(120 50% 50%)', 'hsl(120deg 50% 50%)'],
    ['@less.hsla(.5turn 50 50 / .5)', 'hsl(0.5turn 50% 50% / 0.5)'],
    ['@less.hsl(120 150% 50%)', 'hsl(120 150% 50%)'],
    ['@less.rgb(from red r g b)', 'rgb(from red r g b)'],
    ['@less.hsl(none 50% 50%)', 'hsl(none 50% 50%)'],
    ['@less.rgb(var(--c))', 'rgb(var(--c))'],
    ['@less.hsl(120 var(--s) 50%)', 'hsl(120 var(--s) 50%)'],
    ['@less.lightness(@less.hsl(120 50 30))', '30%'],
    ['@less.darken(@less.rgb(100 0 0), 10%)', 'rgb(49, 0, 0)']
  ])('takes a color written with spaces: %s', async (call, printed) => {
    await expect(render(`@use "#less";\n@c: 1 2 3;\n.x { v: ${call}; }`)).resolves.toContain(`v: ${printed};`);
  });

  it.each(['@less.rgb(@x/2 0 0)', '@less.hsl(@x/2 50% 50%)', '@less.rgb(#abc / 50%)', '@less.rgb(1 2)', '@less.rgb(red 2 3)', '@less.rgb(1 2 3 4)'])('rejects what is no color written with spaces: %s', async (call) => {
    await expect(render(`@use "#less";\n@x: 200;\n.x { v: ${call}; }`)).rejects.toMatchObject({ reason: expect.stringContaining('Invalid arguments') });
  });

  it.each(['@less.rgb(5)', '@less.rgb(foo)', '@less.hsl(red)'])('refuses what is no color: %s', async (call) => {
    await expect(render(`@use "#less";\n.x { v: ${call}; }`)).rejects.toMatchObject({ code: 'eval/invalid-function' });
  });

  it.each([
    ['@less.rgb(var(--r), 10%, 0)', 'rgb(var(--r), 25.5, 0)'],
    ['@less.rgb(10%, 0, var(--b))', 'rgb(25.5, 0, var(--b))'],
    ['@less.rgb(var(--r), 10%, 0%)', 'rgb(var(--r), 10%, 0%)'],
    ['@less.rgb(10%, 0, 0, var(--a))', 'rgb(25.5, 0, 0, var(--a))'],
    ['@less.rgb(var(--r), 0, 0, 50%)', 'rgb(var(--r), 0, 0, 50%)']
  ])('a percentage channel beside a number is a number in the comma syntax, the alpha aside: %s', async (call, printed) => {
    await expect(render(`@use "#less";\n.x { v: ${call}; }`)).resolves.toContain(`v: ${printed};`);
  });

  it('math beside a slash follows an exposed variable as the one piece of math it is (P35)', async () => {
    const css = await render('@use "#less";\n@expose b;\n@b: 1;\n@v: @b / 2 + 1;\n.x { a: @v; b: (@v); c: @v * 2; d: -@v; e: @less.percentage(@v); f: @less.ceil(@v); }');
    for (const line of [
      'a: var(--b, 1) / 3;',
      'b: calc(var(--b, 1) / 2 + 1);',
      'c: calc((var(--b, 1) / 2 + 1) * 2);',
      'd: calc(-1 * (var(--b, 1) / 2 + 1));',
      'e: calc((var(--b, 1) / 2 + 1) * 100%);',
      'f: round(up, var(--b, 1) / 2 + 1, 1);'
    ]) {
      expect(css).toContain(line);
    }
  });

  it('a built-in reading an exposed slash list keeps its recipe', async () => {
    const css = await render('@use "#less";\n@expose a;\n@a: 1/2;\n.x { b: @less.percentage(@a); c: @less.ceil(@a); }');
    expect(css).toContain('b: var(--a-percentage, 50%);');
    expect(css).toContain('c: var(--a-ceil, 1);');
  });

  it.each([
    ['@expose brand;\n@brand: #c00;\n.btn { color: @brand; }', 'color: var(--brand, #c00);'],
    ['@-expose brand;\n@brand: #c00;\n.btn { color: @brand; }', 'color: var(--brand, #c00);'],
    ['@expose brand;\n@brand: #c00;\n.btn { border: 1px solid @brand; }', 'border: 1px solid var(--brand, #c00);'],
    ['@expose brand;\n@brand: #c00;\n@accent: @brand;\n.btn { color: @accent; }', 'color: var(--brand, #c00);'],
    ['.btn { color: @brand; }\n@expose brand;\n@brand: #c00;', 'color: var(--brand, #c00);'],
    ['@expose fonts;\n@fonts: Inter, sans-serif;\nbody { font-family: @fonts; }', 'font-family: var(--fonts, Inter, sans-serif);'],
    ['@expose gap;\n@gap: 8px;\n.grid { gap: calc(@gap * 2); }', 'gap: calc(var(--gap, 8px) * 2);'],
    ['@expose gap;\n@gap: 8px;\n.grid { gap: @gap * 2; }', 'gap: calc(var(--gap, 8px) * 2);'],
    ['@expose brand;\n@brand: #c00;\n.btn { background: color-mix(in srgb, @brand, white); }', 'background: color-mix(in srgb, var(--brand, #c00), white);'],
    ['@expose brand;\n@brand: #c00 !important;\n.btn { color: @brand; }', 'color: var(--brand, #c00) !important;'],
    ['@expose gap;\n@gap: 8px;\n.grid { gap: @{gap}; }', 'gap: var(--gap, 8px);'],
    ['@expose gap;\n@gap: 8px;\n.grid { gap: foo(@gap); }', 'gap: foo(var(--gap, 8px));'],
    ['@expose brand;\n@brand: #c00;\n.btn { color: isdefined(@brand); }', 'color: true;']
  ])('writes a read of the exposed variable as var(): %s', async (source, expected) => {
    await expect(render(source)).resolves.toContain(expected);
  });

  it.each([
    ['translate(@a * 2, 0)', 'translate(calc(var(--a, 2px) * 2), 0)'],
    ['translate(-@a, 0)', 'translate(calc(-1 * var(--a, 2px)), 0)'],
    ['translate(@a * 2 1px)', 'translate(calc(var(--a, 2px) * 2) 1px)'],
    ['drop-shadow(0 0 @a * 2 red)', 'drop-shadow(0 0 calc(var(--a, 2px) * 2) red)'],
    ['translate(@a + @b, 0)', 'translate(calc(var(--a, 2px) + 3px), 0)'],
    ['max(@a * 2, 1px)', 'max(var(--a, 2px) * 2, 1px)'],
    ['translate(max(@a * 2, 1px), 0)', 'translate(max(var(--a, 2px) * 2, 1px), 0)'],
    ['translate(calc(@a * 2), 0)', 'translate(calc(var(--a, 2px) * 2), 0)'],
    ['translate(var(--q) * 2, 0)', 'translate(var(--q) * 2, 0)'],
    ['foo(@a + bar)', 'foo(var(--a, 2px) + bar)'],
    ['translate(@a - auto, 0)', 'translate(var(--a, 2px) - auto, 0)'],
    ['rotate(@a / 2)', 'rotate(var(--a, 2px) / 2)'],
    ['translate(@b * 2, 0)', 'translate(6px, 0)']
  ])('writes math on an exposed variable in a call written out as the top level does: %s', async (written, expected) => {
    await expect(render(`@expose a;\n@a: 2px;\n@b: 3px;\n.x { transform: ${written}; }`)).resolves.toContain(`transform: ${expected};`);
  });

  it('writes math on an exposed colour in a call written out as the top level does (V39)', async () => {
    const colour = 'rgb(from var(--c, #f00) clamp(0, r * 2, 255) clamp(0, g * 2, 255) clamp(0, b * 2, 255))';
    expect(await render('@expose c;\n@c: #f00;\n.x { color: @c * 2; }')).toContain(`color: ${colour};`);
    expect(await render('@expose c;\n@c: #f00;\n.x { transform: translate(@c * 2, 0); }')).toContain(`transform: translate(${colour}, 0);`);
  });

  it('writes a compressed var() in compressed output', async () => {
    await expect(render('@expose brand;\n@brand: #c00;\n.btn { color: @brand; }', true)).resolves.toBe('.btn{color:var(--brand,#c00)}');
  });

  it('leaves a nested shadow of the name its own value', async () => {
    await expect(render('@expose brand;\n@brand: #c00;\n.btn { @brand: blue; color: @brand; }')).resolves.toContain('color: blue;');
  });

  /* jesscss/jess#568: the declaration behind a read's var() is excluded while it evaluates. */
  it('reads the earlier declaration when an exposed variable is redeclared in terms of itself', async () => {
    await expect(result('@brand: 1px;\n@expose brand;\n.a { c: @brand; }\n@brand: @brand + 1;'))
      .resolves.toMatchObject({ css: '.a {\n  c: var(--brand, 2px);\n}\n', errors: [] });
  });

  it('is a no-op when nothing reads the exposed variable', async () => {
    await expect(render('@expose brand;\n@brand: #c00;\n.btn { color: red; }')).resolves.toBe('.btn {\n  color: red;\n}\n');
  });

  it('puts the document in modern mode (P36)', async () => {
    await expect(render('@expose brand;\n@brand: #c00;\n.btn { width: round(1.5px); }')).resolves.toContain('width: round(1.5px);');
  });

  it.each([
    ['a selector', '@expose size;\n@size: lg;\n.btn-@{size} { padding: 0; }'],
    ['a media query', '@expose bp;\n@bp: 640px;\n@media (min-width: @bp) { .a { b: c; } }'],
    ['a guard', '@expose theme;\n@theme: dark;\n.a when (@theme = dark) { b: c; }'],
    ['a guard on a mixin argument', '@expose brand;\n@brand: #c00;\n.tint(@c) when (iscolor(@c)) { color: @c; }\n.btn { .tint(@brand); }'],
    ['a guard, computed', '@use "#less";\n@expose brand;\n@brand: #c00;\n.a when (@less.lightness(@brand) > 10%) { b: c; }'],
    ['a list a computed function reads that holds what the page cannot read', '@use "#less";\n@expose w;\n@w: 8px;\n@a: 1px foo(@w);\n.a { v: @less.length(@a); }'],
    ['a guard on a computed mixin argument', '@use "#less";\n@expose brand;\n@brand: #c00;\n.m(@l) when (@l > 10%) { v: yes; }\n.a { .m(@less.lightness(@brand)); }'],
    ['a selector from a computed mixin argument', '@use "#less";\n@expose brand;\n@brand: #c00;\n.m(@l) { .x-@{l} { v: 1; } }\n.a { .m(@less.lightness(@brand)); }'],
    ['a selector from a rest parameter', '@expose size;\n@size: lg;\n.m(@rest...) { .x-@{rest} { v: 1; } }\n.a { .m(@size); }'],
    ['a selector from @arguments', '@expose size;\n@size: lg;\n.m(@a) { .x-@{arguments} { v: 1; } }\n.a { .m(@size); }'],
    ['a guard on a rest parameter', '@expose w;\n@w: 8px;\n.m(@rest...) when (@rest > 10%) { v: yes; }\n.a { .m(@w); }'],
    ['a guard on @arguments', '@expose w;\n@w: 8px;\n.m(@a) when (@arguments > 10%) { v: yes; }\n.a { .m(@w); }'],
    ['a type guard on a rest parameter', '@expose brand;\n@brand: #c00;\n.m(@rest...) when (iscolor(@rest)) { v: yes; }\n.a { .m(@brand); }'],
    ['an if() statement condition', '@use "#less";\n@expose w;\n@w: 8px;\n.a { @less.if((@w > 2px), { v: yes; }); }'],
    ['an each() list', '@use "#less";\n@expose w;\n@w: 8px;\n@less.each(@w, { .a { v: @value; } });']
  ])('rejects a read in %s', async (_where, source) => {
    await expect(render(source)).rejects.toMatchObject({ code: 'eval/expose-not-a-value' });
  });

  /* CSS reads no var() in a string, a url() or part of a word, so the text is one value the page puts together (values.test.ts of rollup-plugin-jess). */
  it.each([
    ['a string', '@expose icon;\n@icon: star;\n.a { v: "a @{icon}"; }', 'icon-text', '"a star"'],
    ['a url', '@expose icon;\n@icon: star;\n.a { v: url("@{icon}.svg"); }', 'icon-url', 'url("star.svg")'],
    ['a url of a variable', '@expose icon;\n@icon: "a.svg";\n.a { v: url(@icon); }', 'icon-url', 'url("a.svg")'],
    ['text spliced around it', '@expose n;\n@n: 2;\n.a { v: @{n}px; }', 'n-text', '2px'],
    ['a string from a computed mixin argument', '@use "#less";\n@expose brand;\n@brand: #c00;\n.m(@l) { v: "@{l}"; }\n.a { .m(@less.lightness(@brand)); }', 'brand-text', '"40%"'],
    ['a string from a rest parameter', '@expose icon;\n@icon: star;\n.m(@rest...) { v: "@{rest}"; }\n.a { .m(@icon); }', 'icon-text', '"star"']
  ])('writes a read in %s as one generated property', async (_where, source, name, text) => {
    const css = await render(source);
    expect(css.replace(/(-text|-url)-\w{5}-\w{4},/, '$1,')).toBe(`.a {\n  v: var(--${name}, ${text});\n}\n`);
  });

  it.each([
    ['a custom property that would read itself', '@expose brand;\n@brand: #c00;\n:root { --brand: @{brand}; }', 'in `--brand` itself'],
    ['an address `rootpath` changes', '@expose img;\n@img: "a.png";\n.a { b: url("@{img}"); }', 'which the runtime cannot do']
  ])('rejects %s', async (_where, source, reason) => {
    await expect(new Compiler({ language: { less: { rootpath: 'https://x.test/' } } }).renderString(source, { filePath: '/entry.less', extension: '.less' }))
      .rejects.toMatchObject({ code: 'eval/expose-not-a-value', reason: expect.stringContaining(reason) });
  });

  /* css-values-5 "Resolving in Properties": var() is valid in a property's value and in no other context. */
  it.each([
    ['@font-face', '@font-face { font-family: @x; src: url(a.woff2); }'],
    ['@font-face', '@font-face { .m(@x); }\n.m(@v) { font-family: @v; }'],
    ['@font-face', '.m(@x);\n.m(@v) { @font-face { font-family: @v; } }'],
    ['@property', '@property --a { syntax: "*"; inherits: true; initial-value: @less.percentage(@x); }'],
    ['@counter-style', '@counter-style z { pad: @x "0"; }'],
    ['@font-feature-values', '@font-feature-values F { @styleset { a: @x; } }'],
    ['@view-transition', '@view-transition { navigation: @less.if((@x = 2), auto, none); }'],
    ['@color-profile', '@color-profile --z { src: @x; }']
  ])('rejects a read in a descriptor of %s, which takes no var(): %s', async (atRule, body) => {
    const source = `@use "#less";\n@expose x;\n@x: 2;\n${body}\n.after { v: @x; }`;
    await expect(render(source)).rejects.toMatchObject({ code: 'eval/expose-not-a-value', reason: expect.stringContaining(`in a descriptor of ${atRule}, where CSS allows no var()`) });
    await expect(render(source.replace('@expose x;\n', ''))).resolves.toContain(atRule);
  });

  it('writes a var() in an at-rule that holds properties, and in @font-palette-values (css-fonts-4)', async () => {
    const css = await render('@expose x;\n@x: 1cm;\n@page { margin: @x; }\n@keyframes k { to { top: @x; } }\n@position-try --p { top: @x; }\n@font-palette-values --z { base-palette: @x; }\n@font-face { font-family: F; }\n.a { top: @x; }');
    expect(css.match(/var\(--x, 1cm\)/g)).toHaveLength(5);
  });

  it.each([
    ['a mixin argument', '@expose brand;\n@brand: #c00;\n.tint(@c) { color: @c; }\n.btn { .tint(@brand); }', 'color: var(--brand, #c00);'],
    ['a mixin argument in a list', '@expose w;\n@w: 8px;\n.m(@a) { margin: @a; }\n.a { .m(@w 2px); }', 'margin: var(--w, 8px) 2px;'],
    ['a mixin default', '@expose brand;\n@brand: #c00;\n.tint(@c: @brand) { color: @c; }\n.btn { .tint(); }', 'color: var(--brand, #c00);'],
    ['a computed function', '@use "#less";\n@expose brand;\n@brand: #c00;\n.a { v: @less.lightness(@brand); }', 'v: var(--brand-lightness, 40%);'],
    ['a computed function of a list', '@use "#less";\n@expose list;\n@list: a, b, c;\n.a { v: @less.length(@list); }', 'v: var(--list-length, 3);'],
    ['a computed function of a mixin argument', '@use "#less";\n@expose brand;\n@brand: #c00;\n.tint(@c) { color: @less.lightness(@c); }\n.btn { .tint(@brand); }', 'color: var(--brand-lightness, 40%);'],
    ['nested computed functions', '@use "#less";\n@expose brand;\n@brand: #c00;\n.a { v: @less.luma(@less.multiply(@brand, #888)); }', 'v: var(--brand-luma, 3.2512099914%);'],
    ['a computed mixin argument a computed function reads', '@use "#less";\n@expose brand;\n@brand: #c00;\n.m(@c) { v: @less.lightness(@c); }\n.a { .m(@less.darken(@brand, 10%)); }', 'v: var(--brand-lightness, 30%);'],
    ['a direct mixin argument', '@expose brand;\n@brand: #c00;\n.m(@c) { color: @c; }\n.a { .m(@brand); }', 'color: var(--brand, #c00);'],
    ['a rest parameter', '@expose w;\n@w: 8px;\n.m(@rest...) { margin: @rest; }\n.a { .m(@w); }', 'margin: var(--w, 8px);'],
    ['@arguments', '@expose w;\n@w: 8px;\n.m(@a) { margin: @arguments; }\n.a { .m(@w); }', 'margin: var(--w, 8px);'],
    ['a computed function of a rest parameter', '@use "#less";\n@expose brand;\n@brand: #c00;\n.m(@rest...) { v: @less.length(@rest); }\n.a { .m(@brand; 2); }', 'v: var(--brand-length, 2);'],
    ['a computed function in calc()', '@use "#less";\n@expose brand;\n@brand: #c00;\n.a { v: calc(@less.lightness(@brand) * 2); }', 'v: calc(var(--brand-lightness, 40%) * 2);'],
    ['a function with a CSS form', '@use "#less";\n@expose brand;\n@brand: #c00;\n.a { v: @less.darken(@brand, 10%); }', 'v: hsl(from var(--brand, #c00) h s clamp(0, l - 10, 100));'],
    ['nested CSS forms', '@use "#less";\n@expose brand;\n@brand: #c00;\n.a { v: @less.lighten(@less.darken(@brand, 10%), 5%); }', 'v: hsl(from hsl(from var(--brand, #c00) h s clamp(0, l - 10, 100)) h s clamp(0, l + 5, 100));'],
    ['a CSS form as a mixin argument', '@use "#less";\n@expose brand;\n@brand: #c00;\n.m(@c) { v: @c; }\n.a { .m(@less.darken(@brand, 10%)); }', 'v: hsl(from var(--brand, #c00) h s clamp(0, l - 10, 100));'],
    ['a CSS form of a mixin argument', '@use "#less";\n@expose brand;\n@brand: #c00;\n.m(@c) { v: @less.darken(@c, 10%); }\n.a { .m(@brand); }', 'v: hsl(from var(--brand, #c00) h s clamp(0, l - 10, 100));'],
    ['an if() arm', '@use "#less";\n@expose brand;\n@brand: #c00;\n.a { v: @less.if((true), @brand, blue); }', 'v: var(--brand, #c00);'],
    ['an if() statement arm', '@use "#less";\n@expose brand;\n@brand: #c00;\n.a { @less.if((true), { v: @brand; }); }', 'v: var(--brand, #c00);'],
    ['an each() body', '@use "#less";\n@expose brand;\n@brand: #c00;\n@less.each(1 2, { .a-@{value} { v: @brand; } });', '.a-2 {\n  v: var(--brand, #c00);'],
    ['the %() format function by its other name', '@use "#less";\n@expose w;\n@w: 8px;\n.a { v: @less.string-format("%s-y", @w); }', 'v: var(--w-string-format, "8px-y");'],
    ['a unit, which picks no form', '@use "#less";\n@expose u;\n@u: em;\n.b { v: @less.unit(5px, @u); }', 'v: var(--u-unit, 5em);'],
    ['a method, which picks no form', '@use "#less";\n@expose m;\n@m: relative;\n.b { v: @less.darken(#c00, 10%, @m); }', 'v: var(--m-darken, #b80000);']
  ])('follows the exposed variable through %s', async (_what, source, expected) => {
    await expect(render(source)).resolves.toContain(expected);
  });

  it.each([
    ['an amount', '@use "#less";\n@expose a;\n@a: 10%;\n.b { v: @less.darken(#c00, @a); }', 'v: hsl(from #c00 h s clamp(0, l - var(--a, 0.1) * 100, 100));'],
    ['a percentage turned into a length', '@use "#less";\n@expose a;\n@a: 50%;\n.b { v: @less.unit(@a, px); }', 'v: calc(var(--a, 0.5) * 100 * 1px);'],
    ['a number', '@use "#less";\n@expose a;\n@a: 0.5;\n.b { v: @less.percentage(@a); }', 'v: calc(var(--a, 0.5) * 100%);'],
    ['a divisor in the dividend\'s unit', '@use "#less";\n@expose a;\n@a: 2px;\n.b { v: @less.mod(5px, @a); }', 'v: rem(5px, var(--a, 2px));'],
    ['a divisor in the dividend\'s unit, in any case', '@use "#less";\n@expose a;\n@a: 2px;\n.b { v: @less.mod(5PX, @a); }', 'v: rem(5PX, var(--a, 2px));'],
    ['decimal places on a length', '@use "#less";\n@expose a;\n@a: 2;\n.b { v: @less.round(1px, @a); }', 'v: calc(sign(1px) * round(abs(1px), pow(10, -1 * clamp(0, round(to-zero, var(--a, 2), 1), 292)) * 1px));']
  ])('takes the exposed variable in a form that holds its value: %s', async (_what, source, expected) => {
    await expect(render(source)).resolves.toContain(expected);
  });

  it.each([
    ['a colour', '@expose c;\n@c: #c00;\n.a { v: (@c * 2); }', 'v: rgb(from var(--c, #c00) clamp(0, r * 2, 255) clamp(0, g * 2, 255) clamp(0, b * 2, 255));'],
    ['a colour keyword', '@expose c;\n@c: red;\n.a { v: (@c * 2); }', 'v: rgb(from var(--c, red) clamp(0, r * 2, 255) clamp(0, g * 2, 255) clamp(0, b * 2, 255));'],
    ['a colour bound as a mixin argument', '@expose c;\n@c: #c00;\n.m(@p) { v: (@p * 2); }\n.a { .m(@c); }', 'v: rgb(from var(--c, #c00) clamp(0, r * 2, 255) clamp(0, g * 2, 255) clamp(0, b * 2, 255));'],
    ['a colour beside a known colour', '@expose c;\n@c: #c00;\n.a { v: @c + #111; }', 'v: rgb(from var(--c, #c00) clamp(0, r + 17, 255) clamp(0, g + 17, 255) clamp(0, b + 17, 255) / 1);'],
    ['a colour after a known colour', '@expose c;\n@c: #c00;\n.a { v: #111 - @c; }', 'v: rgb(from var(--c, #c00) clamp(0, 17 - r, 255) clamp(0, 17 - g, 255) clamp(0, 17 - b, 255) / 1);'],
    ['a colour beside a translucent colour', '@expose c;\n@c: #c00;\n.a { v: @c + #00000080; }', 'v: rgb(from var(--c, #c00) clamp(0, r + 0, 255) clamp(0, g + 0, 255) clamp(0, b + 0, 255) / calc(alpha * 0.4980392157 + 0.5019607843));'],
    ['a colour after a number', '@expose c;\n@c: #c00;\n.a { v: (2 - @c); }', 'v: rgb(from var(--c, #c00) clamp(0, 2 - r, 255) clamp(0, 2 - g, 255) clamp(0, 2 - b, 255) / 1);'],
    ['a colour under %', '@expose c;\n@c: #c00;\n.a { v: (@c % 2); }', 'v: rgb(from var(--c, #c00) clamp(0, rem(r, 2), 255) clamp(0, rem(g, 2), 255) clamp(0, rem(b, 2), 255));'],
    ['a number beside a known colour', '.a { v: #111 * var(--k); }', 'v: rgb(clamp(0, 17 * var(--k), 255) clamp(0, 17 * var(--k), 255) clamp(0, 17 * var(--k), 255));'],
    ['a number before a translucent colour', '.a { v: var(--k) - #11111180; }', 'v: rgb(clamp(0, var(--k) - 17, 255) clamp(0, var(--k) - 17, 255) clamp(0, var(--k) - 17, 255));'],
    ['a number beside a translucent colour', '.a { v: #11111180 * var(--k); }', 'v: rgb(clamp(0, 17 * var(--k), 255) clamp(0, 17 * var(--k), 255) clamp(0, 17 * var(--k), 255) / 0.5019607843);'],
    ['a chain, clamped once at its output', '@expose c;\n@c: #c00;\n.a { v: ((@c * 2) - #111); }', 'v: rgb(from var(--c, #c00) clamp(0, (r * 2) - 17, 255) clamp(0, (g * 2) - 17, 255) clamp(0, (b * 2) - 17, 255) / 1);'],
    ['a chain over a number', '.a { v: (#111 * var(--k)) + #222; }', 'v: rgb(clamp(0, (17 * var(--k)) + 34, 255) clamp(0, (17 * var(--k)) + 34, 255) clamp(0, (17 * var(--k)) + 34, 255));'],
    ['a chain of translucent colours', '@expose c;\n@c: #c00;\n.a { v: (@c + #00000080) + #00000080; }', 'v: rgb(from var(--c, #c00) clamp(0, (r + 0) + 0, 255) clamp(0, (g + 0) + 0, 255) clamp(0, (b + 0) + 0, 255) / calc((alpha * 0.4980392157 + 0.5019607843) * 0.4980392157 + 0.5019607843));'],
    ['an exposed length, its unit unread', '@expose n;\n@n: 2px;\n.a { v: #111 * @n; }', 'v: rgb(clamp(0, 17 * (var(--n, 2px) / 1px), 255) clamp(0, 17 * (var(--n, 2px) / 1px), 255) clamp(0, 17 * (var(--n, 2px) / 1px), 255));'],
    ['an exposed percentage, its unit unread', '@expose n;\n@n: 50%;\n.a { v: #111 * @n; }', 'v: rgb(clamp(0, 17 * ((var(--n, 0.5) * 100%) / 1%), 255) clamp(0, 17 * ((var(--n, 0.5) * 100%) / 1%), 255) clamp(0, 17 * ((var(--n, 0.5) * 100%) / 1%), 255));'],
    ['math only the browser knows', '.a { v: #111 + -var(--a); }', 'v: rgb(clamp(0, 17 + (-1 * var(--a)), 255) clamp(0, 17 + (-1 * var(--a)), 255) clamp(0, 17 + (-1 * var(--a)), 255));'],
    ['a calc()', '.a { v: #111 + calc(var(--a) * 2); }', 'v: rgb(clamp(0, 17 + (var(--a) * 2), 255) clamp(0, 17 + (var(--a) * 2), 255) clamp(0, 17 + (var(--a) * 2), 255));']
  ])('writes colour maths with one side only the browser knows as a relative colour (V39): %s', async (_what, source, expected) => {
    await expect(render(source)).resolves.toContain(expected);
  });

  it('divides a colour by what only the browser knows under math: always, as it divides by a number (V13)', async () => {
    const always = new Compiler({ language: { less: { math: 'always' } } });
    await expect(always.renderString('.a { v: #111 / var(--k); w: var(--k) / #111; }', { filePath: 'entry.less', extension: '.less' })).resolves
      .toBe('.a {\n  v: rgb(clamp(0, 17 / var(--k), 255) clamp(0, 17 / var(--k), 255) clamp(0, 17 / var(--k), 255));\n  w: rgb(clamp(0, var(--k) / 17, 255) clamp(0, var(--k) / 17, 255) clamp(0, var(--k) / 17, 255));\n}\n');
  });

  it('writes colour maths over an unknown side with compressed numbers and commas', async () => {
    await expect(render('@expose c;\n@c: #c00;\n.a { v: @c + #11111180; }', true)).resolves.toBe('.a{v:rgb(from var(--c,#c00) clamp(0,r + 17,255) clamp(0,g + 17,255) clamp(0,b + 17,255) / calc(alpha * .4980392157 + .5019607843))}');
  });

  it('fails colour maths on an exposed variable and what only the browser knows', async () => {
    await expect(render('@expose c;\n@c: #c00;\n.a { v: @c + var(--k); }')).rejects.toMatchObject({ code: 'eval/expose-not-a-value' });
  });

  it('computes colour maths on two exposed variables in the page', async () => {
    await expect(render('@expose c, d;\n@c: #c00;\n@d: #111;\n.a { v: @c + @d; }')).resolves.toContain('v: var(--c-math, #dd1111);');
  });

  it('reads a known number by its magnitude under strict units, as colour maths over a known colour does', async () => {
    const strict = async (source: string): Promise<string> =>
      String(await new Compiler({ language: { less: { unitMode: 'strict' } } }).renderString(source, { filePath: 'entry.less', extension: '.less' }));
    expect(await strict('.a { v: #111 * (2px * 3px); }')).toContain('v: #666666;');
    expect(await strict('@expose c;\n@c: #c00;\n.a { v: @c * (2px * 3px); }')).toContain('v: rgb(from var(--c, #c00) clamp(0, r * 6, 255) clamp(0, g * 6, 255) clamp(0, b * 6, 255));');
  });

  it.each([
    ['a keyword', '@expose c;\n@c: foo;\n.a { v: (@c * 2); }'],
    ['a string', '@expose c;\n@c: "s";\n.a { v: (@c * 2); }'],
    ['a list', '@expose c;\n@c: 1px 2px;\n.a { v: (@c * 2); }']
  ])('fails math on an exposed variable of a known wrong type: %s', async (_what, source) => {
    await expect(render(source)).rejects.toMatchObject({ code: 'eval/invalid-operand' });
  });

  it.each([
    ['a number', '@expose g;\n@g: 8;\n.a { v: @g + 1; }', 'v: calc(var(--g, 8) + 1);'],
    ['what only the browser knows', '@expose g;\n@g: var(--z);\n.a { v: (@g * 2); }', 'v: calc(var(--g, var(--z)) * 2);'],
    ['a mixin argument', '@expose g;\n@g: 8px;\n.m(@p) { v: (@p * 2); }\n.a { .m(@g); }', 'v: calc(var(--g, 8px) * 2);']
  ])('keeps math on an exposed variable holding %s as calc()', async (_what, source, expected) => {
    await expect(render(source)).resolves.toContain(expected);
  });

  describe('through a function that reads a file', () => {
    /** A 17×9 PNG header beside the entry: enough for `image-width()`. */
    async function renderBesideImage(source: string): Promise<string> {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-expose-image-'));
      const png = Buffer.alloc(24);
      Buffer.from('89504e470d0a1a0a', 'hex').copy(png, 0);
      png.write('IHDR', 12, 'ascii');
      png.writeUInt32BE(17, 16);
      png.writeUInt32BE(9, 20);
      fs.writeFileSync(path.join(dir, 'a.png'), png);
      try {
        return String(await new Compiler({}).renderString(source, { filePath: path.join(dir, 'entry.less'), extension: '.less', suppressWarnings: true }));
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }

    /* The runtime cannot read files. */
    it('rejects an exposed variable it reads', async () => {
      await expect(renderBesideImage('@use "#less";\n@expose img;\n@img: "a.png";\n.a { v: @less.unit(@less.image-width(@img)); }'))
        .rejects.toMatchObject({ code: 'eval/expose-not-a-value' });
    });

    it.each([
      ['a selector', '.m(@l) { .x-@{l} { v: 1; } }'],
      ['a guard', '.m(@l) when (@l > 1px) { v: yes; }']
    ])('rejects an exposed variable it computes with in a mixin argument read in %s', async (_where, mixin) => {
      await expect(renderBesideImage(`@use "#less";\n@expose w;\n@w: 8px;\n${mixin}\n.a { .m(@less.max(@w, @less.image-width("a.png"))); }`))
        .rejects.toMatchObject({ code: 'eval/expose-not-a-value' });
    });

    it('follows an exposed variable it computes with through a mixin argument', async () => {
      await expect(renderBesideImage('@use "#less";\n@expose w;\n@w: 8px;\n.m(@l) { v: @l; }\n.a { .m(@less.max(@w, @less.image-width("a.png"))); }'))
        .resolves.toContain('v: max(var(--w, 8px), 17px);');
    });

    it('follows an exposed variable beside it', async () => {
      await expect(renderBesideImage('@use "#less";\n@expose w;\n@w: 8px;\n.a { v: @less.max(@w, @less.image-width("a.png")); }'))
        .resolves.toContain('v: max(var(--w, 8px), 17px);');
    });
  });

  it('writes the compile-time value a computed function has without the exposed variable', async () => {
    await expect(render('@use "#less";\n.a { v: @less.luma(@less.multiply(#c00, #888)); }')).resolves.toContain('v: 3.2512099914%;');
  });

  it('names one generated property per computation', async () => {
    const { css } = await result('@use "#less";\n@expose brand;\n@brand: #c00;\n@l: @less.lightness(@brand);\n.a { v: @l; w: @less.lightness(@brand); x: @less.lightness(@less.multiply(@brand, #888)); }');
    const [v, w, x] = [...css.matchAll(/var\((--brand-lightness-\w{5}-\w{4}), /g)].map(match => match[1]);
    expect(v).toBeDefined();
    expect(w).toBe(v);
    expect(x).toBeDefined();
    expect(x).not.toBe(v);
  });

  it('names a generated property by the function as written', async () => {
    await expect(render('@use "#less";\n@expose w;\n@w: 8px;\n.a { v: @less.get-unit(@w); }')).resolves.toContain('v: var(--w-get-unit, px);');
  });

  it('names a computation once, however the call is spelled', async () => {
    const source = '@use "#less";\n@expose brand;\n@brand: #c00;\n.a { v: @less.lightness(@brand); w: @less.LIGHTNESS(@brand); x: @less.Lightness(@brand); }';
    const css = await render(source);
    expect(css).toContain('v: var(--brand-lightness, 40%);');
    expect(css).toContain('w: var(--brand-lightness, 40%);');
    expect(css).toContain('x: var(--brand-lightness, 40%);');
    // eslint-disable-next-line @typescript-eslint/naming-convention -- a custom property name
    await expect(runtime(source)).resolves.toMatchObject({ derived: { '--brand-lightness': { fn: { name: 'lightness' } } } });
  });

  it('names a generated property apart from every exposed variable', async () => {
    const { css } = await result('@use "#less";\n@expose brand;\n@brand: #c00;\n@expose brand-lightness;\n@brand-lightness: 99%;\n.a { v: @less.lightness(@brand); w: @brand-lightness; }');
    expect(css).toMatch(/v: var\(--brand-lightness-\w{5}-\w{4}, 40%\);/);
    expect(css).toContain('w: calc(var(--brand-lightness, 0.99) * 100%);');
  });

  it('returns what the runtime is generated from', async () => {
    await expect(runtime('@use "#less";\n@expose brand;\n@brand: #c00;\n@expose gap;\n@gap: 8px;\n.a { color: @brand; v: @less.lightness(@less.multiply(@brand, #888)); }')).resolves.toEqual({
      exports: ['brand', 'gap'],
      keys: { brand: 'brand', gap: 'gap' },
      defaults: { brand: '#c00' },
      units: {},
      zeros: { gap: 'px' },
      ratios: [],
      sheet: expect.stringMatching(/^\w{5}$/),
      derived: {
        // eslint-disable-next-line @typescript-eslint/naming-convention -- a custom property name
        '--brand-lightness': {
          fn: { module: '@jesscss/fns/less/runtime', name: 'lightness' },
          args: [{ fn: { module: '@jesscss/fns/less/runtime', name: 'multiply' }, args: [{ export: 'brand' }, '#888'] }]
        }
      },
      own: {},
      colors: ['brand'],
      names: false,
      ownNames: false,
      direct: true
    });
  });

  it.each([
    ['#c00', '#888', false],
    ['red', '#888', true],
    ['#c00', 'gray', false]
  ])('reads colour names at runtime for @brand: %s and a %s argument only when the stylesheet writes one: %s', async (own, other, names) => {
    await expect(runtime(`@use "#less";\n@expose brand;\n@brand: ${own};\n.a { v: @less.lightness(@less.multiply(@brand, ${other})); }`)).resolves.toMatchObject({ names });
  });

  it('reads a colour name a recipe writes for a colour parameter at compile time', async () => {
    await expect(runtime('@use "#less";\n@expose brand;\n@brand: #c00;\n.a { v: @less.lightness(@less.multiply(@brand, gray)); }')).resolves.toMatchObject({
      // eslint-disable-next-line @typescript-eslint/naming-convention -- a custom property name
      derived: { '--brand-lightness': { args: [{ args: [{ export: 'brand' }, { color: 'gray', rgb: [128, 128, 128], alpha: 1 }] }] } },
      names: false
    });
  });

  /* Owner, 2026-11-13: "I agree with the reco" (gate a colour export passed through extract() too). */
  it('counts an export as a colour export when it reaches a colour parameter, through another function too, and its value holds a colour', async () => {
    await expect(runtime('@use "#less";\n@expose l;\n@l: #f00 #00f;\n.a { v: @less.luma(@less.extract(@l, 1)); }')).resolves.toMatchObject({ colors: ['l'], names: false, direct: false });
    await expect(runtime('@use "#less";\n@expose l;\n@l: red #00f;\n.a { v: @less.luma(@less.extract(@l, 1)); }')).resolves.toMatchObject({ colors: ['l'], names: true });
    await expect(runtime('@use "#less";\n@expose b;\n@b: rgb(0 0 255);\n.a { v: @less.luma(@b); }')).resolves.toMatchObject({ colors: ['b'], names: false, ownNames: false, direct: true });
    await expect(runtime('@use "#less";\n@expose b;\n@b: blue;\n.a { v: @less.luma(@b); }')).resolves.toMatchObject({ colors: ['b'], names: true, ownNames: true });
    await expect(runtime('@use "#less";\n@expose l;\n@l: 1px 2px;\n.a { v: @less.unit(@less.extract(@l, 1)); }')).resolves.toMatchObject({ colors: [], names: false });
    await expect(runtime('@use "#less";\n@expose b;\n@b: #00f;\n.a { v: @less.length(@b); }')).resolves.toMatchObject({ colors: [], names: false });
    await expect(runtime('@use "#less";\n@expose b, c;\n@b: #00f;\n@c: red;\n.a { v: @less.luma(@b); w: @less.length(@c); }')).resolves.toMatchObject({ colors: ['b'], names: false, ownNames: false });
  });

  it('returns no runtime for a document that exposes nothing', async () => {
    await expect(runtime('.a { color: red; }')).resolves.toBeUndefined();
  });

  it('exposes every variable a list names', async () => {
    await expect(render('@brand: #c00;\n@gap: 8px;\n@expose brand, gap;\n.a { color: @brand; margin: @gap; }'))
      .resolves.toBe('.a {\n  color: var(--brand, #c00);\n  margin: var(--gap, 8px);\n}\n');
  });

  it('rejects exposing a variable the top level does not declare, at its name', async () => {
    await expect(result('@gap: 1px;\n@expose gap, brand;\n.a { @brand: #c00; color: @brand; }')).resolves.toMatchObject({
      css: '',
      errors: [{ code: 'eval/expose-not-declared', message: expect.stringContaining('@brand'), line: 2, column: 14 }]
    });
  });

  describe.each(['@expose', '@-expose'])('%s', (keyword) => {
    it('reports the declaration form with the name-list spelling', async () => {
      await expect(result(`${keyword} @brand: red;\n.a { b: c; }`)).resolves.toMatchObject({
        css: '',
        errors: [{ code: 'parse/expose-declaration', fix: 'Declare the variable, then expose it by name: @brand: …; @expose brand;' }]
      });
    });

    it.each(['brand gap;', 'brand,;', 'brand: red;', 'brand !important;', ';', '{ a: b }'])('reports a malformed list and writes no CSS: %s', async (rest) => {
      await expect(result(`${keyword} ${rest}`.replace(' ;', ';') + '\n.a { b: c; }')).resolves.toMatchObject({
        css: '',
        errors: [{ code: 'parse/malformed-expose', line: 1, column: 1 }]
      });
    });
  });

  it('exposes a variable a mixin called at the top level declares, not another call\'s', async () => {
    await expect(render('.m(@c) { @brand: @c; }\n.m(#c00);\n@expose brand;\n.a { .m(#00f); color: @brand; }\n.b { color: @brand; }'))
      .resolves.toBe('.a {\n  color: #00f;\n}\n.b {\n  color: var(--brand, #c00);\n}\n');
  });

  /* Ledger A20 (owner 2026-11-02): an @expose outside a selector or other sub-frame exposes, in an imported or composed file too. */
  describe('across files', () => {
    /** Compiles `source` beside a `tokens.less` holding `tokens`, or beside each `[file, text]` of `tokens`. */
    async function resultBeside(tokens: string | ReadonlyArray<readonly [string, string]>, source: string) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-expose-import-'));
      for (const [file, text] of typeof tokens === 'string' ? [['tokens.less', tokens] as const] : tokens) {
        fs.writeFileSync(path.join(dir, file), text);
      }
      try {
        return await new Compiler({}).renderToResult({ filePath: path.join(dir, 'entry.less'), source, language: 'less' });
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }

    const TOKENS = '@expose brand;\n@brand: #c00;\n.x { color: @brand; }\n';

    it('exposes what an imported file exposes, in its rules and the importer\'s', async () => {
      await expect(resultBeside(TOKENS, '@import "tokens.less";\n.a { color: @brand; }')).resolves.toMatchObject({
        css: '.x {\n  color: var(--brand, #c00);\n}\n.a {\n  color: var(--brand, #c00);\n}\n',
        runtime: { exports: ['brand'] }
      });
    });

    it('exposes the importer\'s override of an imported exposed variable', async () => {
      await expect(resultBeside(TOKENS, '@import "tokens.less";\n@brand: #00f;\n.a { color: @brand; }'))
        .resolves.toMatchObject({ css: '.x {\n  color: var(--brand, #00f);\n}\n.a {\n  color: var(--brand, #00f);\n}\n' });
    });

    it('exposes a variable an imported file declares', async () => {
      await expect(resultBeside('@brand: #c00;\n.x { color: @brand; }\n', '@import "tokens.less";\n@expose brand;\n.a { color: @brand; }'))
        .resolves.toMatchObject({ css: '.x {\n  color: var(--brand, #c00);\n}\n.a {\n  color: var(--brand, #c00);\n}\n' });
    });

    it('lets the importer expose what the imported file exposes', async () => {
      await expect(resultBeside(TOKENS, '@import "tokens.less";\n@expose brand;\n.a { color: @brand; }'))
        .resolves.toMatchObject({ errors: [], runtime: { exports: ['brand'] } });
    });

    it('follows a read written before the import', async () => {
      await expect(resultBeside(TOKENS, '.a { color: @brand; }\n@import "tokens.less";'))
        .resolves.toMatchObject({ css: '.a {\n  color: var(--brand, #c00);\n}\n.x {\n  color: var(--brand, #c00);\n}\n' });
    });

    /* Ledger A20 (owner 2026-11-02): a `(reference)` import's own @expose does nothing, without a message. */
    it('ignores what a (reference) import exposes', async () => {
      const result = await resultBeside(TOKENS, '@import (reference) "tokens.less";\n.a { color: @brand; }');
      expect(result).toMatchObject({ css: '.a {\n  color: #c00;\n}\n', errors: [] });
      expect(result.runtime).toBeUndefined();
    });

    it('exposes a (reference) import\'s variable the importer exposes', async () => {
      await expect(resultBeside(TOKENS, '@import (reference) "tokens.less";\n@expose brand;\n.a { color: @brand; }'))
        .resolves.toMatchObject({ css: '.a {\n  color: var(--brand, #c00);\n}\n', runtime: { exports: ['brand'] } });
    });

    it('rejects an @expose in a file imported into a ruleset', async () => {
      await expect(resultBeside(TOKENS, '.a { @import "tokens.less"; }'))
        .resolves.toMatchObject({ css: '', errors: [{ code: 'eval/expose-not-top-level' }] });
    });

    it('exposes what a composed module exposes, read as its member', async () => {
      await expect(resultBeside(TOKENS, '@compose "tokens.less" as tokens;\n.a { color: @tokens.brand; }'))
        .resolves.toMatchObject({ css: expect.stringContaining('.a {\n  color: var(--brand, #c00);\n}'), runtime: { exports: ['brand'] } });
    });

    it('rejects two @expose lists of one name that name different variables, naming both', async () => {
      await expect(resultBeside(TOKENS, '@compose "tokens.less" as tokens;\n@brand: #00f;\n@expose brand;\n.a { color: @brand; }'))
        .resolves.toMatchObject({
          css: '',
          errors: [{ code: 'eval/expose-conflict', message: expect.stringContaining('entry.less:3:9'), file: { name: 'tokens.less' }, line: 1, column: 9 }]
        });
    });

    /* Owner 2026-11-02: only dash-case is converted; letter case is the author's. */
    it('keeps letter case in the JavaScript key, so Brand and brand are two keys', async () => {
      await expect(result('@Brand: #c00;\n@brand: #00f;\n@expose Brand, brand;\n.a { color: @Brand; b: @brand; }'))
        .resolves.toMatchObject({ errors: [], runtime: { exports: ['Brand', 'brand'] } });
    });

    it('drops a trailing dash from the JavaScript key, so brand- and brand clash', async () => {
      await expect(result('@brand-: #c00;\n@brand: #00f;\n@expose brand-, brand;')).resolves.toMatchObject({
        errors: [{ code: 'eval/expose-key-conflict', message: expect.stringContaining('@expose brand- at entry.less:3:9') }]
      });
    });

    /* Owner 2026-11-02: two imported files that each declare and expose a name clash, as two composed ones do. */
    it('rejects two imported files that each declare and expose one name, naming both', async () => {
      await expect(resultBeside([['a.less', '@brand: red;\n@expose brand;\n'], ['b.less', '@brand: blue;\n@expose brand;\n']], '@import "a.less";\n@import "b.less";\n.x { color: @brand; }'))
        .resolves.toMatchObject({
          css: '',
          errors: [{ code: 'eval/expose-conflict', message: expect.stringContaining('a.less:2:9'), file: { name: 'b.less' }, line: 2, column: 9 }]
        });
    });

    it('rejects an importer that declares and exposes a name an imported file declares and exposes', async () => {
      await expect(resultBeside(TOKENS, '@import "tokens.less";\n@brand: #00f;\n@expose brand;'))
        .resolves.toMatchObject({ css: '', errors: [{ code: 'eval/expose-conflict' }] });
    });

    it('rejects two exposed names with one JavaScript key, naming both', async () => {
      await expect(resultBeside('@expose brand-color;\n@brand-color: #c00;\n', '@import "tokens.less";\n@brandColor: #00f;\n@expose brandColor;'))
        .resolves.toMatchObject({
          css: '',
          errors: [{ code: 'eval/expose-key-conflict', message: expect.stringContaining('entry.less:3:9'), file: { name: 'tokens.less' }, line: 1, column: 9 }]
        });
    });
  });

  it.each([
    '.a { @expose n;\n@n: x; }',
    '@media screen { @expose n;\n@n: x; }',
    '.m() { @expose n;\n@n: x; }\n.a { .m(); }',
    '@l: a, b;\neach(@l, { @expose n; });'
  ])('rejects an @expose below the top level: %s', async (source) => {
    await expect(render(source)).rejects.toMatchObject({ code: 'eval/expose-not-top-level' });
  });
});
