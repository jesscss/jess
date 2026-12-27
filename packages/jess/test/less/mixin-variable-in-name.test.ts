/** A variable a mixin call gives its caller (DESIGN-DECISIONS R9) names a rule beside the call, as it does anywhere else. */
import { describe, expect, it } from 'vitest';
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

  it('is an error where nothing gives the name', async () => {
    for (const flat of [false, true]) {
      await expect(render('.m() { a: b; } .p { .m(); .b-@{n} { c: d } }', flat)).rejects.toMatchObject({ code: 'resolve/name-not-found' });
    }
  });
});
