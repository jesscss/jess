import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

const render = async (source: string): Promise<string> => {
  const css = await new Compiler().renderString(source, { filePath: '/entry.less', extension: '.less' });
  return css.replace(/\s+/g, ' ').trim();
};

/** A mixin that defines a recursive helper of its own and starts it. */
const maker = (name: string, rule: string): string => `.${name}() {
  .step(@i) when (@i =< 8) { .${rule}@{i} { p: 1; } .step(@i + 1); }
  .step(1);
}`;

describe('a mixin call runs the definitions of the nearest scope that takes it', () => {
  it.each([
    ['a definition beside the call hides one further out', '.c() { o: 1; } .m() { .c() { i: 1; } .x { .c(); } } .m();', '.x { i: 1; }'],
    ['overloads of one scope all run', '.m() { .c() { a: 1; } .c() { b: 1; } .x { .c(); } } .m();', '.x { a: 1; b: 1; }'],
    ['a definition a call left joins those of the scope it was called in', '.c() { r: 1; } .m() { .c() { a: 1; } } .m(); .x { .c(); }', '.x { r: 1; a: 1; }'],
    ['one for other arguments leaves the call to the scopes around it', '.c() { o: 1; } .m() { .c(@v) { i: @v; } .x { .c(); .c(2); } } .m();', '.x { o: 1; i: 2; }'],
    ['one with another pattern does too', '.c(dark) { o: 1; } .m() { .c(light) { i: 1; } .x { .c(dark); } } .m();', '.x { o: 1; }'],
    ['one whose guard fails does not', '.c() { o: 1; } .m() { .c() when (false) { i: 1; } .x { .c(); a: b; } } .m();', '.x { a: b; }'],
    ['one whose guard fails does not leave it to the caller either', '.c() { o: 1; } .m() { .c() when (false) { i: 1; } .c(); } .y { .c() { caller: 1; } .m(); a: b; }', '.y { a: b; }'],
    ['a namespaced one whose guard fails does the same', '#n { .c() { o: 1; } } .m() { #n { .c() when (false) { i: 1; } } #n.c(); } .y { #n { .c() { caller: 1; } } .m(); a: b; }', '.y { a: b; }'],
    ['a rule a call left in this scope hides one further out', '.c() { o: 1; } .m() { .c { i: 1; } } .x { .m(); .c(); }', '.x { .c { i: 1; } i: 1; }'],
    ['a rule that calls its own name reaches the one around it', '.c() { o: 1; } .x { .c { .c(); } }', '.x { .c { o: 1; } }'],
    ['a namespace for other arguments leaves the call to the scopes around it', '#n { .c() { o: 1; } } .m() { #n { .c(@v) { i: @v; } } .x { #n.c(); } } .m();', '.x { o: 1; }']
  ])('%s', async (_, source, expected) => {
    expect(await render(source)).toBe(expected);
  });

  it('two mixins with a recursive helper of one name write each rule once', async () => {
    const css = await render(`${maker('first', 'a')} ${maker('second', 'b')} .first(); .second(); .first();`);
    expect(css.match(/p: 1/g)).toHaveLength(24);
  });

  it('a loop that ends does not go on in another loop of its name', async () => {
    const source = '.long() { .step(@i) when (@i =< 6) { .a@{i} { p: 1; } .step(@i + 1); } .step(1); }'
      + '.short() { .step(@i) when (@i =< 3) { .b@{i} { p: 1; } .step(@i + 1); } .step(1); } .long(); .short();';
    expect((await render(source)).match(/\.\w\d/g)).toEqual(['.a1', '.a2', '.a3', '.a4', '.a5', '.a6', '.b1', '.b2', '.b3']);
  });

  it.each([
    ['', '.b { .i { .b(@s) { s: @s; } .b(); } }'],
    [' in a namespace', '#n { .c { .x { #n { .c(@v) { i: @v; } } #n.c(); } } }']
  ])('a call no definition takes is an error inside a rule of its name%s', async (_, source) => {
    await expect(render(source)).rejects.toMatchObject({ code: 'resolve/name-not-found' });
  });
});
