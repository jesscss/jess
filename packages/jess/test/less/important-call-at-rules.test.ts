import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/**
 * `.m() !important` marks every property the call writes, one in an at-rule
 * included, in both outputs (ledger V19). What takes no `!important` (a
 * descriptor, a keyframe, an at-rule nothing here knows) is written as it is.
 */
const compiler = (collapseNesting: boolean) => new Compiler({ output: { collapseNesting } });

/** The output on one line. */
const call = async (body: string, collapseNesting: boolean, rest = '') =>
  (await compiler(collapseNesting).renderString(`.m() { ${body} }\n.x { .m() !important; }\n${rest}`, { extension: '.less' })).replace(/\s+/g, ' ').trim();

describe('a mixin call marked !important', () => {
  it.each([
    ['a: b; @media print { c: d; }', '.x { a: b !important; @media print { c: d !important; } }', '.x { a: b !important; } @media print { .x { c: d !important; } }'],
    [
      '@media print { @supports (x: y) { e: f; .k { g: h; } } }',
      '.x { @media print { @supports (x: y) { e: f !important; .k { g: h !important; } } } }',
      '@media print { @supports (x: y) { .x { e: f !important; } .x .k { g: h !important; } } }'
    ],
    ['@media print { if((true), { c: d; }); }', '.x { @media print { c: d !important; } }', '@media print { .x { c: d !important; } }'],
    ['@media print { .n(); }', '.x { @media print { q: r !important; } }', '@media print { .x { q: r !important; } }'],
    ['@starting-style { c: d; }', '.x { @starting-style { c: d !important; } }', '.x { @starting-style { c: d !important; } }'],
    ['@page { margin: 1cm; }', '.x { @page { margin: 1cm !important; } }', '@page { margin: 1cm !important; }']
  ])('marks the properties in %s', async (body, nested, flat) => {
    const mixin = '.n() { q: r; }\n';
    await expect(call(body, false, mixin)).resolves.toBe(nested);
    await expect(call(body, true, mixin)).resolves.toBe(flat);
  });

  it.each([
    '@font-face { font-family: q; }',
    '@keyframes k { from { a: b; } }',
    '@property --x { syntax: "*"; }',
    '@counter-style z { system: cyclic; }',
    '@position-try --a { left: 0; }'
  ])('leaves %s as it is, in a conditional group too', async (body) => {
    for (const collapseNesting of [false, true]) {
      await expect(call(body, collapseNesting)).resolves.not.toContain('!important');
      await expect(call(`@media print { ${body} }`, collapseNesting)).resolves.not.toContain('!important');
    }
  });

  it('marks nothing when the call is not', async () => {
    const source = '.m() { @media print { c: d; } }\n.x { .m(); }\n';
    await expect(compiler(false).renderString(source, { extension: '.less' })).resolves.not.toContain('!important');
    await expect(compiler(true).renderString(source, { extension: '.less' })).resolves.not.toContain('!important');
  });
});
