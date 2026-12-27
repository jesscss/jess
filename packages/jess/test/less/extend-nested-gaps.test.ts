/**
 * An extender reaches a target the same in nested and flat output (EXTEND-SEMANTICS §7a):
 * through another extender, after an interpolated class name, and in an at-rule a mixin
 * writes.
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
  ]
];

describe('an extender in nested and flat output', () => {
  it.each(rows)('%s', async (_, source, nested, flat) => {
    expect(await render(source, false)).toBe(nested);
    expect(await render(source, true)).toBe(flat);
  });
});
