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
    ['@foo (@a: @x) { c: d; }', '@foo (@a: @x)'],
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
    '@foo (@{x})',
    '@foo (@{x} 1 + 1)',
    '@foo ("@{x}" lighten(red, 10%))',
    '@foo (@{x}, b)',
    '@foo (@{x}...)'
  ])('stays an error rather than print `@{…}` unresolved: %s', async (prelude) => {
    await expect(render(`@x: y; ${prelude} { c: d; }`)).rejects.toMatchObject({ code: expect.stringMatching(/^parse\//) });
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

  /* Owner 2026-12-26: "if lift() doesn't have a semi-colon then yes that's an error". */
  it('refuses a call that is missing its `;` before an at-keyword', async () => {
    const detached = '@d: { c: d; }; @b: { e: f; };\n';
    for (const next of ['@b();', '@x: 1; g: @x;', '@media (a) { g: h; }', '@d();']) {
      await expect(render(`${detached}.a { @d()\n${next} }`), next).rejects.toMatchObject({ code: 'parse/syntax-error', message: expect.stringContaining('Missing semicolon'), line: 3, column: 1 });
      expect(await render(`${detached}.a { @d();\n${next} }`)).toContain('c: d;');
    }
    await expect(render(`${detached}@keyframes x { @d()\n to { c: d } }`)).rejects.toMatchObject({ message: expect.stringContaining('Missing semicolon') });
    await expect(render(`${detached}.a { @d() !important\n color: red; }`)).rejects.toMatchObject({ message: expect.stringContaining('Missing semicolon') });
  });

  it.each([
    ['a ruleset', '@d: { c: d; };', '@d()'],
    ['a spaced call', '@d: { c: d; };', '@d ( )'],
    ['a comment in the call', '@d: { c: d; };', '@d( /* q */ )'],
    ['a mixin call', '.m() { c: d; } @d: .m();', '@d()'],
    ['a variable that names one', '@e: { c: d; }; @d: @e;', '@d()'],
    ['a choice of two', '@d: if(true, { a: b }, { c: d });', '@d()'],
    ['a member of a map', '@d: { @k: { c: d } };', '@d[@k]()']
  ])('refuses a call that is missing its `;`, where the name holds %s', async (_what, vars, call) => {
    for (const next of ['color: red;', '.b { c: d; }', 'background: url("@{x}.png");', '@{x}: d;']) {
      await expect(render(`${vars} @x: y;\n.a {\n  b: c;\n  ${call}\n  ${next}\n}`), next).rejects.toMatchObject({
        code: 'eval/invalid-function', line: 4, column: 3, reason: '"@d" could not be evaluated: expected a call that ends with `;`'
      });
    }
  });

  /* Owner 2026-12-26: "it's only missing if another independent statement follows, just like CSS". */
  /* Owner 2026-12-26: "during compile, it's first error"; with `breakOnError: false`, as in an editor, the rest is checked too. */
  it('stops a compile at the missing `;`, and with `breakOnError: false` checks the rest', async () => {
    const source = '@d: { c: d; };\n.a { @d()\n@media (a) { g: h; } }\n.b { w: @nope; }';
    const errorsWith = async (breakOnError?: boolean) => {
      const { errors } = await new Compiler({ plugins: [lessPlugin()] }).renderToResult(
        { source, filePath: '/virtual/a.less', language: 'less' },
        { breakOnError, suppressWarnings: true }
      );
      return errors.map(({ line, column, message }) => ({ line, column, message }));
    };
    const missing = { line: 3, column: 1, message: 'Missing semicolon.' };

    expect(await errorsWith()).toEqual([missing]);
    expect(await errorsWith(false)).toEqual([missing, expect.objectContaining({ line: 4 })]);
  });

  it('needs no `;` after a call that is last in its block or in the file', async () => {
    const vars = '@d: { c: d; }; @m: { @k: { c: d } }; @s: { from { c: d } };\n';
    for (const call of ['@d()', '@d()\n', '@d() /* q */ ', '@d() // q\n', '@m[@k]()', '@d();']) {
      expect(await render(`${vars}.a { ${call}}`), call).toMatch(/^\.a \{\n {2}c: d;/);
      expect(await render(`${vars}.a { @media (a) { ${call}} }`), call).toContain('c: d;');
      expect(await render(`${vars}.b { e: f; }\n${call}`), call).toContain('c: d;');
    }
    expect(await render(`${vars}.a { @d() !important }`)).toContain('c: d !important;');
    expect(await render(`${vars}@keyframes x { @s() }`)).toContain('from {');
  });

  it('keeps an unknown at-rule whose name is no variable', async () => {
    expect(await render('@foo() screen;')).toBe('@foo () screen;\n');
    expect(await render('@d: 1; .a { @foo (a) b; }')).toContain('@foo (a) b;');
  });

  it('reads anything else after the head as its prelude, with or without `;`', async () => {
    expect(await render('.x { @foo (a) b }')).toBe('.x {\n  @foo (a) b;\n}\n');
  });
});
