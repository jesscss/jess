import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/*
 * A declaration is excluded from its own lookup. While its value is evaluated it
 * sits in the lane's exclusion set; a read inside it skips it and walks back to
 * an earlier binding of the name, and a read reached from there adds its own
 * declaration to the set. Every cycle therefore ends by construction: the walk
 * finds an earlier binding, or none, and none is an unbound read.
 */
const render = (source: string, extension: '.less' | '.jess' | '.scss' = '.less'): Promise<string> =>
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

  /* The variable is defined, so "Define it" would mislead: the error says its value reads it. */
  it.each([
    [
      'a self-reference',
      '@a: @a;\n.x { v: @a; }',
      'The value of "@a" refers to "@a" itself, and a variable is not visible inside its own value.',
      'Rename the variable, or define a different "@a" in an outer scope for its value to read.'
    ],
    [
      'a self-reference inside a function call',
      '@a: darken(@a, 30%);\n.x { c: @a; }',
      'The value of "@a" refers to "@a" itself, and a variable is not visible inside its own value.',
      'Rename the variable, or define a different "@a" in an outer scope for its value to read.'
    ],
    [
      'a two-name cycle',
      '@a: @b;\n@b: @a;\n.x { v: @a; }',
      'The value of "@a" refers back to "@a" through @a → @b → @a, and a variable is not visible inside its own value.',
      'Give one of "@a", "@b" a value that does not read the others, or define a different "@a" in an outer scope.'
    ],
    [
      'a two-name cycle through function calls',
      '@a: lighten(@b, 5%);\n@b: darken(@a, 5%);\n.x { v: @a; }',
      'The value of "@a" refers back to "@a" through @a → @b → @a, and a variable is not visible inside its own value.',
      'Give one of "@a", "@b" a value that does not read the others, or define a different "@a" in an outer scope.'
    ],
    [
      'a .jess outer read of the variable being computed',
      '.a { $x: $^x; v: $x; }',
      'The value of "$x" refers to "$x" itself (read as "$^x"), and a variable is not visible inside its own value.',
      'Rename the variable, or define a different "$x" in an outer scope for its value to read.'
    ]
  ])('says the value reads itself for %s', async (label, source, reason, fix) => {
    await expect(render(source, label.includes('.jess') ? '.jess' : '.less')).rejects.toThrowError(
      expect.objectContaining({ code: 'resolve/name-not-found', reason, fix })
    );
  });

  it('keeps the plain fix text for a name that is not defined at all', async () => {
    await expect(render('.x { color: @nope; }')).rejects.toThrowError(expect.objectContaining({
      code: 'resolve/name-not-found',
      reason: '"@nope" is undefined in this scope.',
      fix: 'Define "@nope" or import a file that provides it.'
    }));
  });

  it('excludes a .jess declaration the same way', async () => {
    await expect(render('$x: 1;\n.a { $x: $^y; $y: $^x; v: $x; }', '.jess')).resolves.toBe('.a {\n  v: 1;\n}\n');
    await expect(render('.a { $x: $^x; v: $x; }', '.jess')).rejects.toThrowError(unbound('$^x'));
  });

  /*
   * Every read that reaches a binding's value goes through the exclusion set:
   * a map member's base, a member's own value, a chain probe and a ruleset call.
   */
  it.each([
    ['reads a map member from the earlier binding', '@m: { k: 1; }; @m: @m[k]; .x { v: @m; }', '.less', '.x {\n  v: 1;\n}\n'],
    ['reads a map through a self-alias', '@m: { k: 1; }; @m: @m; .x { v: @m[k]; }', '.less', '.x {\n  v: 1;\n}\n'],
    ['reads a .jess live member from the earlier write', '$m: #{k:1};\n$m: $m.k;\n.x { v: $m; }', '.jess', '.x {\n  v: 1;\n}\n'],
    ['reads a .jess member through the outer accessor', '$m: #{k:1};\n$m: $^m.k;\n.x { v: $m; }', '.jess', '.x {\n  v: 1;\n}\n'],
    ['reads an SCSS map-get from the earlier binding', '$m: (k: 1); $m: map-get($m, k); .x { v: $m; }', '.scss', '.x {\n  v: 1;\n}\n'],
    ['iterates a self-aliased list', '@l: 1 2; .x { @l: @l; each(@l, { v: @value; }); }', '.less', '.x {\n  v: 1;\n  v: 2;\n}\n'],
    ['finds a self-aliased variable defined', '@a: 1; .x { @a: @a; v: isdefined(@a); }', '.less', '.x {\n  v: true;\n}\n'],
    ['calls a ruleset through a self-alias', '@d: { v: 1; }; .x { @d: @d; @d(); }', '.less', '.x {\n  v: 1;\n}\n'],
    ['calls an earlier ruleset from inside its redeclaration', '@dr: { v: 1; }; @dr: { @dr(); }; .x { @dr(); }', '.less', '.x {\n  v: 1;\n}\n']
  ] as const)('%s', async (_label, source, extension, css) => {
    await expect(render(source, extension)).resolves.toBe(css);
  });

  it.each([
    ['a two-map cycle', '@a: @b[k]; @b: @a[k]; .x { v: @a; }', '.less', '@b'],
    ['a member that reads itself', '@m: { k: @m[k]; }; .x { v: @m[k]; }', '.less', 'k'],
    ['two members that read each other', '@m: { k: @m[j]; j: @m[k]; }; .x { v: @m[k]; }', '.less', 'k'],
    ['a ruleset that calls itself', '@dr: { @dr(); }; .x { @dr(); }', '.less', '@dr'],
    ['a ruleset that calls itself in @media', '@dr: { @media screen { @dr(); } }; .x { @dr(); }', '.less', '@dr'],
    ['a ruleset that calls itself in a nested rule', '@dr: { .in { @dr(); } }; .x { @dr(); }', '.less', '@dr'],
    ['a ruleset that calls itself in a nested selector', '@dr: { &:hover { @dr(); } }; .x { @dr(); }', '.less', '@dr'],
    ['a ruleset that calls itself in an unknown at-rule', '@dr: { @foo { @dr(); } }; .x { @dr(); }', '.less', '@dr'],
    ['a ruleset that calls itself in an unknown block at-rule', '@dr: { @for $i from 1 to 2 { @dr(); } }; .x { @dr(); }', '.less', '@dr'],
    ['a ruleset a mixin declares that calls itself in an unknown at-rule', '.m() { @dr: { @foo { @dr(); } }; @dr(); } .x { .m(); }', '.less', '@dr'],
    ['a .jess member that reads its own map', '$m: #{ k: $m.k; }\n.x { v: $m.k; }', '.jess', '"m"'],
    ['a member that reads itself through a variable', '@m: { k: @m[k]; }; @y: @m[k]; .x { v: @y; }', '.less', 'k'],
    ['two members that read each other through a variable', '@m: { k: @m[j]; j: @m[k]; }; @y: @m[k]; .x { v: @y; }', '.less', 'k']
  ] as const)('reports %s as unbound', async (_label, source, extension, symbol) => {
    await expect(render(source, extension)).rejects.toThrowError(unbound(symbol));
  });

  it('ends a callee alias chain that comes back to an alias', async () => {
    /* `@a()` follows `@a` → `@b` → `@c` → `@b`; the `@b` it comes back to is excluded, so the chain ends at a value that is not callable. */
    await expect(render('@a: @b; @b: @c; @c: @b; .x { @a(); }')).rejects.toThrowError(expect.objectContaining({ code: 'eval/type-mismatch' }));
  });

  it('places the error at the read that finds nothing', async () => {
    /* `w: @b` reads `@b`, which reads `@c`, which reads the inner `@a`, whose `@b` finds only the excluded `@b`. */
    await expect(render('@a: 1;\n.x { @a: @b; @b: @c; @c: @a; w: @b; }')).rejects.toThrowError(
      expect.objectContaining({ code: 'resolve/name-not-found', line: 2, column: 10 })
    );
  });
});

