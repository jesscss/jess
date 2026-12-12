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
