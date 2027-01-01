import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/*
 * Output a browser read differently from the source, each found by loading a published
 * Less library's compiled CSS in Chromium: Semantic UI, View Design, UIkit, Font Awesome 4.
 */
const directory = mkdtempSync(join(tmpdir(), 'jess-library-rendering-'));
writeFileSync(join(directory, 'guarded.less'), '.lib { p: 1; }\n.g when (@on) { c: 1; &:extend(.t); }\n.@{name} when (@on) { &:extend(.t); d: 1; }\n@name: n;\n');
writeFileSync(join(directory, 'rules.less'), '/*! banner */\n.ui.a { b: 1; }\n/* between */\n@media print { .b { c: d; } }\n/* last */\n');
writeFileSync(join(directory, 'scoped.less'), '& { /* hidden with it */ @import "rules"; }\n');
writeFileSync(join(directory, 'calls.less'), '@import "caller"; @import "late";\n');
writeFileSync(join(directory, 'nested.less'), '& { /* hidden with it */ z-index: 1; .ui.b { b: 1; } @media print { .ui.b { b: 2; } } }\n');
writeFileSync(join(directory, 'font.less'), '@import url(f.css); .c { d: e; }\n');
writeFileSync(join(directory, 'caller.less'), '@media print { .n { .late(); } }\n');
writeFileSync(join(directory, 'late.less'), '.late() { a: b; }\n');
writeFileSync(join(directory, 'declares.less'), 'p: 1; background+: z; .a { b: c; }\n');
writeFileSync(join(directory, 'directives.less'), '.k { @font-face { a: b; } @layer x; c: d; }\n');
writeFileSync(join(directory, 'named.less'), '.k { &__x { a: b; } c: d; }\n');

const render = async (source: string, collapseNesting: boolean, math: 'always' | 'parens-division' = 'parens-division'): Promise<string> => {
  const result = await new Compiler({ language: { less: { math } }, output: { collapseNesting } })
    .renderToResult({ source, filePath: join(directory, 'entry.less'), language: 'less' }, { suppressWarnings: true });
  expect(result.errors).toEqual([]);
  return result.css.replace(/\s+/g, ' ').trim();
};

const both = (css: string): readonly [nested: string, flat: string] => [css, css];

const same = async (source: string, [nested, flat]: readonly [nested: string, flat: string], math?: 'always'): Promise<void> => {
  await expect(render(source, false, math)).resolves.toBe(nested);
  await expect(render(source, true, math)).resolves.toBe(flat);
};