/*
 * A condition decided while a declaration is computed is part of computing it:
 * an `if()` or a guard in a mixin the value calls skips the declaration as any
 * other read inside it does, and reads an earlier binding of the name or none.
 */
describe('a declaration is excluded from the conditions that compute it', () => {
  it.each([
    ['an if() in the mixin the value reads', '.m() { if((@x = 1), { @k: 1; }); r: 2; } @x: .m()[r]; .y { v: @x; }', '.less', '@x', 1, 12],
    ['a guard on the mixin the value reads', '.m() when (@x = 1) { r: 2; } @x: .m()[r]; .y { v: @x; }', '.less', '@x', 1, 12],
    ['a .jess $if in the function the value calls', '$m: @() > { $if ($^x == 1) { $k: 1; } result: 2; }\n$x: $m();\n.y { v: $x; }', '.jess', '$^x', 1, 18]
  ] as const)('reports %s as unbound', async (_label, source, extension, symbol, line, column) => {
    await expect(render(source, extension)).rejects.toThrowError(
      expect.objectContaining({ code: 'resolve/name-not-found', reason: expect.stringContaining(symbol), line, column })
    );
  });

  it.each([
    ['an if() value reads the outer binding', '@x: 1; .m() { r: if((@x = 1), 2, 3); } .y { @x: .m()[r]; v: @x; }', '.y {\n  v: 2;\n}\n'],
    ['an if() statement reads the outer binding', '@x: 1; .m() { if((@x = 1), { @k: 1; }); r: @k; } .y { @x: .m()[r]; v: @x; }', '.y {\n  v: 1;\n}\n'],
    ['a guard reads the outer binding', '@x: 1; .m() when (@x = 1) { r: 2; } .y { @x: .m()[r]; v: @x; }', '.y {\n  v: 2;\n}\n']
  ])('%s', async (_label, source, css) => {
    await expect(render(source)).resolves.toBe(css);
  });

  it('reports an SCSS @if in the function the value calls as unbound', async () => {
    await expect(render('@function m() { @if $x == 1 { $k: 1; } @return 2; }\n.y { $x: m(); v: $x; }', '.scss')).rejects.toThrowError(unbound('$x'));
  });
});

/*
 * Each activation of a mixin or detached ruleset binds the same declarations in
 * a frame of its own, and a binding is excluded only in the frame it was
 * reached in: a recursive call reads its own activation's binding.
 */
