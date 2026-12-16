import { describe, expect, it } from 'vitest';
import { Compiler } from '../src/index.js';
import lessPlugin from '@jesscss/plugin-less';

/**
 * `@name (…)` followed by a block or more prelude is an at-rule, emitted with the
 * prelude the author wrote (ledger P2, P52).
 */
async function render(source: string, collapseNesting = false): Promise<string> {
  return String(await new Compiler({ plugins: [lessPlugin()], output: { collapseNesting } }).renderString(source, { extension: '.less' }));
}

describe('Less: an at-rule whose prelude opens with a parenthesised group', () => {
  it.each([
    ['@-moz-whatever (foo: "(" bam ")") { bar: foo; }', '@-moz-whatever (foo: "(" bam ")")'],
    ['@-moz-document (a) { .b { c: d; } }', '@-moz-document (a)'],
    ['@foo (a) b { c: d; }', '@foo (a) b'],
    ['@foo (1 + 1) { c: d; }', '@foo (1 + 1)'],
    ['@x: y; @foo (a: @x) { c: d; }', '@foo (a: y)'],
    ['@x: y; @foo (a:@x) { c: d; }', '@foo (a:y)'],
    ['@foo ("a   b") { c: d; }', '@foo ("a   b")'],
    ['@foo (a // c\n b) { d: e; }', '@foo (a b)']
  ])('emits %s as written', async (source, prelude) => {
    expect(await render(source)).toContain(prelude);
  });

  it.each([
    ['@s: ~"https:"; @foo @{s}//a.b/c;\n.d { e: f }', ['@foo https://a.b/c;', '.d {']],
    ['@s: ~"https:"; .q { @foo @{s}//a.b/c; g: h }', ['@foo https://a.b/c;', 'g: h;']],
    ['@s: ~"https:"; @foo x @{s}//a.b/c { e: f }\n.d { g: h }', ['@foo x https://a.b/c {', '.d {']],
    ['@s: a; @page @{s}//b { c: d }', ['@page a//b {']],
    ['@x: y; @foo @{x}//c\n d;', ['@foo y//c d;']],
    ['@x: y; @foo (a) @{x}//c\n d;', ['@foo (a) y//c d;']]
  ])('keeps a `//` glued to `@{…}` as text: %j', async (source, pieces) => {
    const css = await render(source);
    for (const piece of pieces) {
      expect(css).toContain(piece);
    }
  });

  it('reads a `//` where a token starts as a comment to the end of its line', async () => {
    expect(await render('@foo a: //b/c { d: e }\n.f { g: h }')).toContain('@foo a: .f {');
    await expect(render('@foo x //a/b { c: d }')).rejects.toMatchObject({ code: expect.stringMatching(/^parse\//) });
  });

  it('evaluates `@{…}` after the group', async () => {
    expect(await render('@x: y; @foo (a) @{x} { c: d; }')).toContain('@foo (a) y');
    expect(await render('@x: y; @foo (a) b-@{x} { c: d; }')).toContain('@foo (a) b-y');
  });

  it.each([
    ['@scope (.@{x})', '@scope (.y)'],
    ['@foo (a: @{x})', '@foo (a: y)'],
    ['@foo (a @{x})', '@foo (a y)'],
    ['@foo z (a @{x})', '@foo z (a y)'],
    ['@foo z (@{x}...)', '@foo z (y...)'],
    ['@foo z "@{x}"', '@foo z "y"'],
    ['@foo z (@{x} 1 + 1)', '@foo z (y 1 + 1)'],
    ['@foo z fn(@{x} 1 + 1)', '@foo z fn(y 1 + 1)'],
    ['@foo z url("@{x}")', '@foo z url("y")'],
    ['@foo url(@{x}/a)', '@foo url(y/a)'],
    ['@foo z [a=@{x}] (b, (c "@{x}"))', '@foo z [a=y] (b, (c "y"))'],
    ['@foo (@{x})', '@foo (y)'],
    ['@foo (@{x}, b)', '@foo (y, b)'],
    ['@foo (@{x}...)', '@foo (y...)'],
    ['@foo (url(@{x}))', '@foo (url(y))'],
    ['@foo (@{x} 1 + 1)', '@foo (y 1 + 1)'],
    ['@foo (@{x}) c', '@foo (y) c'],
    ['@foo (@{x} > b)', '@foo (y > b)'],
    ['@foo (@{m[k]})', '@foo (v)'],
    ['@foo ("@{x}")', '@foo ("y")'],
    ['@foo ("@{x}" lighten(red, 10%))', '@foo ("y" lighten(red, 10%))'],
    ['@foo (a) b (@{x})', '@foo (a) b (y)'],
    ['@foo (a) "@{x}"', '@foo (a) "y"'],
    ['@foo (a) url(@{x})', '@foo (a) url(y)'],
    ['@foo (a) fn(@{x})', '@foo (a) fn(y)']
  ])('resolves `@{…}` and evaluates nothing else: %s', async (head, emitted) => {
    const vars = '@x: y; @m: { k: v }; ';
    expect(await render(`${vars}${head} { c: d; }`)).toBe(`${emitted} {\n  c: d;\n}\n`);
    expect(await render(`${vars}${head} { $$$ @{x} }`)).toBe(`${emitted} { $$$ @{x} }\n`);
    expect(await render(`${vars}.a { ${head} { c: d; } }`)).toBe(`.a {\n  ${emitted} {\n    c: d;\n  }\n}\n`);
    expect(await render(`${vars}.a { ${head} { c: d; } }`, true)).toContain(`${emitted} {\n`);
  });

  it('still calls a detached ruleset', async () => {
    expect(await render('@d: { c: d; }; .a { @d(); }')).toBe('.a {\n  c: d;\n}\n');
    expect(await render('@d: { c: d; }; .a { @d() }')).toBe('.a {\n  c: d;\n}\n');
  });

  it('ends a call at an at-keyword', async () => {
    const detached = '@d: { c: d; }; @b: { e: f; }; ';
    expect(await render(`${detached}.a { @d()\n@b(); }`)).toBe('.a {\n  c: d;\n  e: f;\n}\n');
    expect(await render(`${detached}.a { @d()\n@x: 1; g: @x; }`)).toBe('.a {\n  c: d;\n  g: 1;\n}\n');
    expect(await render(`${detached}.a { @d()\n@media (a) { g: h; } }`)).toBe('.a {\n  c: d;\n  @media (a) {\n    g: h;\n  }\n}\n');
  });

  it('reads anything else after the head as its prelude, with or without `;`', async () => {
    const atRule = '.a {\n  @d () color: red;\n}\n';
    expect(await render('@d: { c: d; }; .a { @d()\n  color: red\n}')).toBe(atRule);
    expect(await render('@d: { c: d; }; .a { @d()\n  color: red;\n}')).toBe(atRule);
    expect(await render('.x { @foo (a) b }')).toBe('.x {\n  @foo (a) b;\n}\n');
  });
});
