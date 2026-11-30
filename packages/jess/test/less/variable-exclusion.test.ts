import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/*
 * A declaration is excluded from its own lookup. While its value is evaluated it
 * sits in the lane's exclusion set; a read inside it skips it and walks back to
 * an earlier binding of the name, and a read reached from there adds its own
 * declaration to the set. Every cycle therefore ends by construction: the walk
 * finds an earlier binding, or none, and none is an unbound read.
 */
const render = (source: string, extension: '.less' | '.jess' = '.less'): Promise<string> =>
  new Compiler({ output: { collapseNesting: true } }).renderString(source, { filePath: `entry${extension}`, extension });

const unbound = (symbol: string) => expect.objectContaining({
  code: 'resolve/name-not-found',
  reason: expect.stringContaining(symbol)
});

describe('a declaration is excluded from its own lookup', () => {
  it.each([
    ['falls back to the earlier same-scope binding', '@a: 1;\n@a: @a + 1;\n.x { v: @a; }', '.x {\n  v: 2;\n}\n'],
    ['falls back to the outer binding', '@a: 5;\n.x { @a: @a + 1; v: @a; }', '.x {\n  v: 6;\n}\n'],
    ['resolves a forward reference', '.x { color: @a; }\n@a: red;', '.x {\n  color: red;\n}\n'],
    ['resolves a self-operation once', '@a: 2px;\n@a: @a * 2;\n.x { w: @a; }', '.x {\n  w: 4px;\n}\n'],
    ['grows the chain across two names', '@x: 1;\n.a { @x: @y; @y: @x; v: @x; }', '.a {\n  v: 1;\n}\n'],
    ['grows the chain across three names', '@a: 1;\n.x { @a: @b; @b: @c; @c: @a; v: @a; }', '.x {\n  v: 1;\n}\n'],
    ['excludes a mixin body declaration', '@x: 1;\n.m() { @x: @x + 1; v: @x; }\n.a { .m(); }', '.a {\n  v: 2;\n}\n'],
    ['leaves an unread self-reference unevaluated', '@bodyColor: darken(@bodyColor, 30%);\n.x { a: b; }', '.x {\n  a: b;\n}\n'],
    ['skips the self-reference in an untaken branch', '@a: if(false, @a, 1);\n.x { v: @a; }', '.x {\n  v: 1;\n}\n'],
    ['finds an excluded self-reference not defined', '@a: if(isdefined(@a), @a, 5);\n.x { v: @a; }', '.x {\n  v: 5;\n}\n']
  ])('%s', async (_label, source, css) => {
    await expect(render(source)).resolves.toBe(css);
  });

  it.each([
    ['a self-reference with nothing earlier', '@a: @a + 1;\n.x { v: @a; }', '@a'],
    ['a two-name cycle with nothing earlier', '@a: @b;\n@b: @a;\n.x { v: @a; }', '@a'],
    ['a chain that comes back to an excluded name', '@a: 1;\n.x { @a: @b; @b: @c; @c: @a; w: @b; }', '@b'],
    ['a property that reads itself', '.x { color: darken($color, 10%); }', '$color'],
    ['an undefined variable', '.x { color: @nope; }', '@nope']
  ])('reports %s as unbound', async (_label, source, symbol) => {
    await expect(render(source)).rejects.toThrowError(unbound(symbol));
  });

  it('excludes a .jess declaration the same way', async () => {
    await expect(render('$x: 1;\n.a { $x: $^y; $y: $^x; v: $x; }', '.jess')).resolves.toBe('.a {\n  v: 1;\n}\n');
    await expect(render('.a { $x: $^x; v: $x; }', '.jess')).rejects.toThrowError(unbound('$^x'));
  });
});