describe('a binding is excluded in its own activation only', () => {
  it.each([
    ['reads a member of a recursive mixin call', '.fact(@n) when (@n > 0) { @sub: .fact(@n - 1); result: @sub[result] * @n; }\n.fact(0) { result: 1; }\n.x { v: .fact(3)[result]; }', '.less', '.x {\n  v: 6;\n}\n'],
    ['reads each loop activation\'s variable', '.loop(@n) when (@n > 0) { @x: @n; v: @x; .loop(@n - 1); }\n.x { .loop(3); }', '.less', '.x {\n  v: 3;\n  v: 2;\n  v: 1;\n}\n'],
    ['reads a self-reading variable in each nested activation', '.m() { @x: @x + 1; v: @x; }\n@x: 1;\n.a { .m(); .b { .m(); } }', '.less', '.a {\n  v: 2;\n}\n.a .b {\n  v: 2;\n}\n'],
    ['accumulates through a leaked variable', '.loop(@n) when (@n > 0) { .loop(@n - 1); @x: @n + @x; } .loop(@n) when (@n = 0) { @x: 0; } .x { .loop(3); v: @x; }', '.less', '.x {\n  v: 6;\n}\n'],
    ['accumulates a list through a leaked variable', '.loop(@n) when (@n > 0) { .loop(@n - 1); @x: @n @x; } .loop(@n) when (@n = 0) { @x: z; } .x { .loop(3); v: @x; }', '.less', '.x {\n  v: 3 2 1 z;\n}\n'],
    ['accumulates a comma list through a leaked variable', '.m(@p) when (@p > 0) { .m(@p - 1); @acc: @p, @acc; } .m(0) { @acc: 0; } .x { .m(2); v: @acc; }', '.less', '.x {\n  v: 2, 1, 0;\n}\n'],
    ['multiplies through a leaked variable', '.fib(@n) when (@n > 1) { .fib(@n - 1); @r: @n * @r; } .fib(1) { @r: 1; } .x { .fib(4); v: @r; }', '.less', '.x {\n  v: 24;\n}\n'],
    ['keeps a leaked variable\'s !important', '.m() { @a: 1px !important; } .x { .m(); v: @a; }', '.less', '.x {\n  v: 1px !important;\n}\n'],
    ['keeps a leaked variable\'s list structure', '.m() { @r: 1px 2px; } .x { .m(); u: length(@r); t: extract(@r, 2); }', '.less', '.x {\n  u: 2;\n  t: 2px;\n}\n'],
    ['reads a .jess lambda\'s own activation of its accumulator', '$sum: @($n) > { $r: 0; $if ($n > 0) { $r: $($n + $sum($n - 1)); } result: $r; }\n.x { v: $sum(3); }', '.jess', '.x {\n  v: 6;\n}\n'],
    ['calls an SCSS function recursively', '@function sum($n) { $r: 0; @if $n > 0 { $r: $n + sum($n - 1); } @return $r; }\n.x { v: sum(3); }', '.scss', '.x {\n  v: 6;\n}\n'],
    ['passes arguments to @content through a recursive mixin', '@mixin r($n) { @if $n > 0 { @include r($n - 1) using ($k) { w: $k; @content($k + 1); } } @else { @content(0); } }\n.x { @include r(1) using ($k) { v: $k; } }', '.scss', '.x {\n  w: 0;\n  v: 1;\n}\n'],
    ['reads a self-reading variable while its outer activation evaluates it', '@x: 10;\n.m(@d) when (@d > 0) { @x: @x + .m(@d - 1)[r]; r: @x; }\n.m(0) { r: 1; }\n.a { v: .m(2)[r]; }', '.less', '.a {\n  v: 21;\n}\n'],
    ['calls a ruleset that wraps the one passed into a recursive mixin', '.r(@n, @dr) when (@n > 0) { .r(@n - 1, { @dr(); }); } .r(0, @dr) { @dr(); } .x { .r(2, { color: red; }); }', '.less', '.x {\n  color: red;\n}\n'],
    ['calls a ruleset each activation of a recursive mixin wraps around its argument', '.r(@n, @d) when (@n > 0) { @e: { @d(); }; .r(@n - 1, @e); } .r(0, @d) { @d(); } .x { .r(2, { v: done; }); }', '.less', '.x {\n  v: done;\n}\n'],
    ['calls a ruleset wrapped three times by a recursive mixin', '.r(@n, @d) when (@n > 0) { @e: { @d(); }; .r(@n - 1, @e); } .r(0, @d) { @d(); } .x { .r(3, { v: done; }); }', '.less', '.x {\n  v: done;\n}\n'],
    ['calls a ruleset wrapped ten times by a recursive mixin', '.r(@n, @d) when (@n > 0) { @e: { @d(); }; .r(@n - 1, @e); } .r(0, @d) { @d(); } .x { .r(10, { v: done; }); }', '.less', '.x {\n  v: done;\n}\n'],
    ['calls a ruleset a recursive mixin declares', '.m(@n) when (@n > 0) { @dr: { v: @n; .m(@n - 1); }; @dr(); } .x { .m(2); }', '.less', '.x {\n  v: 2;\n  v: 1;\n}\n'],
    ['forwards @content through a recursive mixin', '@mixin r($n) { @if $n > 0 { @include r($n - 1) { @content; } } @else { @content; } } .x { @include r(2) { color: red; } }', '.scss', '.x {\n  color: red;\n}\n'],
    ['reads each activation\'s parameter in @content forwarded through a recursive mixin', '@mixin r($n) { @if $n > 0 { @include r($n - 1) { w: $n; @content; } } @else { @content; } } .x { @include r(2) { v: end; } }', '.scss', '.x {\n  w: 1;\n  w: 2;\n  v: end;\n}\n']
  ] as const)('%s', async (_label, source, extension, css) => {
    await expect(render(source, extension)).resolves.toBe(css);
  });
});

/*
 * A call in a value (`.m()[r]`, `$f()`, a Sass function) expands until the value
 * it yields is read, so a call whose value calls it again with nothing changed
 * never stops. That is a runaway mixin recursion, raised at the call that keeps
 * expanding, whether the depth limit or the native stack runs out first.
 */
describe('a value call that calls itself without progress is a runaway', () => {
  it.each([
    ['a variable member read through the mixin', '.m() { @x: .m()[@x]; r: @x; } .x { .m(); }', '.less', 1, 12],
    ['a variable member read where the mixin leaks it', '.m() { @x: .m()[@x]; } .x { .m(); v: @x; }', '.less', 1, 12],
    ['a variable member with the same argument', '.m(@a) { @x: .m(@a)[@x]; r: @x; } .x { .m(1); }', '.less', 1, 14],
    ['a property member read through a variable', '.m() { @x: .m()[r]; r: @x; } .x { v: .m()[r]; }', '.less', 1, 12],
    ['a namespaced mixin member', '#ns { .m() { @x: #ns.m()[@x]; r: @x; } } .x { #ns.m(); }', '.less', 1, 18],
    ['two mixins reading each other', '.a() { @x: .b()[@y]; r: @x; } .b() { @y: .a()[@x]; } .x { .a(); }', '.less', 1, 42],
    ['a member of a call bound to a variable', '.m() { @p: .m(); @x: @p[@x]; r: @x; } .x { .m(); }', '.less', 1, 22],
    ['a property member read directly', '.m() { r: .m()[r]; } .x { v: .m()[r]; }', '.less', 1, 11],
    ['a ruleset mixin with parens', '#ns() { k: #ns()[k]; } .x { v: #ns()[k]; }', '.less', 1, 12],
    ['a member of a member', '.m() { @p: .m()[@p]; } .x { v: .m()[@p][@q]; }', '.less', 1, 12],
    ['a ruleset member called as a statement', '.m() { @d: { .x { @e: .m()[@d]; @e(); } }; } .y { @f: .m()[@d]; @f(); }', '.less', 1, 23],
    ['a .jess function through its variable', '$f: @() > { $r: $f(); result: $r; }\n.x { v: $f(); }', '.jess', 1, 17],
    ['a .jess function with the same argument', '$f: @($n) > { $r: $f($n); result: $r; }\n.x { v: $f(1); }', '.jess', 1, 19],
    ['a .jess function in its result', '$f: @($n) > { result: $f($n); }\n.x { v: $f(1); }', '.jess', 1, 23],
    ['a .jess function result read as a map', '$f: @() > { result: $f()[k]; }\n.x { v: $f(); }', '.jess', 1, 21],
    ['an SCSS function through its variable', '@function f() { $r: f(); @return $r; } .x { v: f(); }', '.scss', 1, 21],
    ['an SCSS function in its return', '@function f($n) { @return f($n); } .x { v: f(1); }', '.scss', 1, 27]
  ] as const)('raises %s at the call', async (_label, source, extension, line, column) => {
    await expect(render(source, extension)).rejects.toThrowError(
      expect.objectContaining({ code: 'eval/mixin-recursion-limit', line, column })
    );
  });

  it.each([
    ['a mixin call member recursing on its argument', '.f(@n) when (@n > 0) { r: @n + .f(@n - 1)[r]; } .f(@n) when (@n = 0) { r: 0; } .x { v: .f(3)[r]; }', '.less', '.x {\n  v: 6;\n}\n'],
    ['a .jess function recursing on a map argument', '$f: @($m, $n) > { $r: $m.k; $if ($n > 0) { $r: $f(#{k: $($m.k + 1)}, $($n - 1)); } result: $r; }\n.x { v: $f(#{k: 0}, 3); }', '.jess', '.x {\n  v: 3;\n}\n']
  ] as const)('still recurses through %s', async (_label, source, extension, css) => {
    await expect(render(source, extension)).resolves.toBe(css);
  });
});

