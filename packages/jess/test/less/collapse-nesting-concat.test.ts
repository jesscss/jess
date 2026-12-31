/**
 * `collapseNesting: 'concat'` (ledger O10): nested selectors are joined as text, one
 * selector per parent, with no `:is()`; `:extend()` matches and writes them the same way.
 * Every other mode warns where a class glued before `&` means something else than it does here.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CollapseNesting } from '@jesscss/core';
import { Compiler } from '../../src/index.js';

const render = (source: string, collapseNesting: CollapseNesting) =>
  new Compiler({ output: { collapseNesting } }).renderToResult({ source, filePath: 'entry.less', extension: '.less' }, {});

const flat = (css: string): string => css.replace(/\s+/g, ' ').trim();

describe('collapseNesting: \'concat\'', () => {
  const cases: [name: string, source: string, css: string][] = [
    ['a class before `&` joins the first part', '.btn { > .icon + span { .rtl& { x: 1; } } }', '.rtl.btn > .icon + span { x: 1; }'],
    ['a parent list is written out', '.dot, #b .small { .title { x: 1; } }', '.dot .title, #b .small .title { x: 1; }'],
    ['an element after `&` is joined as text', '.a .b { &-s { x: 1; } &.c { x: 2; } }', '.a .b-s { x: 1; } .a .b.c { x: 2; }'],
    ['`&` twice pairs every parent', '.a, .b { & + & { x: 1; } }', '.a + .a, .a + .b, .b + .a, .b + .b { x: 1; }'],
    ['a rule inside @media', '.a .b { @media print { .x& { x: 1; } } }', '@media print { .x.a .b { x: 1; } }'],
    ['an `:is()` the author wrote stays', ':is(.a, .b) { .c { x: 1; } }', ':is(.a, .b) .c { x: 1; }'],
    ['an exact extend matches the joined selector', '.a { .b { .x& { x: 1; } } } .z:extend(.x.a .b) {}', '.x.a .b, .z { x: 1; }'],
    ['an escaped list is joined selector by selector', '@s: ~".a, .b"; @{s} { &:hover { x: 1; } .c { x: 2; } } .p { @{s} { x: 3; } }', '.a:hover, .b:hover { x: 1; } .a .c, .b .c { x: 2; } .p .a, .p .b { x: 3; }'],
    ['a `&` in a quoted attribute is text', '.a .b { .x&[href*="a&b"] { x: 1; } }', '.x.a .b[href*="a&b"] { x: 1; }'],
    ['an `all` extend matches across the join', '.a > .b { .x& { x: 1; } } .z:extend(.x.a all) {}', '.x.a > .b, .z > .b { x: 1; }'],
    ['an `all` extend writes one selector per member', '.a, .b { .c { x: 1; } } .z:extend(.c all) {}', '.a .c, .a .z, .b .c, .b .z { x: 1; }']
  ];

  it.each(cases)('%s', async (_name, source, css) => {
    const result = await render(source, 'concat');
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(flat(result.css)).toBe(css);
  });
});

describe('a class before `&` under a parent of several parts warns outside `concat`', () => {
  const source = '.select {\n  .box {\n    .disabled& { x: 1; }\n  }\n}';

  it.each([[false, 'false'], ['native', '\'native\''], ['compact', '\'compact\'']] as const)('collapseNesting: %s', async (mode, setting) => {
    const { warnings } = await render(source, mode);
    expect(warnings).toMatchObject([{
      code: 'eval/parent-not-joined',
      line: 3,
      column: 5,
      reason: `With \`collapseNesting: ${setting}\` (current), this matches \`.disabled:is(.select .box)\`.`,
      fix: 'For `.disabled.select .box`, as in Less 4, write that selector or set `collapseNesting: \'concat\'`.'
    }]);
  });

  it('names the class a variable builds', async () => {
    const { warnings } = await render('@p: btn; .@{p} > span { .@{p}-rtl& { x: 1; } }', false);
    expect(warnings.map(w => w.reason)).toEqual(['With `collapseNesting: false` (current), this matches `.btn-rtl:is(.btn > span)`.']);
  });

  it('never fails a rule whose parent has a name still being computed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jess-concat-'));
    writeFileSync(join(dir, 'fns.js'), 'export async function name() { return "k"; }');
    const source = '@use "./fns.js"; @v: @fns.name(); .a .@{v} { .x& { x: 1; } .y & { x: 2; } }';
    const { css, errors } = await new Compiler({ output: { collapseNesting: false } }).renderToResult({ source, filePath: join(dir, 'entry.less'), extension: '.less' }, {});
    expect(errors).toEqual([]);
    expect(flat(css)).toBe('.a .k { .x& { x: 1; } .y & { x: 2; } }');
  });

  it('no warning where flat output writes an escaped parent as text', async () => {
    const source = '@s: ~".a .b"; @{s} { .x& { x: 1; } }';
    expect((await render(source, 'native')).warnings).toEqual([]);
    expect((await render(source, false)).warnings).toHaveLength(1);
  });

  it.each([
    '.a { .x& { x: 1; } }',
    '.a .b { .x & { x: 1; } }',
    '.a .b { &.x, && { x: 1; } }',
    '.a .b { a[title="&"] { x: 1; } }'
  ])('no warning where both read the same: %s', async (same) => {
    expect((await render(same, false)).warnings).toEqual([]);
    expect((await render(same, 'native')).warnings).toEqual([]);
  });
});