describe('a root `& { … }` scopes names and adds no selector to its rules', () => {
  it.each([
    ['holding a statement', '& { @layer x; @layer { .a { b: c; } } @foo bar; .q { r: s; } }', both('@layer x; @layer { .a { b: c; } } @foo bar; .q { r: s; }')],
    ['holding only rules', '& { @w: 1px; .a { w: @w; } @media print { .b { c: d; } } @font-face { f: q; } }', both('.a { w: 1px; } @media print { .b { c: d; } } @font-face { f: q; }')],
    ['with a guard', '& when (true) { .a { b: c; } } & when (false) { .n { b: c; } }', both('.a { b: c; }')],
    ['in another', '& { & { .a { b: c; } } }', both('.a { b: c; }')],
    ['in a root at-rule', '@media print { & { .a { b: c; } } & { d: e; .f { g: h; } } }', both('@media print { .a { b: c; } & { d: e; } .f { g: h; } }')],
    [
      'with declarations of its own, in their order',
      '& { p: 1; .a { b: c; } q: 2; @media print { .b { c: d; } } }',
      both('& { p: 1; } .a { b: c; } & { q: 2; } @media print { .b { c: d; } }')
    ],
    ['whose mixin writes rules and declarations', '& { .m(); } .m() { .z { a: b; } c: d; }', both('.z { a: b; } & { c: d; }')],
    [
      'whose rule extends, and is extended',
      '.t { a: b; } & { .q { &:extend(.t); r: s; } } .z:extend(.q) { y: z; }',
      both('.t, .q, .z { a: b; } .q, .z { r: s; } .z { y: z; }')
    ]
  ] as const)('%s', async (_, source, css) => {
    await same(source, css);
  });

  it.each([
    ['a query', '& { @media all { p: 1; .q { r: s; } } }', both('@media all { & { p: 1; } .q { r: s; } }')],
    ['two', '& { @supports (a: b) { @media print { p: 1; } } }', both('@supports (a: b) { @media print { & { p: 1; } } }')],
    ['one a mixin writes', '& { .m(); } .m() { @layer l { p: 1; } }', both('@layer l { & { p: 1; } }')]
  ] as const)('writes its own declarations in an at-rule in `&`: %s', async (_, source, css) => {
    await same(source, css);
  });

  it('writes a comment as written, in no `&` of its own', async () => {
    await same('& { /* c */ .a { b: c; } }', both('/* c */ .a { b: c; }'));
  });

  it.each([
    ['of rules', '& { @import "rules"; }', both('/*! banner */ .ui.a { b: 1; } /* between */ @media print { .b { c: d; } } /* last */')],
    ['twice, whose comments are written once', '& { @import (multiple) "rules"; @import (multiple) "rules"; }', both('/*! banner */ .ui.a { b: 1; } /* between */ @media print { .b { c: d; } } /* last */ .ui.a { b: 1; } @media print { .b { c: d; } }')],
    ['of declarations and rules', '& { background+: a; @import "declares"; }', both('& { p: 1; background: a, z; } .a { b: c; }')],
    ['of rules an extend names', '@import "scoped"; .z:extend(.ui.a) {}', both('/* hidden with it */ /*! banner */ .ui.a, .z { b: 1; } /* between */ @media print { .b { c: d; } } /* last */')],
    ['of (reference) rules an extend names', '@import (reference) "scoped"; .z:extend(.ui.a) {}', both('.z { b: 1; }')],
    ['by (reference), of a rule calling a mixin declared after it', '& { @import (reference) "calls"; .q { .late(); } } .z:extend(.q) {}', both('.q, .z { a: b; }')],
    ['by (reference), whose rules sit in a root `&` too', '& { @import (reference) "nested"; } .z:extend(.ui.b) {}', both('.z { b: 1; } @media print { .z { b: 2; } }')],
    ['by (reference), of a sheet whose `&` imports another', '& { @import (reference) "scoped"; .z { &:extend(.ui.a); } }', both('.z { b: 1; }')],
    ['by (reference), in an at-rule', '@media print { & when (true) { @import (reference) "scoped"; } } .z:extend(.ui.a) {}', both('@media print { .z { b: 1; } }')],
    ['by (reference), whose CSS import loads nothing', '& { @import (reference) "font"; } .z:extend(.c) {}', both('.z { d: e; }')],
    ['by (reference), of rules an extend names', '& { @import (reference) "rules"; } .z:extend(.b all) {}', both('@media print { .z { c: d; } }')]
  ] as const)('holds an import %s', async (_, source, css) => {
    await same(source, css);
  });

  it('is not unwrapped in a rule, where `&` is that rule', async () => {
    await same('.o { & { .a { b: c; } } }', ['.o { & { .a { b: c; } } }', '.o .a { b: c; }']);
  });
});

describe('an at-rule CSS does not allow in a style rule is written outside it', () => {
  it.each([
    '@keyframes k { from { a: b; } }', '@-webkit-keyframes k { from { a: b; } }', '@-ms-keyframes k { from { a: b; } }',
    '@font-face { a: b; }', '@page { a: b; }', '@counter-style c { a: b; }', '@property --p { a: b; }',
    '@font-palette-values --p { a: b; }', '@position-try --p { a: b; }', '@view-transition { a: b; }', '@layer x;'
  ])('%s', async (rule) => {
    await same(`.a { p: 1; .b { ${rule} q: 2; } }`, [`.a { p: 1; } ${rule} .a { .b { q: 2; } }`, `.a { p: 1; } ${rule} .a .b { q: 2; }`]);
  });

  it('stays in a conditional group rule around the rule', async () => {
    await same('@media print { .a { @page { m: 0; } c: d; } }', both('@media print { @page { m: 0; } .a { c: d; } }'));
  });

  it.each(['@media print', '@supports (a: b)', '@container (width > 1px)', '@layer l', '@starting-style'])('leaves %s nested', async (name) => {
    await expect(render(`.a { ${name} { p: 1; } }`, false)).resolves.toBe(`.a { ${name} { p: 1; } }`);
  });
});