/*
 * A ruleset is bound in the activation it was written in. A literal argument
 * closes over the call that wrote it, so each recursive activation's `@n` is
 * its own (ledger R4, R8(c)); a ruleset body reads its definition scope and
 * its params, never a call site (R16). Nested output is a projection choice,
 * so what a body resolves to, and where a runaway in it is raised, is the same
 * in either projection (V19).
 */
describe('a ruleset resolves where it was written, in either projection', () => {
  const renderIn = (collapseNesting: boolean, source: string): Promise<string> =>
    new Compiler({ output: { collapseNesting } }).renderString(source, { filePath: 'entry.less', extension: '.less' });

  it.each([
    ['reads the activation that wrote a literal argument', '.r(@n, @d) when (@n > 0) { .r(@n - 1, { v: @n; }); } .r(0, @d) { @d(); } .x { .r(2, { w: end; }); }', '.x {\n  v: 1;\n}\n'],
    ['reads each activation that wrote a literal argument', '.r(@n, @d) when (@n > 0) { .r(@n - 1, { v: @n; @d(); }); } .r(0, @d) { @d(); } .x { .r(3, { w: end; }); }', '.x {\n  v: 1;\n  v: 2;\n  v: 3;\n  w: end;\n}\n'],
    ['reads where a forwarded literal was written', '.n(@d) { @d(); } .m(@d) { .n(@d); } .y { @x: 1; .m({ v: @x; }); }', '.y {\n  v: 1;\n}\n'],
    ['reads where a forwarded literal was written, not the forwarding mixin', '.n(@d) { @d(); } .m(@d) { @x: 2; .n(@d); } .y { @x: 1; .m({ v: @x; }); }', '.y {\n  v: 1;\n}\n'],
    ['reads where a literal forwarded twice was written', '.o(@d) { @x: 4; @d(); } .n(@d) { @x: 3; .o(@d); } .m(@d) { @x: 2; .n(@d); } .y { @x: 1; .m({ v: @x; }); }', '.y {\n  v: 1;\n}\n'],
    ['reads each activation that wrote a forwarded literal', '.n(@d) { @d(); } .m(@d) { .n(@d); } .w(@k) { .m({ v: @k; }); } .y { .w(1); .w(2); }', '.y {\n  v: 1;\n  v: 2;\n}\n'],
    ['reads each loop activation that wrote a forwarded literal', '.loop(@i) when (@i > 0) { .a({ v: @i; }); .loop(@i - 1); } .a(@d) { .b(@d); } .b(@d) { @d(); } .x { .loop(3); }', '.x {\n  v: 3;\n  v: 2;\n  v: 1;\n}\n'],
    ['reads a forwarded literal and one the forwarding mixin wrote, each where written', '.n(@a, @b) { @a(); @b(); } .m(@d, @k) { .n(@d, { u: @k; }); } .y { @x: 1; .m({ v: @x; }, 5); }', '.y {\n  v: 1;\n  u: 5;\n}\n'],
    ['reads where a literal forwarded through a namespace was written', '#ns { .n(@d) { @d(); } } .m(@d) { @x: 2; #ns.n(@d); } .y { @x: 1; .m({ v: @x; }); }', '.y {\n  v: 1;\n}\n'],
    ['reads where a literal forwarded through a mixin alias was written', '.n(@d) { @d(); } .m(@d) { @x: 2; @b: .n; @b(@d); } .y { @x: 1; .m({ v: @x; }); }', '.y {\n  v: 1;\n}\n'],
    ['reads where a literal forwarded to an !important call was written', '.n(@d) { @d(); } .m(@d) { @x: 2; .n(@d) !important; } .y { @x: 1; .m({ v: @x; }); }', '.y {\n  v: 1 !important;\n}\n'],
    ['reads a member of a forwarded literal where it was written', '.n(@d) { v: @d[k]; } .m(@d) { @x: 2; .n(@d); } .y { @x: 1; .m({ k: @x; }); }', '.y {\n  v: 1;\n}\n'],
    ['reads a free variable bound only at the call site, in a legacy document (R19)', '@dr: { v: @x; }; .m(@d) { @x: 2; @d(); } .y { @x: 1; .m(@dr); }', '.y {\n  v: 2;\n}\n'],
    ['reads a forwarded declared ruleset where it was declared', '@x: 0; @dr: { v: @x; }; .n(@d) { @x: 3; @d(); } .m(@d) { @x: 2; .n(@d); } .y { @x: 1; .m(@dr); }', '.y {\n  v: 0;\n}\n'],
    ['reads each activation that wrote a literal passed on in another argument', '.r(@n, @cur, @prev) when (@n > 0) { .r(@n - 1, { v: @n; }, @cur); } .r(0, @cur, @prev) { @cur(); @prev(); } .x { .r(2, { v: init; }, { v: none; }); }', '.x {\n  v: 1;\n  v: 2;\n}\n'],
    ['reads each activation that wrote a literal passed on in another argument, three deep', '.r(@n, @cur, @prev) when (@n > 0) { .r(@n - 1, { v: @n; }, @cur); } .r(0, @cur, @prev) { @cur(); @prev(); } .x { .r(3, { v: init; }, { v: none; }); }', '.x {\n  v: 1;\n  v: 2;\n}\n'],
    ['reads each activation that wrote a literal passed on in another argument, then forwarded', '.r(@n, @a, @b) when (@n > 0) { .r(@n - 1, { v: @n; }, @a); } .r(0, @a, @b) { .n(@a, @b); } .n(@p, @q) { @p(); @q(); } .x { .r(2, { v: i; }, { v: j; }); }', '.x {\n  v: 1;\n  v: 2;\n}\n'],
    ['reads a forwarded literal and one written in the forwarding mixin, passed by name', '.n(@a, @b) { @a(); @b(); } .m(@d, @k) { @x: 2; .n(@b: @d, @a: { u: @x; }); } .y { @x: 1; .m({ v: @x; }, 5); }', '.y {\n  u: 2;\n  v: 1;\n}\n'],
    ['reads where a literal forwarded after a pattern argument was written', '.n(dark, @a) { @a(); } .m(@d) { @x: 2; .n(dark, @d); } .y { @x: 1; .m({ v: @x; }); }', '.y {\n  v: 1;\n}\n'],
    ['reads where a literal forwarded before a rest argument was written', '.n(@a, @rest...) { @a(); } .m(@d, @e) { @x: 2; .n(@d, @e); } .y { @x: 1; .m({ v: @x; }, { w: @x; }); }', '.y {\n  v: 1;\n}\n'],
    ['reads each activation that wrote a literal its arguments swap by name', '.r(@n, @p, @q) when (@n > 0) { .r(@n - 1, @q: @p, @p: { v: @n; }); } .r(0, @p, @q) { @p(); u: sep; @q(); } .y { .r(2, { a: 1; }, { b: 1; }); }', '.y {\n  v: 1;\n  u: sep;\n  v: 2;\n}\n'],
    ['reads each activation that wrote a literal its arguments swap in order', '.r(@n, @p, @q) when (@n > 0) { .r(@n - 1, { v: @n; @q(); }, @p); } .r(0, @p, @q) { @p(); u: sep; @q(); } .y { .r(2, { a: 1; }, { b: 1; }); }', '.y {\n  v: 1;\n  a: 1;\n  u: sep;\n  v: 2;\n  b: 1;\n}\n']
  ] as const)('%s', async (_label, source, css) => {
    await expect(renderIn(true, source)).resolves.toBe(css);
    await expect(renderIn(false, source)).resolves.toBe(css);
  });

  it.each([
    ['a free variable bound only at the call site, in a modern document (R19)', '@use "#less";\n@dr: { v: @x; }; .m(@d) { @x: 2; @d(); } .y { @x: 1; .m(@dr); }', 'resolve/name-not-found', 2, 11],
    ['a member of the ruleset read inside its nested rule', '@dr: { k: 1; .in { v: @dr[k]; } }; .x { @dr(); }', 'resolve/name-not-found', 1, 23],
    ['an alias of the ruleset called inside its nested rule', '@dr: { .in { @al(); } }; @al: @dr; .x { @dr(); }', 'eval/type-mismatch', 1, 14],
    ['a mixin a ruleset it declares calls from a nested rule', '.m() { @dr: { .in { .m(); } }; @dr(); } .x { .m(); }', 'eval/mixin-recursion-limit', 1, 21],
    ['a mixin a ruleset it declares calls from a nested at-rule', '.m() { @dr: { @foo { .m(); } }; @dr(); } .x { .m(); }', 'eval/mixin-recursion-limit', 1, 22],
    ['a mixin a ruleset it declares calls', '.m() { @dr: { .m(); }; @dr(); } .x { .m(); }', 'eval/mixin-recursion-limit', 1, 15],
    ['a ruleset member that calls its mixin from a nested rule', '.m() { @d: { .x { @e: .m()[@d]; @e(); } }; } .y { @f: .m()[@d]; @f(); }', 'eval/mixin-recursion-limit', 1, 23],
    ['a ruleset forwarded to a mixin it calls, read in its own body', '.m(@d) { .in { @d(); } } @dr: { .m(@dr); }; .x { .m(@dr); }', 'resolve/name-not-found', 1, 36]
  ] as const)('raises %s at the same place', async (_label, source, code, line, column) => {
    for (const collapseNesting of [true, false]) {
      await expect(renderIn(collapseNesting, source)).rejects.toThrowError(expect.objectContaining({ code, line, column }));
    }
  });

  it.each([
    ['tests the ruleset inside its nested rule', '@dr: { .in { v: isruleset(@dr); } }; .x { @dr(); }', '.x .in {\n  v: false;\n}\n', '.x {\n  .in {\n    v: false;\n  }\n}\n'],
    ['calls the outer ruleset of its name inside its nested rule', '@dr: { c: outer; }; .w { @dr: { .in { @dr(); } }; @dr(); }', '.w .in {\n  c: outer;\n}\n', '.w {\n  .in {\n    c: outer;\n  }\n}\n'],
    ['reads where a forwarded literal was written, called in a nested rule', '.n(@d) { .in { @d(); } } .m(@d) { @x: 2; .n(@d); } .y { @x: 1; .m({ v: @x; }); }', '.y .in {\n  v: 1;\n}\n', '.y {\n  .in {\n    v: 1;\n  }\n}\n'],
    ['reads where a literal forwarded from a nested rule was written', '.n(@d) { @d(); } .m(@d) { @x: 2; .in { .n(@d); } } .y { @x: 1; .m({ v: @x; }); }', '.y .in {\n  v: 1;\n}\n', '.y {\n  .in {\n    v: 1;\n  }\n}\n'],
    ['reads where a literal forwarded in two arguments was written', '.n(@a, @b) { @a(); @b(); } .m(@d) { @x: 2; .n(@d, @d); } .y { @x: 1; .m({ v: @x; }); }', '.y {\n  v: 1;\n}\n', '.y {\n  v: 1;\n  v: 1;\n}\n'],
    ['reads where a literal forwarded to two matching mixins was written, under either param name', '.n(@a) { u: a; @a(); } .n(@b) { u: b; @b(); } .m(@d) { @x: 2; .n(@d); } .y { @x: 1; .m({ v: @x; }); }', '.y {\n  u: a;\n  u: b;\n  v: 1;\n}\n', '.y {\n  u: a;\n  v: 1;\n  u: b;\n  v: 1;\n}\n']
  ] as const)('%s', async (_label, source, collapsed, nested) => {
    await expect(renderIn(true, source)).resolves.toBe(collapsed);
    await expect(renderIn(false, source)).resolves.toBe(nested);
  });

  /*
   * Two mixins that call each other from nested rules run away in either
   * projection. Which of the two calls is the innermost when the native stack
   * runs out depends on the stack size and on the projection, so only the code
   * and the line are pinned.
   */
  it('raises two mixins calling each other from nested rules as a runaway', async () => {
    for (const collapseNesting of [true, false]) {
      await expect(renderIn(collapseNesting, '.a() { .in { .b(); } } .b() { .in { .a(); } } .x { .a(); }')).rejects.toThrowError(expect.objectContaining({ code: 'eval/mixin-recursion-limit', line: 1 }));
    }
  });
});

