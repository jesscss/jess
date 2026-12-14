import { describe, expect, it } from 'vitest';
import { Compiler } from '../src/index.js';

/**
 * A variable's value is computed on its first read and reused by later reads
 * of the same binding in that activation (owner 2026-12-02, ledger R1; notes in
 * docs/architecture/core/DESIGN-DECISIONS-NOTES.md § R1). These pin what that
 * makes possible, and what it must not change: an accumulator thousands of
 * writes long reads in one step per write, a doubling chain is linear in its
 * depth, a mixin called twice computes twice, and a value read in another
 * context gives that context's answer.
 */
const render = (source: string, extension: '.less' | '.scss' | '.jess'): Promise<string> =>
  new Compiler().renderString(source, { filePath: `first-read${extension}`, extension, suppressWarnings: true });

const N = 1000;

describe('a variable computed on its first read', () => {
  describe('an accumulator over 1000 iterations reads without recursing per write', () => {
    it('.scss @for', async () => {
      await expect(render(`$x: 0;\n@for $i from 1 through ${N} { $x: $x + 1; }\n.a { b: $x; }\n`, '.scss'))
        .resolves.toBe(`.a {\n  b: ${N};\n}\n`);
    });

    it('.scss @each, summing its items', async () => {
      const items = Array.from({ length: N }, (_, i) => i + 1).join(', ');
      await expect(render(`$s: 0;\n@each $v in ${items} { $s: $s + $v; }\n.a { b: $s; }\n`, '.scss'))
        .resolves.toBe(`.a {\n  b: ${(N * (N + 1)) / 2};\n}\n`);
    });

    it('.scss @while, whose condition reads the accumulator every iteration', async () => {
      await expect(render(`$x: 0;\n@while $x < ${N} { $x: $x + 1; }\n.a { b: $x; }\n`, '.scss'))
        .resolves.toBe(`.a {\n  b: ${N};\n}\n`);
    });

    it('.scss !global from a mixin', async () => {
      await expect(render(`$x: 0;\n@mixin bump { $x: $x + 1 !global; }\n@for $i from 1 through ${N} { @include bump; }\n.a { b: $x; }\n`, '.scss'))
        .resolves.toBe(`.a {\n  b: ${N};\n}\n`);
    });

    it('.scss space list built one item per iteration', async () => {
      const css = await render(`$l: ();\n@for $i from 1 through ${N} { $l: append($l, $i); }\n.a { b: length($l); c: nth($l, -1); }\n`, '.scss');
      expect(css).toBe(`.a {\n  b: ${N};\n  c: ${N};\n}\n`);
    });

    it('.jess :=', async () => {
      await expect(render(`$x: 0;\n$for ($i of 1 to ${N}) { $x := $($x + 1); }\n.a { b: $x; }\n`, '.jess'))
        .resolves.toBe(`.a {\n  b: ${N};\n}\n`);
    });

    it('.jess ::=', async () => {
      await expect(render(`$x: 0;\n$for ($i of 1 to ${N}) { $x ::= $($x + 1); }\n.a { b: $x; }\n`, '.jess'))
        .resolves.toBe(`.a {\n  b: ${N};\n}\n`);
    });

    /* A Less mixin's arguments are bound as it is called, so its accumulator is no chain of reads; recursion stops at 500 calls. */
    it('.less recursive mixin, below the recursion limit', async () => {
      await expect(render('.loop(@i, @acc) when (@i > 0) { .loop(@i - 1, @acc + 1); }\n.loop(0, @acc) { b: @acc; }\n.a { .loop(450, 0); }\n', '.less'))
        .resolves.toBe('.a {\n  b: 450;\n}\n');
    });

    it('reads each iteration\'s own value where the loop body reads it', async () => {
      await expect(render('$x: 0;\n@for $i from 1 through 3 { $x: $x + $i; .a-#{$i} { b: $x; } }\n', '.scss'))
        .resolves.toBe('.a-1 {\n  b: 1;\n}\n.a-2 {\n  b: 3;\n}\n.a-3 {\n  b: 6;\n}\n');
    });
  });

  it('a doubling chain 30 deep is linear in its depth', async () => {
    const chain = Array.from({ length: 30 }, (_, i) => `@a${i + 1}: @a${i} + @a${i};`).join('\n');
    await expect(render(`@a0: 1px;\n${chain}\n.a { b: @a30; }\n`, '.less'))
      .resolves.toBe(`.a {\n  b: ${2 ** 30}px;\n}\n`);
  });

  it('a .scss doubling chain 30 deep is linear in its depth', async () => {
    const chain = Array.from({ length: 30 }, (_, i) => `$a${i + 1}: $a${i} + $a${i};`).join('\n');
    await expect(render(`$a0: 1px;\n${chain}\n.a { b: $a30; }\n`, '.scss'))
      .resolves.toBe(`.a {\n  b: ${2 ** 30}px;\n}\n`);
  });

  it('a mixin called twice computes its variable in each call', async () => {
    await expect(render('.m(@p) { @v: @p * 2; a: @v + 0; b: @v + 1; }\n.x { .m(1); }\n.y { .m(2); }\n', '.less'))
      .resolves.toBe('.x {\n  a: 2;\n  b: 3;\n}\n.y {\n  a: 4;\n  b: 5;\n}\n');
  });

  it('a variable no read reaches is never computed', async () => {
    await expect(render('@unread: @nowhere + 1;\n.a { b: 1; }\n', '.less')).resolves.toBe('.a {\n  b: 1;\n}\n');
  });

  it('an !important a value carries reaches every declaration that reads it', async () => {
    await expect(render('@c: 1px;\n@v: (@c + 1) !important;\n.a { x: @v + 0; y: @v + 0; }\n', '.less'))
      .resolves.toBe('.a {\n  x: 2px !important;\n  y: 2px !important;\n}\n');
  });
});

