/**
 * CSS reads `@import` only before every rule (css-cascade-5 §2), so one that a call or a root
 * `& { … }` writes at the document root goes to the top, after the imports written before it.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

let dir = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'jess-placed-import-'));

  // Semantic UI's way of loading its font.
  writeFileSync(join(dir, 'site.less'), '.fonts() when (@google) { @import (css) url("f.css"); } @google: true; .fonts(); .body { b: c; }');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe.each([false, 'native', 'compact', 'concat'] as const)('collapseNesting: %s', (collapseNesting) => {
  it.each([
    ['a mixin of an imported sheet', '.x { y: z; } & { @import "site"; }', '@import url("f.css"); .x { y: z; } .body { b: c; }'],
    ['a root `&` rule', '.x { y: z; } & { & { @import url("f.css"); } }', '@import url("f.css"); .x { y: z; }'],
    ['a detached ruleset', '.x { y: z; } @d: { @import url("f.css"); .q { r: s; } }; @d();', '@import url("f.css"); .x { y: z; } .q { r: s; }'],
    ['each()', '.x { y: z; } each(1 2, { @import url("f@{value}.css"); });', '@import url("f1.css"); @import url("f2.css"); .x { y: z; }'],
    ['document order', '@import url("a.css"); .x { y: z; } .m(); @import url("b.css"); .m() { @import url("m.css"); }', '@import url("a.css"); @import url("m.css"); @import url("b.css"); .x { y: z; }'],
    ['media', '.x { y: z; } .m(); .m() { @import url("m.css") print; }', '@import url("m.css") print; .x { y: z; }'],
    ['a layer order before it', '@layer base, util; .m(); .m() { @import url("m.css") layer(util); } .x { y: z; }', '@layer base, util; @import url("m.css") layer(util); .x { y: z; }'],
    ['a hidden sheet', '.x { y: z; } @import (reference) "site";', '.x { y: z; }']
  ])('%s', async (_name, source, css) => {
    const result = await new Compiler({ output: { collapseNesting } })
      .renderToResult({ source, filePath: join(dir, 'entry.less'), extension: '.less' });
    expect(result.css.replace(/\s+/g, ' ').trim()).toBe(css);
    expect(result.warnings).toEqual([]);
  });

  it('stays in a rule, with a warning', async () => {
    const result = await new Compiler({ output: { collapseNesting } })
      .renderToResult({ source: '.x { .m(); } .m() { @import url("m.css"); }', filePath: join(dir, 'entry.less'), extension: '.less' });
    expect(result.css.replace(/\s+/g, ' ').trim()).toBe('.x { @import url("m.css"); }');
    expect(result.warnings).toHaveLength(1);
  });
});