/*
 * A param default is written in the definition, so a ruleset default resolves
 * its free variables where a plain default does: the definition scope plus the
 * params (ledger R16). In hermetic mode (`allowCallerScope: false`) that is all
 * it reads, never the body's own declarations. The legacy second pass
 * (`allowCallerScope: true`) runs only when the definition chain has no binding,
 * and it reads from where each was evaluated: a plain default is a value, read
 * from the mixin's caller; a ruleset default is a detached ruleset, read from
 * where it is called, the body. A ruleset passed at the call site, or reached
 * through a default that names it, keeps the frame it was written in.
 */
describe('a ruleset param default resolves where a plain default does', () => {
  const renderIn = (allowCallerScope: boolean, collapseNesting: boolean, source: string): Promise<string> =>
    new Compiler({ compile: { allowCallerScope }, output: { collapseNesting } }).renderString(source, { filePath: 'entry.less', extension: '.less' });

  it.each([
    ['a plain default reads the definition scope', '@x: 0; .m(@a: @x) { v: @a; } .y { @x: 1; .m(); }', '.y {\n  v: 0;\n}\n'],
    ['a plain default does not read the body', '@x: 0; .m(@a: @x) { @x: 2; v: @a; } .y { @x: 1; .m(); }', '.y {\n  v: 0;\n}\n'],
    ['a ruleset default reads the definition scope', '@x: 0; .m(@d: { v: @x; }) { @d(); } .y { @x: 1; .m(); }', '.y {\n  v: 0;\n}\n'],
    ['a ruleset default does not read the body', '@x: 0; .m(@d: { v: @x; }) { @x: 2; @d(); } .y { @x: 1; .m(); }', '.y {\n  v: 0;\n}\n'],
    ['a ruleset default reads an earlier param', '.m(@a: 5; @d: { v: @a; }) { @d(); } .y { @a: 1; .m(); }', '.y {\n  v: 5;\n}\n'],
    ['a ruleset default under a namespace reads the namespace', '#ns { @x: 0; .m(@d: { v: @x; }) { @d(); } } .y { @x: 1; #ns.m(); }', '.y {\n  v: 0;\n}\n'],
    ['a passed ruleset reads the caller', '@x: 0; .m(@d) { @d(); } .y { @x: 1; .m({ v: @x; }); }', '.y {\n  v: 1;\n}\n'],
    ['a plain default naming a passed ruleset reads the caller', '@x: 0; .m(@e; @a: @e) { @a(); } .y { @x: 1; .m({ v: @x; }); }', '.y {\n  v: 1;\n}\n'],
    ['a ruleset default calling a passed ruleset reads the caller', '@x: 0; .m(@e; @d: { @e(); }) { @d(); } .y { @x: 1; .m({ v: @x; }); }', '.y {\n  v: 1;\n}\n'],
    ['a ruleset default calling a ruleset passed by name reads the caller', '@x: 0; .m(@e: {}; @d: { @e(); }) { @d(); } .y { @x: 1; .m(@e: { v: @x; }); }', '.y {\n  v: 1;\n}\n'],
    ['a ruleset default calling a passed ruleset reads the caller, not the body', '@x: 0; .m(@e; @d: { @e(); }) { @x: 2; @d(); } .y { @x: 1; .m({ v: @x; }); }', '.y {\n  v: 1;\n}\n'],
    ['a default naming a ruleset reads where the ruleset was written', '#ns { @x: 0; @r: { v: @x; }; .m(@d: @r) { @d(); } } .y { @x: 1; #ns.m(); }', '.y {\n  v: 0;\n}\n']
  ] as const)('%s, legacy and hermetic', async (_label, source, css) => {
    for (const allowCallerScope of [true, false]) {
      for (const collapseNesting of [true, false]) {
        await expect(renderIn(allowCallerScope, collapseNesting, source)).resolves.toBe(css);
      }
    }
  });

  it.each([
    ['a plain default', '.m(@a: @x) { v: @a; } .y { @x: 1; .m(); }'],
    ['a ruleset default', '.m(@d: { v: @x; }) { @d(); } .y { @x: 1; .m(); }']
  ] as const)('%s with no definition binding reads the caller when legacy, and is unbound when hermetic', async (_label, source) => {
    for (const collapseNesting of [true, false]) {
      await expect(renderIn(true, collapseNesting, source)).resolves.toBe('.y {\n  v: 1;\n}\n');
      await expect(renderIn(false, collapseNesting, source)).rejects.toThrowError(unbound('@x'));
    }
  });

  it('a ruleset default with no definition binding reads the body that calls it when legacy, and is unbound when hermetic', async () => {
    const source = '.m(@d: { v: @x; }) { @x: 2; @d(); } .y { @x: 1; .m(); }';
    for (const collapseNesting of [true, false]) {
      await expect(renderIn(true, collapseNesting, source)).resolves.toBe('.y {\n  v: 2;\n}\n');
      await expect(renderIn(false, collapseNesting, source)).rejects.toThrowError(unbound('@x'));
    }
  });
});

