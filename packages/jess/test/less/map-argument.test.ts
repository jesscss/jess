import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/** A map or ruleset reaches a mixin as itself, however the argument names it. */
describe('a map as a mixin argument', () => {
  it.each([
    ['a variable', '@s', '@x[a]'],
    ['an alias', '@alias', '@x[a]'],
    ['a member', '@maps[@md]', '@x[a]'],
    ['an alias of a member', '@md', '@x[a]'],
    ['a member by a computed name', '@maps[@@key]', '@x[a]'],
    ['a member that is a variable', '@maps[@named]', '@x[a]'],
    ['a member that is a mixin call', '@maps[@made]', '@x[a]']
  ])('through %s', async (_name, argument, read) => {
    const source = `@s: { a: 1px; };\n@alias: @s;\n@maps: { @md: { a: 1px; }; @named: @s; @made: .made(); };\n.made() { a: 1px; }\n@md: @maps[@md];\n@key: md;
.m(@x) { read: ${read}; @x(); each(@x, { @{key}-each: @value; }); }
.default(@x: ${argument}) { read: ${read}; }
.a { .m(${argument}); }
.b { .m(@x: ${argument}); }
.c { .default(); }`;
    const { css, errors } = await new Compiler().renderToResult({ source, language: 'less', extension: '.less', filePath: 'maps.less' });
    expect(errors).toEqual([]);
    const body = '{ read: 1px; a: 1px; a-each: 1px; }';
    expect(css.replace(/\s+/g, ' ').trim()).toBe(`.a ${body} .b ${body} .c { read: 1px; }`);
  });
});
