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
    ['a rule that calls its own name reaches the one around it', '.c() { o: 1; } .x { .c { .c(); } }', '.x { .c { o: 1; } }'],
    ['a namespace for other arguments leaves the call to the scopes around it', '#n { .c() { o: 1; } } .m() { #n { .c(@v) { i: @v; } } .x { #n.c(); } } .m();', '.x { o: 1; }']
  ])('%s', async (_, source, expected) => {
    expect(await render(source)).toBe(expected);
  });

  it('two mixins with a recursive helper of one name write each rule once', async () => {
    const css = await render(`${maker('first', 'a')} ${maker('second', 'b')} .first(); .second(); .first();`);
    expect(css.match(/p: 1/g)).toHaveLength(24);
  });
});
