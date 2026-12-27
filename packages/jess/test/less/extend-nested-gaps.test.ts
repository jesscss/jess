/**
 * An extender reaches a target the same in nested and flat output (EXTEND-SEMANTICS §7a):
 * through another extender, in and after an interpolated class name, and in an at-rule a
 * mixin writes.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

let directory: string;
beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'extend-gaps-'));
  await writeFile(path.join(directory, 'hidden.less'), '.mx() { @media print { p: 2; } } .h { .mx(); }');
  await writeFile(path.join(directory, 'vars.less'), '@n: q;');
});
afterAll(() => rm(directory, { recursive: true }));

async function render(source: string, collapseNesting: boolean): Promise<string> {
  const css = await new Compiler({ output: { collapseNesting } })
    .renderString(source, { filePath: path.join(directory, 'entry.less'), extension: '.less' });
  return css.replace(/\s+/g, ' ').trim();
}

/** [what it shows, source, nested output, flat output], with white space collapsed. */
const rows: [string, string, string, string][] = [
  [
    'an extender of an extender of a nested rule',
    '.navbar { .btn { x: 1 } } .primary { &:extend(.btn all); } .cta { &:extend(.primary all); }',
    '.navbar { .btn, .primary, .cta { x: 1; } }',
    '.navbar :is(.btn, .primary, .cta) { x: 1; }'
  ],
  [
    'the same, the extends written first',
    '.cta { &:extend(.primary all); } .primary { &:extend(.btn all); } .navbar { .btn { x: 1 } }',
    '.navbar { .btn, .primary, .cta { x: 1; } }',
    '.navbar :is(.btn, .primary, .cta) { x: 1; }'
  ],
  [
    'four steps, with a child rule',
    '.n { .a { x: 1; .k { y: 2 } } } .b:extend(.a all) {} .c:extend(.b all) {} .d:extend(.c all) {}',
    '.n { .a, .b, .c, .d { x: 1; .k { y: 2; } } }',
    '.n :is(.a, .b, .c, .d) { x: 1; } .n :is(.a, .b, .c, .d) .k { y: 2; }'
  ],
  [
    'extends that name each other',
    '.n { .a { x: 1 } } .b:extend(.a all) {} .c:extend(.b all) {} .b:extend(.c all) {}',
    '.n { .a, .b, .c { x: 1; } }',
    '.n :is(.a, .b, .c) { x: 1; }'
  ],
  [
    'a class after an interpolated one',
    '@n: primary; .btn-@{n}.active { x: 1 } .my:extend(.btn-primary all) {}',
    ':is(.btn-primary, .my).active { x: 1; }',
    ':is(.btn-primary, .my).active { x: 1; }'
  ],
  [
    'the class itself, and an id',
    '@n: primary; .btn-@{n}.active { x: 1 } .btn-@{n}#i { y: 2 } .p:extend(.active all) {} .q:extend(#i all) {}',
    '.btn-primary:is(.active, .p) { x: 1; } .btn-primary#i, .btn-primary.q { y: 2; }',
    '.btn-primary:is(.active, .p) { x: 1; } .btn-primary#i, .btn-primary.q { y: 2; }'
  ],
  [
    'an interpolated class in a loop',
    'each(2 1, { .btn-@{value}.active { x: @value } }); .my:extend(.btn-1 all) {}',
    '.btn-2.active { x: 2; } :is(.btn-1, .my).active { x: 1; }',
    '.btn-2.active { x: 2; } :is(.btn-1, .my).active { x: 1; }'
  ],
  [
    'an at-rule a mixin writes',
    '.mx() { @media print { m: 1; } } .btn { .mx(); } .link:extend(.btn) {}',
    '.btn, .link { @media print { m: 1; } }',
    '@media print { .btn, .link { m: 1; } }'
  ],
  [
    'an at-rule a mixin in a mixin writes',
    '.in() { @supports (a: b) { m: 1; } } .mx() { .in(); } .btn { .mx(); } .link:extend(.btn all) {}',
    '.btn, .link { @supports (a: b) { m: 1; } }',
    '@supports (a: b) { .btn, .link { m: 1; } }'
  ],
  [
    'an at-rule a mixin writes in a `(reference)` sheet',
    '@import (reference) "hidden"; .y:extend(.h) {}',
    '@media print { .y { p: 2; } }',
    '@media print { .y { p: 2; } }'
  ],
  [
    'a variable its `@media` declares',
    '@media print { @infix: ~"-md"; .col@{infix}.active { x: 1 } } .on { &:extend(.active all); }',
    '@media print { .col-md:is(.active, .on) { x: 1; } }',
    '@media print { .col-md:is(.active, .on) { x: 1; } }'
  ],
  [
    'a variable its `@media` declares again',
    '@n: o; @media print { @n: a; .@{n} { x: 1 } } .y:extend(.a) {} .z:extend(.o) {}',
    '@media print { .a, .y { x: 1; } }',
    '@media print { .a, .y { x: 1; } }'
  ],
  [
    'an exact extend of part of that name',
    '@media print { @tag: li; @{tag}.active { x: 1 } } .on:extend(.active) {}',
    '@media print { li.active { x: 1; } }',
    '@media print { li.active { x: 1; } }'
  ],
  [
    'an at-rule in a rule a mixin places',
    '.mx() { @media print { m: 1; } } .out() { .btn { .mx(); } } .out(); .link:extend(.btn) {}',
    '.btn, .link { @media print { m: 1; } }',
    '@media print { .btn, .link { m: 1; } }'
  ],
  [
    'an at-rule in a rule a loop places',
    '.mx() { @media print { m: 1; } } each(a b, { .btn-@{value} { .mx(); } }); .link:extend(.btn-a) {}',
    '.btn-a, .link { @media print { m: 1; } } .btn-b { @media print { m: 1; } }',
    '@media print { .btn-a, .link { m: 1; } } @media print { .btn-b { m: 1; } }'
  ],
  [
    'an at-rule a mixin writes, by a written extender and one a mixin places',
    '.mx() { @media print { m: 1; } } .btn { .mx(); } .link:extend(.btn) {} .m() { &:extend(.btn); } .link2 { .m(); }',
    '.btn, .link, .link2 { @media print { m: 1; } }',
    '@media print { .btn, .link, .link2 { m: 1; } }'
  ],
  [
    'a rule in one whose name an import gives',
    '@media print { @import "vars"; .btn-@{n} { x: 1; .k { y: 1 } } } .z:extend(.k all) {}',
    '@media print { .btn-q { x: 1; .k, .z { y: 1; } } }',
    '@media print { .btn-q { x: 1; } .btn-q :is(.k, .z) { y: 1; } }'
  ],
  [
    'a rule in one whose name a mixin call gives',
    '.v() { @n: q; } .v(); @media print { .btn-@{n} { .k { y: 1 } } } .z:extend(.k all) {}',
    '@media print { .btn-q { .k, .z { y: 1; } } }',
    '@media print { .btn-q :is(.k, .z) { y: 1; } }'
  ],
  [
    'the parent of a rule whose name an import gives',
    '.p { @import "vars"; .btn-@{n} { x: 1 } } .z:extend(.p all) {}',
    ':is(.p, .z) .btn-q { x: 1; }',
    ':is(.p, .z) .btn-q { x: 1; }'
  ],
  [
    'an extend in a rule whose name an import gives',
    '.p { @import "vars"; .btn-@{n} { x: 1; &:extend(.t); } } .t { y: 1 }',
    '.p { .btn-q { x: 1; } } .t, .p .btn-q { y: 1; }',
    '.p .btn-q { x: 1; } .t, .p .btn-q { y: 1; }'
  ],
  [
    'a class glued to a name an import in the rule overrides',
    '@n: o; .p { @import "vars"; .btn-@{n}.active { x: 1 } } .z:extend(.active all) {}',
    '.p { .btn-q:is(.active, .z) { x: 1; } }',
    '.p .btn-q:is(.active, .z) { x: 1; }'
  ],
  [
    'a name an import in the rule overrides, beside an extend of another rule',
    '@n: o; .p { @import "vars"; .btn-@{n} { width: @n } } .z:extend(.nothing) {}',
    '.p { .btn-q { width: q; } }',
    '.p .btn-q { width: q; }'
  ],
  [
    'an extend target an import in the rule overrides',
    '@n: o; .p { @import "vars"; .q { &:extend(.btn-@{n} all); } } .btn-q { x: 1 } .btn-o { x: 2 }',
    '.btn-q, .p .q { x: 1; } .btn-o { x: 2; }',
    '.btn-q, .p .q { x: 1; } .btn-o { x: 2; }'
  ],
  [
    'an at-rule with an extend of its own, and a mixin that extends the same rule',
    '.d { @media print { x: 1; .c:extend(.d) {} } } .m() { &:extend(.d); } .e { .m(); }',
    '@media print { .d, .d .c, .e { x: 1; } }',
    '@media print { .d, .d .c, .e { x: 1; } }'
  ]
];

describe('an extender in nested and flat output', () => {
  it.each(rows)('%s', async (_, source, nested, flat) => {
    expect(await render(source, false)).toBe(nested);
    expect(await render(source, true)).toBe(flat);
  });
});