describe('a rule holding a (reference) import, in a stylesheet with an extend', () => {
  it.each([
    ['of an at-rule CSS does not allow in it', '.t { x: y; } .o { p: 1; @import (reference) "directives"; q: 2; } .z:extend(.t) {}', ['.t, .z { x: y; } .o { p: 1; q: 2; }', '.t, .z { x: y; } .o { p: 1; } .o { q: 2; }']],
    ['of a rule that builds a name', '.t { x: y; } .o { p: 1; @import (reference) "named"; q: 2; } .z:extend(.t) {}', both('.t, .z { x: y; } .o { p: 1; } .o { q: 2; }')],
    ['in a root `&`', '& { p: 1; @import (reference) "rules"; .q { r: s; } } .z:extend(.nope) {}', both('& { p: 1; } .q { r: s; }')],
    ['in a root `&`, a rule of it extended', '& { p: 1; @import (reference) "rules"; .q { r: s; } } .z:extend(.ui.a) {}', both('& { p: 1; } .z { b: 1; } .q { r: s; }')]
  ] as const)('keeps its own declarations: %s', async (_, source, css) => {
    await same(source, css);
  });
});

describe('a query feature compared with a value in parens', () => {
  it.each([
    ['@media (max-width: (@w))', '@media (max-width: 767px)'],
    ['@media (min-width: ((@w + 1)))', '@media (min-width: 768px)'],
    ['@media (width <= (@w))', '@media (width <= 767px)'],
    ['@container (width > (@w))', '@container (width > 767px)'],
    ['@media ((min-width: 1px) and (color))', '@media ((min-width: 1px) and (color))'],
    ['@media (width: (1px 2px))', '@media (width: (1px 2px))']
  ])('%s', async (query, written) => {
    await same(`@w: 767px; ${query} { .a { b: c; } }`, both(`${written} { .a { b: c; } }`));
  });
});

describe('an extend under a guard', () => {
  it.each([
    ['its own, false', '.t { a: b; } .x when (false) { &:extend(.t); c: d; } .z:extend(.t) when (false) { c: d; }', both('.t { a: b; }')],
    ['its own, true', '.t { a: b; } .y when (true) { &:extend(.t); c: d; }', both('.t, .y { a: b; } .y { c: d; }')],
    ['a root scope, by a variable set later', '.t { a: b; } & when (@v = 1) { .q { &:extend(.t); r: s; } } & when (@v = 2) { .n { &:extend(.t); } } @v: 1;', both('.t, .q { a: b; } .q { r: s; }')],
    ['of a rule around it', '.t { a: b; } .p { .u when (false) { .w { &:extend(.t all); } } &:extend(.t); }', both('.t, .p { a: b; }')],
    ['interpolated', '.t { a: b; } @n: t; .x when (false) { &:extend(.@{n}); } .y when (true) { &:extend(.@{n}); }', both('.t, .y { a: b; }')],
    ['extended in turn', '.t { a: b; } .x when (false) { &:extend(.t); c: d; } .k:extend(.x) {} .y when (true) { &:extend(.t); c: d; } .j:extend(.y) {}', both('.t, .y, .j { a: b; } .y, .j { c: d; }')],
    ['in a loop, by its own turn', '.t { a: b; } each(1 2, { .c-@{value} when (@value = 2) { &:extend(.t); } });', both('.t, .c-2 { a: b; }')],
    ['in an import, false', '.t { a: b; } @on: false; @import "guarded";', both('.t { a: b; } .lib { p: 1; }')],
    ['in an import, true', '.t { a: b; } @on: true; @import "guarded";', both('.t, .g, .n { a: b; } .lib { p: 1; } .g { c: 1; } .n { d: 1; }')],
    ['in a (reference) import a rule here extends', '.t { a: b; } @on: true; @import (reference) "guarded"; .k:extend(.g) {}', both('.t { a: b; } .k { c: 1; }')]
  ])('%s', async (_, source, css) => {
    await same(source, css);
  });
});

describe('the slash before a line height, under math: always', () => {
  it.each([
    ['normal @s/1 X, y', 'normal 14px / 1 X, y'],
    ['14px/1', '14px / 1'],
    ['@s*2/1.5 a !important', '28px / 1.5 a !important'],
    ['(14px/2) X', '7px X'],
    ['(@s*2)/(3/2) X', '28px / 1.5 X']
  ])('font: %s', async (value, written) => {
    await same(`@s: 14px; .a { font: ${value}; font-size: 14px/2; }`, both(`.a { font: ${written}; font-size: 7px; }`), 'always');
  });
});