/** Each `selector prop: value` the CSS declares, sorted, so two read orders compare as one answer. */
const declarations = (css: string): string[] => {
  const out: string[] = [];
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    for (const [, prop, value] of body!.matchAll(/([\w-]+):\s*([^;]+);/g)) {
      out.push(`${selector!.trim()} ${prop}: ${value!.trim()}`);
    }
  }
  return out.sort();
};

describe('a kept value is the value a read computes', () => {
  /*
   * `@c` is a mixin's `r`, and the mixin's guard reads `@x`, which reads `@c`:
   * while `@c` computes, `@x`'s read of it skips `@c` (it is being read) and
   * takes the `@c: 5` before it, so the guard fails and `r` is 7. A guard runs
   * in a scratch session, where that skip still marks both values as read as of
   * the reads around them, so neither is kept for a read made outside them.
   */
  const mixin = '.m() when (@x > 50) { r: 1000; }\n.m() when (default()) { r: 7; }\n';
  const head = (call: string): string => `@c: 5;\n@x: 100;\n${call}\n@x: @c + 1;\n`;
  const forms: Array<[string, string]> = [
    ['a mixin call', head('@c: .m()[r];') + mixin],
    ['a namespaced call', head('@c: #ns.m()[r];') + `#ns { ${mixin} }\n`],
    ['a mixin bound to a variable', head('@p: .m();\n@c: @p[r];') + mixin],
    ['a variable key', head('@c: .m()[@r];') + '.m() when (@x > 50) { @r: 1000; }\n.m() when (default()) { @r: 7; }\n']
  ];
  const guardedAnswer = ['.a q: 7', '.a r: 7', '.b p2: 1001', '.b p: 1001'];
  for (const [name, source] of forms) {
    it(`a value whose lookup a mixin guard skipped is not kept: ${name}, in either read order`, async () => {
      expect(declarations(await render(`${source}.a { q: @c; r: @c + 0; }\n.b { p: @x + 0; p2: @x; }\n`, '.less'))).toEqual(guardedAnswer);
      expect(declarations(await render(`${source}.b { p: @x + 0; p2: @x; }\n.a { q: @c; r: @c + 0; }\n`, '.less'))).toEqual(guardedAnswer);
    });
  }

  /* One variable read as written, as an operand, inside `calc()` and inside parens: each read's own answer, whichever comes first. */
  const sum = ['@a: 2px + 3px;', ['a: @a', 'b: @a + 0', 'c: calc(@a * 2)', 'd: (@a)', 'e: (@a / 2)', 'f: @a / 2']] as const;
  const ratio = ['@a: 10px / 2;', ['a: @a', 'b: @a + 0', 'c: calc(@a + 1px)', 'd: (@a)', 'e: (@a * 2)']] as const;
  const cases = [
    ['parens-division', sum, ['a: 5px', 'b: 5px', 'c: calc(5px * 2)', 'd: 5px', 'e: 2.5px', 'f: 5px / 2']],
    ['parens-division', ratio, ['a: 10px / 2', 'b: 5px', 'c: calc(10px / 2 + 1px)', 'd: (10px / 2)', 'e: 10px']],
    ['always', sum, ['a: 5px', 'b: 5px', 'c: calc(5px * 2)', 'd: 5px', 'e: 2.5px', 'f: 2.5px']],
    ['always', ratio, ['a: 5px', 'b: 5px', 'c: calc(5px + 1px)', 'd: 5px', 'e: 10px']],
    ['parens', sum, ['a: 2px + 3px', 'b: 2px + 3px + 0', 'c: calc(5px * 2)', 'd: 5px', 'e: 2.5px', 'f: 2px + 3px / 2']],
    ['parens', ratio, ['a: 10px / 2', 'b: 10px / 2 + 0', 'c: calc(10px / 2 + 1px)', 'd: (10px / 2)', 'e: 10px']]
  ] as const;
  for (const [math, [declaration, uses], answer] of cases) {
    it(`reads in different contexts each get their own value (math: ${math}, ${declaration}), in either order`, async () => {
      const compile = (list: readonly string[]): Promise<string> => new Compiler({ language: { less: { math } } })
        .renderString(`${declaration}\n.x { ${list.join('; ')}; }\n`, { filePath: 'first-read.less', extension: '.less', suppressWarnings: true });
      const want = answer.map(line => `.x ${line}`);
      expect(declarations(await compile(uses))).toEqual(want);
      expect(declarations(await compile([...uses].reverse()))).toEqual(want);
    });
  }

  it('a .scss value read as written, as an operand, in calc() and in parens, in either order', async () => {
    const uses = ['a: $a', 'b: $a + 0', 'c: calc($a + 1px)', 'd: ($a)', 'e: ($a * 2)'];
    const want = ['.x a: 10px / 2', '.x b: 5px', '.x c: 6px', '.x d: 10px / 2', '.x e: 10px'];
    expect(declarations(await render(`$a: 10px / 2;\n.x { ${uses.join('; ')}; }\n`, '.scss'))).toEqual(want);
    expect(declarations(await render(`$a: 10px / 2;\n.x { ${[...uses].reverse().join('; ')}; }\n`, '.scss'))).toEqual(want);
  });
});
