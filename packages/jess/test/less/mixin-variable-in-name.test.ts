/** A variable a mixin call gives its caller (DESIGN-DECISIONS R9) names a rule beside the call, as it does anywhere else. */
import { describe, expect, it } from 'vitest';
import { defineFunction, keyword } from '@jesscss/core';
import lessPlugin from '@jesscss/plugin-less';
import { lessCompatPlugin } from '@jesscss/plugin-less-compat';
import { Compiler } from '../../src/index.js';

const render = async (source: string, collapseNesting = false): Promise<string> =>
  (await new Compiler({ output: { collapseNesting } }).renderString(source, { filePath: '/entry.less', extension: '.less' })).replace(/\s+/g, ' ').trim();

describe('a mixin variable in a selector name', () => {
  it.each([
    ['beside the call', '.m() { @n: q; } .m(); .b-@{n} { c: d }', '.b-q { c: d; }'],
    ['written before the call', '.m() { @n: q; } .p { .b-@{n} { c: d } .m(); }', '.p { .b-q { c: d; } }'],
    ['in a rule', '.m(@x) { @n: @x; } .p { .m(5); .w-@{n} { c: @n } }', '.p { .w-5 { c: 5; } }'],
    ['on the parent', '.m() { @n: q; } .p { .m(); &-@{n} { c: d } }', '.p-q { c: d; }'],
    ['through another variable', '.m() { @n: q; } .m(); @o: @n; .b-@{o} { c: d }', '.b-q { c: d; }'],
    ['called as a mixin after', '.m() { @n: q; } .m(); .b-@{n} { c: d } .x { .b-q(); }', '.b-q { c: d; } .x { c: d; }'],
    ['of two calls', '.m() { @n: q; } .k() { @j: r; } .m(); .k(); .b-@{n}-@{j} { c: d }', '.b-q-r { c: d; }'],
    ['not over one the file declares', '@n: own; .m() { @n: q; } .m(); .b-@{n} { c: d }', '.b-own { c: d; }'],
    ['in a list', '.m() { @n: q; } .m(); .a, .b-@{n} { c: d } .x { .a(); }', '.a, .b-q { c: d; } .x { c: d; }']
  ])('%s', async (_, source, expected) => {
    expect(await render(source)).toBe(expected);
    expect(await render(source, true)).toBe(expected.replace(/^\.p \{ (.*) \}$/, '.p $1'));
  });

  it.each([
    ['the last of two calls names the rule and the mixin', '.m(@v) { @n: @v; } .p { .m(1); .m(2); .b-@{n} { c: @n } .x { .b-2(); } }', '.p { .b-2 { c: 2; } .x { c: 2; } }', '.p .b-2 { c: 2; } .p .x { c: 2; }'],
    ['a call between, and a name that is all variable', '.m(@v) { @n: @v; } .p { .m(a); .m(b); .@{n} { c: @n } .x { .b(); } }', '.p { .b { c: b; } .x { c: b; } }', '.p .b { c: b; } .p .x { c: b; }'],
    ['beside an extend of another rule', '.m() { @n: q; } .w { .m(); .a, .b-@{n} { c: d } } .z:extend(.k) {} .k { e: f }', '.w { .a, .b-q { c: d; } } .k, .z { e: f; }', '.w :is(.a, .b-q) { c: d; } .k, .z { e: f; }'],
    ['extended by its name', '.m() { @n: q; } .m(); .b-@{n} { c: d } .z:extend(.b-q) {}', '.b-q, .z { c: d; }', '.b-q, .z { c: d; }'],
    ['with an extend of its own', '.m() { @n: q; } .m(); .b-@{n}:extend(.k) { c: d } .k { e: f }', '.b-q { c: d; } .k, .b-q { e: f; }', '.b-q { c: d; } .k, .b-q { e: f; }']
  ])('%s', async (_, source, nested, flat) => {
    expect(await render(source)).toBe(nested);
    expect(await render(source, true)).toBe(flat);
  });

  it('is read beside a name an async function gives', async () => {
    const zed = defineFunction('zed', { variadic: true, params: [], body: async () => keyword('zed') });
    const compiler = new Compiler({ compile: { plugins: [lessPlugin(), lessCompatPlugin({ functions: [zed] })] } });
    const css = await compiler.renderString(
      '@e: zed(); .m() { @n: q; } .@{e} { a: b } .m(); .b-@{n} { c: d }',
      { filePath: '/entry.less', extension: '.less' }
    );
    expect(css.replace(/\s+/g, ' ').trim()).toBe('.zed { a: b; } .b-q { c: d; }');
  });

  it('is an error where nothing gives the name', async () => {
    for (const flat of [false, true]) {
      await expect(render('.m() { a: b; } .p { .m(); .b-@{n} { c: d } }', flat)).rejects.toMatchObject({ code: 'resolve/name-not-found' });
    }
  });
});