/*
 * A live read (`$a`, ledger R5) takes the binding most recently made before the
 * position it is written at, however late its value is evaluated: values stay
 * lazy, and a deferred value still reads in binding order. A mixin, function or
 * lambda body reads the binding current where it is called, and a call written
 * inside a value is called at that value's position. The final read (`$^a`)
 * still takes the last binding.
 */
describe('a live read resolves in binding order (ledger R5)', () => {
  const flat = async (source: string, extension: '.jess' | '.scss'): Promise<string> =>
    (await render(source, extension)).replace(/\s+/g, ' ').trim();

  it.each([
    ['a variable read by a later-reassigned name', '.scss', '$a: 1; $b: $a; $a: 2; .x { w: $b; }', '.x { w: 1; }'],
    ['a variable read by a later-reassigned name', '.jess', '$a: 1; $b: $a; $a: 2; .x { w: $b; }', '.x { w: 1; }'],
    ['a map entry read by a later-reassigned name', '.scss', '$a: 1; $m: (k: $a); $a: 2; .x { w: map-get($m, k); }', '.x { w: 1; }'],
    ['a map entry read by a later-reassigned name', '.jess', '$a: 1; $m: #{ k: $a }; $a: 2; .x { w: $m.k; }', '.x { w: 1; }'],
    ['a map entry the name is reassigned from', '.scss', '$a: 1; $m: (k: $a); $a: map-get($m, k); .x { v: $a; w: map-get($m, k); }', '.x { v: 1; w: 1; }'],
    ['a map entry the name is reassigned from', '.jess', '$a: 1; $m: #{ k: $a }; $a: $m.k; .x { v: $a; w: $m.k; }', '.x { v: 1; w: 1; }'],
    ['a final read of the name', '.jess', '$a: 1; $b: $^a; $a: 2; .x { w: $b; }', '.x { w: 2; }'],
    ['a final read of a variable that reads live', '.jess', '$a: 1; $b: $a; $a: 2; .x { w: $^b; }', '.x { w: 1; }'],
    ['a self-referencing reassignment', '.scss', '$i: 1; $i: $i + 1; $i: $i + 1; .x { w: $i; }', '.x { w: 3; }'],
    ['a self-referencing reassignment', '.jess', '$i: 1; $i: $($i + 1); $i: $($i + 1); .x { w: $i; }', '.x { w: 3; }'],
    ['an @each accumulator', '.scss', '$s: 0; @each $x in 1, 2, 3 { $s: $s + $x; } .x { w: $s; }', '.x { w: 6; }'],
    ['an @for accumulator', '.scss', '$s: 0; @for $i from 1 through 3 { $s: $s + $i; } .x { w: $s; }', '.x { w: 6; }'],
    ['a @while accumulator', '.scss', '$i: 0; $s: 0; @while $i < 3 { $i: $i + 1; $s: $s + $i; } .x { w: $s; v: $i; }', '.x { w: 6; v: 3; }'],
    ['a list built in @each', '.scss', '$l: (); @each $x in a, b { $l: append($l, $x); } .x { w: $l; }', '.x { w: a b; }'],
    ['a $for accumulator', '.jess', '$s: 0; $for ($x of 1, 2, 3) { $s ::= $($s + $x); } .x { w: $s; }', '.x { w: 6; }'],
    ['a $while accumulator', '.jess', '$i: 0; $s: 0; $while ($i < 3) { $i ::= $($i + 1); $s ::= $($s + $i); } .x { w: $s; v: $i; }', '.x { w: 6; v: 3; }'],
    ['a loop variable read under a condition', '.scss', '$x: 0; $y: 0; @for $i from 1 through 2 { $x: $i; @if $i == 1 { $y: $x; } } .r { w: $y; v: $x; }', '.r { w: 1; v: 2; }'],
    ['a loop variable read under a condition', '.jess', '$x: 0; $y: 0; $for ($i of 1 to 2) { $x ::= $i; $if ($i == 1) { $y ::= $x; } } .r { w: $y; v: $x; }', '.r { w: 1; v: 2; }'],
    ['an @if reassignment', '.scss', '$a: 1; @if true { $a: 2; } .x { w: $a; }', '.x { w: 2; }'],
    ['a variable read before an @if reassignment', '.scss', '$a: 1; $b: $a; @if true { $a: 2; } .x { w: $b; v: $a; }', '.x { w: 1; v: 2; }'],
    ['a $if reassignment', '.jess', '$a: 1; $if (true) { $a: 2; } .x { w: $a; }', '.x { w: 2; }'],
    ['a variable read before a $if reassignment', '.jess', '$a: 1; $b: $a; $if (true) { $a := 2; } .x { w: $b; v: $a; }', '.x { w: 1; v: 2; }'],
    ['a variable read before a := reassignment', '.jess', '$a: 1; $b: $a; .y { $a := 2; } .x { w: $b; v: $a; }', '.x { w: 1; v: 2; }'],
    ['a variable read before a ::= reassignment', '.jess', '$a: 1; $b: $a; $a ::= 2; .x { w: $b; v: $a; }', '.x { w: 1; v: 2; }'],
    ['an if-absent write before a binding', '.jess', '$tone?: navy; $tone: blue; .x { live: $tone; scoped: $^tone; }', '.x { live: blue; scoped: blue; }'],
    ['an if-absent write with no binding', '.jess', '$tone?: navy; .x { scoped: $^tone; live: $tone; }', '.x { scoped: navy; live: navy; }'],
    ['an if-absent write after a binding', '.jess', '$tone: red; $tone?: navy; .x { scoped: $^tone; live: $tone; }', '.x { scoped: red; live: red; }'],
    ['an if-absent write after an if-absent write', '.jess', '$tone?: navy; $tone?: blue; .x { scoped: $^tone; live: $tone; }', '.x { scoped: navy; live: navy; }'],
    ['a !default before a binding', '.scss', '$tone: navy !default; $tone: blue; .x { live: $tone; }', '.x { live: blue; }'],
    ['a !default after a binding', '.scss', '$a: 1; $a: 2 !default; .x { w: $a; }', '.x { w: 1; }'],
    ['a !default with no binding', '.scss', '$b: 3 !default; .x { w: $b; }', '.x { w: 3; }'],
    ['a variable read after a !default and before a later assignment', '.scss', '$a: 1 !default; $b: $a; $a: 2; .x { w: $b; }', '.x { w: 1; }'],
    ['a !default after an earlier binding, read before a later assignment', '.scss', '$a: 0; $a: 1 !default; $b: $a; $a: 2; .x { w: $b; v: $a; }', '.x { w: 0; v: 2; }'],
    ['a !default read at a statement before a later assignment', '.scss', '$a: 1 !default; .x { w: $a; } $a: 2; .y { w: $a; }', '.x { w: 1; } .y { w: 2; }'],
    ['a !default in a mixin body called where the caller binds the name', '.scss', '@mixin m { $a: 5 !default; w: $a; } .x { $a: 7; @include m; }', '.x { w: 5; }'],
    ['an if-absent write in a mixin body called where the caller binds the name', '.jess', '$m: @() { $a?: 5; w: $a; } .x { $a: 7; $m(); }', '.x { w: 5; }'],
    ['a !default in a function body called where the caller binds the name', '.scss', '@function f() { $a: 5 !default; @return $a; } .x { $a: 7; w: f(); }', '.x { w: 5; }'],
    ['an if-absent write in a lambda body called where the caller binds the name', '.jess', '$f: @() > { $a?: 5; result: $a; } .x { $a: 7; w: $f(); }', '.x { w: 5; }'],
    ['a !default in a function computing the same name', '.scss', '@function f() { $a: 5 !default; @return $a; } $a: f(); .x { w: $a; }', '.x { w: 5; }'],
    ['an if-absent write in a lambda computing the same name', '.jess', '$f: @() > { $a?: 5; result: $a; } $a: $f(); .x { w: $a; }', '.x { w: 5; }'],
    ['a !default in a function called in a value before a later assignment', '.scss', '@function f() { $a: 5 !default; @return $a; } $b: f(); $a: 2; .x { w: $b; }', '.x { w: 5; }'],
    ['an if-absent write in a lambda called in a value before a later assignment', '.jess', '$f: @() > { $a?: 5; result: $a; } $b: $f(); $a: 2; .x { w: $b; }', '.x { w: 5; }'],
    ['a mixin default', '.scss', '$a: 1; @mixin m($p: $a) { w: $p; } $a: 2; .x { @include m; }', '.x { w: 2; }'],
    ['a mixin argument read before a reassignment', '.scss', '$a: 1; $b: $a; $a: 2; @mixin m($p) { w: $p; } .x { @include m($b); }', '.x { w: 1; }'],
    ['a mixin parameter reassigned in the body', '.scss', '$a: 1; @mixin m($p) { $q: $p; $p: 9; w: $q; } .x { @include m($a); }', '.x { w: 1; }'],
    ['a function default in a variable', '.scss', '$a: 1; @function f($p: $a) { @return $p * 10; } $b: f(); $a: 2; .x { w: $b; v: f(); }', '.x { w: 10; v: 20; }'],
    ['a function with locals in a variable', '.scss', '$a: 1; @function f($n) { $r: $n * 2; @return $r + $a; } $b: f(5); $a: 2; .x { w: $b; v: f(5); }', '.x { w: 11; v: 12; }'],
    ['a content block', '.scss', '@mixin m { @content; } $a: 1; $b: $a; $a: 2; .x { @include m { w: $b; v: $a; } }', '.x { w: 1; v: 2; }'],
    ['a content block argument', '.scss', '@mixin m($p) { @content($p); } $a: 1; .x { @include m($a) using ($q) { w: $q; } }', '.x { w: 1; }'],
    ['an interpolated selector and property', '.scss', '$a: 1; $n: x#{$a}; $a: 2; .s-#{$n} { p-#{$n}: 1; q: $n; }', '.s-x1 { p-x1: 1; q: x1; }'],
    ['an interpolated selector and property', '.jess', '$a: 1; $n: $a; $a: 2; .s-${n} { p-${n}: 1; }', '.s-1 { p-1: 1; }'],
    ['a direct interpolation on each side of a reassignment', '.scss', '$a: 1; .s-#{$a} { p-#{$a}: 1; } $a: 2; .t-#{$a} { p-#{$a}: 1; }', '.s-1 { p-1: 1; } .t-2 { p-2: 1; }']
  ] as const)('%s (%s)', async (_label, extension, source, css) => {
    await expect(flat(source, extension)).resolves.toBe(css);
  });

  it.each([
    ['a mixin body', '.scss', '$a: 1; @mixin m { w: $a; } $a: 2; .x { @include m; }'],
    ['a function body', '.scss', '$a: 1; @function f() { @return $a; } $a: 2; .x { w: f(); }'],
    ['a mixin body', '.jess', '$a: 1; $m: @() { w: $a; } $a: 2; .x { $m(); }'],
    ['a lambda body', '.jess', '$a: 1; $f: @() > { result: $a; } $a: 2; .x { w: $f(); }'],
    ['a lambda default', '.jess', '$a: 1; $f: @($p: $a) > { result: $p; } $a: 2; .x { w: $f(); }']
  ] as const)('%s reads the binding current where it is called (%s)', async (_label, extension, source) => {
    await expect(flat(source, extension)).resolves.toBe('.x { w: 2; }');
  });

  it.each([
    ['.scss', '$a: 1; @function f() { @return $a; } $b: f(); $a: 2; .x { w: $b; }'],
    ['.jess', '$a: 1; $f: @() > { result: $a; } $b: $f(); $a: 2; .x { w: $b; }']
  ] as const)('a call inside a value is called at that value\'s position (%s)', async (extension, source) => {
    await expect(flat(source, extension)).resolves.toBe('.x { w: 1; }');
  });

  it('a module variable reads its !default binding in binding order when unconfigured', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jess-binding-order-'));
    writeFileSync(join(dir, '_other.scss'), '$a: original !default;\n$b: $a;\n$a: changed;\n');
    writeFileSync(join(dir, 'input.scss'), '@use "other";\nb { c: other.$a; d: other.$b; }\n');
    const css = await new Compiler({}).render(join(dir, 'input.scss'), { suppressWarnings: true });
    expect(css.replace(/\s+/g, ' ')).toContain('b { c: changed; d: original; }');
  });

  it('a module variable reads its configured binding in binding order', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jess-binding-order-'));
    writeFileSync(join(dir, '_other.scss'), '$a: original !default;\n$b: $a;\n$a: changed;\n');
    writeFileSync(join(dir, 'input.scss'), '@use "other" with ($a: configured);\nb { c: other.$a; d: other.$b; }\n');
    const css = await new Compiler({}).render(join(dir, 'input.scss'), { suppressWarnings: true });
    expect(css.replace(/\s+/g, ' ')).toContain('d: configured;');
  });

  it('a module configuration overrides a !default read at a statement', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jess-binding-order-'));
    writeFileSync(join(dir, '_other.scss'), '$a: original !default;\n.m { v: $a; }\n');
    writeFileSync(join(dir, 'input.scss'), '@use "other" with ($a: configured);\n');
    const css = await new Compiler({}).render(join(dir, 'input.scss'), { suppressWarnings: true });
    expect(css.replace(/\s+/g, ' ').trim()).toBe('.m { v: configured; }');
  });
});
