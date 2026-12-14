import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

const compile = (source: string, extension: '.scss' | '.jess') =>
  new Compiler({ output: { collapseNesting: true } }).renderString(source, { extension });

/*
 * Ledger R6: `!global` just translates to `:=`, which reassigns the nearest
 * existing binding. The SCSS author writes the live reference `$a`, so the write
 * lands in the live binding a later `$a` reads, from a function or mixin body as
 * from anywhere else. The `.jess` spelling is `$a := …`. The written value
 * evaluates where the write is written, so it reads that body's parameters and
 * loop variables.
 */
describe('!global reassigns the binding a later $a reads (ledger R6)', () => {
  it.each([
    ['at the top level', '$a: 1;\n$a: 3 !global;\n.x { v: $a; }', '.x {\n  v: 3;\n}\n'],
    ['in a ruleset', '$a: 1;\n.r { $a: 3 !global; }\n.x { v: $a; }', '.x {\n  v: 3;\n}\n'],
    ['in a function, read by its @return', '$a: 1;\n@function f() { $a: 3 !global; @return $a; }\n.x { w: f(); }', '.x {\n  w: 3;\n}\n'],
    ['in a function, read after the call', '$a: 1;\n@function f() { $a: 3 !global; @return 0; }\n.x { w: f(); }\n.y { v: $a; }', '.x {\n  w: 0;\n}\n.y {\n  v: 3;\n}\n'],
    ['in an @if body', '$a: 1;\n@if true { $a: 3 !global; }\n.x { v: $a; }', '.x {\n  v: 3;\n}\n'],
    ['in an @each body', '$a: 0;\n@each $i in 1, 2, 3 { $a: $a + $i !global; }\n.x { v: $a; }', '.x {\n  v: 6;\n}\n'],
    ['in a function, from a parameter', '$a: 0;\n@function f($p) { $a: $p !global; @return 0; }\n.x { w: f(5); }\n.y { v: $a; }', '.x {\n  w: 0;\n}\n.y {\n  v: 5;\n}\n'],
    ['in a mixin, from a parameter', '$a: 0;\n@mixin m($p) { $a: $p !global; }\n.x { @include m(5); }\n.y { v: $a; }', '.y {\n  v: 5;\n}\n'],
    ['in an @each body, from the loop variable', '$a: 0;\n@each $i in 1, 2, 3 { $a: $i !global; }\n.x { v: $a; }', '.x {\n  v: 3;\n}\n'],
    ['in a function with a local $a: the nearest binding, the local one', '$a: 1;\n@function f() { $a: 2; $a: 5 !global; @return $a; }\n.x { w: f(); }\n.y { v: $a; }', '.x {\n  w: 5;\n}\n.y {\n  v: 1;\n}\n'],
    ['in a mixin, read by the body', '$a: 1;\n@mixin m { $a: 3 !global; v: $a; }\n.y { @include m; }', '.y {\n  v: 3;\n}\n'],
    ['in a mixin, read after the include', '$a: 1;\n@mixin m { $a: 3 !global; }\n.y { @include m; }\n.x { v: $a; }', '.x {\n  v: 3;\n}\n'],
    ['in a ruleset, after a $m that read $a: $m keeps the earlier value (R5)', '$a: 1;\n$m: $a;\n.r { $a: 2 !global; }\n.x { v: $m; }', '.x {\n  v: 1;\n}\n'],
    ['in a function, after a local read of $a: each read sees its own line', '$a: 1;\n@function f() { $l: $a; $a: 3 !global; @return $l + $a; }\n$b: f();\n$a: 2;\n.x { w: $b; }', '.x {\n  w: 4;\n}\n']
  ])('.scss %s', async (_label, source, css) => {
    expect(await compile(source, '.scss')).toBe(css);
  });

  it.each([
    ['in a function, read by its result', '$a: 1;\n$f: @() > { $a := 3; result: $a; }\n.x { w: $f(); }', '.x {\n  w: 3;\n}\n'],
    ['in a function, read after the call', '$a: 1;\n$f: @() > { $a := 3; result: 0; }\n.x { w: $f(); }\n.y { v: $a; }', '.x {\n  w: 0;\n}\n.y {\n  v: 3;\n}\n'],
    ['in a function, from a parameter', '$a: 0;\n$f: @($p) > { $a := $p; result: 0; }\n.x { w: $f(5); }\n.y { v: $a; }', '.x {\n  w: 0;\n}\n.y {\n  v: 5;\n}\n'],
    ['in a mixin, read after the call', '$a: 1;\nm() { $a := 3; }\n.y { $ > m(); }\n.x { v: $a; }', '.x {\n  v: 3;\n}\n']
  ])('.jess := %s', async (_label, source, css) => {
    expect(await compile(source, '.jess')).toBe(css);
  });
});

/* The modifier is the token after the value; a quoted string that spells one is the value. */
describe('a quoted "!default" or "!global" is a value, not a modifier', () => {
  it.each([
    ['"!default"', '$a: 1;\n$a: "!default";\n.x { v: $a; }', '.x {\n  v: "!default";\n}\n'],
    ['"!global"', '$a: 1;\n$a: "!global";\n.x { v: $a; }', '.x {\n  v: "!global";\n}\n'],
    ['"!global" with no outer binding', '.r { $b: "!global"; v: $b; }', '.r {\n  v: "!global";\n}\n'],
    ['"!global" followed by !global', '$a: 1;\n$a: \'!global\' !global;\n.x { v: $a; }', '.x {\n  v: \'!global\';\n}\n']
  ])('%s', async (_label, source, css) => {
    expect(await compile(source, '.scss')).toBe(css);
  });
});

/*
 * R6's nearest existing binding is lexical: modern bodies are hermetic, so a
 * mixin or function reaches its caller's variables in legacy caller-scope mode
 * only (owner 2026-11-30). A `!global` / `:=` with no binding in its definition
 * scope is an unbound assignment, whatever the caller holds.
 */
describe('a reassignment in a body never writes its caller\'s local', () => {
  it.each([
    ['.scss mixin', '@mixin m { $b: 2 !global; }\n.x { $b: 1; @include m; v: $b; }', '.scss'],
    ['.scss function', '@function f() { $b: 2 !global; @return 0; }\n.x { $b: 1; w: f(); v: $b; }', '.scss'],
    ['.jess mixin', 'm() { $b := 2; }\n.x { $b: 1; $ > m(); v: $b; }', '.jess']
  ] as const)('%s', async (_label, source, extension) => {
    await expect(compile(source, extension)).rejects.toMatchObject({ code: 'resolve/name-not-found' });
  });

  it('writes the global and leaves the caller\'s local alone', async () => {
    expect(await compile('$b: 0;\n@mixin m { $b: 2 !global; }\n.x { $b: 1; @include m; v: $b; }\n.y { v: $b; }', '.scss'))
      .toBe('.x {\n  v: 1;\n}\n.y {\n  v: 2;\n}\n');
  });
});

/*
 * A value lambda's body runs once per call. Whether a declaration's value is a
 * ruleset is decided on the value the emit resolved, so nothing runs a body
 * to ask, also through an argument or a parameter default.
 */
describe('a lambda called in a declaration runs its body once', () => {
  it.each([
    ['.jess, a write the result does not read', '$a: 0;\n$inc: @{ $a := $($a + 1); result: 0; };\n.x { p: $inc(); }\n.y { v: $a; }', '.jess', '.x {\n  p: 0;\n}\n.y {\n  v: 1;\n}\n'],
    ['.jess, two calls', '$a: 0;\n$f: @() > { $a := $($a + 1); result: $a; };\n.x { p: $f(); q: $f(); }', '.jess', '.x {\n  p: 1;\n  q: 2;\n}\n'],
    ['.scss, two calls', '$a: 0;\n@function f() { $a: $a + 1 !global; @return $a; }\n.x { p: f(); q: f(); }', '.scss', '.x {\n  p: 1;\n  q: 2;\n}\n'],
    ['.jess, a call as another call\'s argument', '$a: 0;\n$inc: @() > { $a := $($a + 1); result: $a; };\n$id: @($x) > { result: $x; };\n.x { p: $id($inc()); }\n.y { v: $a; }', '.jess', '.x {\n  p: 1;\n}\n.y {\n  v: 1;\n}\n'],
    ['.jess, a call as a parameter default', '$a: 0;\n$inc: @() > { $a := $($a + 1); result: $a; };\n$d: @($x: $inc()) > { result: $x; };\n.x { p: $d(); }\n.y { v: $a; }', '.jess', '.x {\n  p: 1;\n}\n.y {\n  v: 1;\n}\n'],
    ['.jess, a ruleset local reassigned to a value', '$f: @() > { $r: @{ b: 1; }; $r := 2; result: $r; };\n.x { p: $f(); }', '.jess', '.x {\n  p: 2;\n}\n']
  ] as const)('%s', async (_label, source, extension, css) => {
    expect(await compile(source, extension)).toBe(css);
  });
});

/* A ruleset written as a declaration's value fails the compile at the declaration (P37). */
describe('a ruleset a declaration value resolves to is an error at the declaration', () => {
  it.each([
    ['a lambda result', '$f: @() > { $r: @{ b: 1; }; result: $r; };\n.x { p: $f(); }'],
    ['a lambda result written by ::=', '$f: @() > { $r ::= @{ b: 1; }; result: $r; };\n.x { p: $f(); }'],
    ['a lambda result written by ::= in a $if', '$f: @() > { $if (true) { $r ::= @{ b: 1; }; } result: $r; };\n.x { p: $f(); }'],
    ['a lambda result written by :=', '$r: 0;\n$f: @() > { $r := @{ b: 1; }; result: $r; };\n.x { p: $f(); }'],
    ['a member of a call', '$f: @{ $k: @{ b: 1; }; };\n.x { p: $f().k; }']
  ])('%s', async (_label, source) => {
    const line = source.split('\n').length;
    await expect(compile(source, '.jess')).rejects.toMatchObject({ code: 'eval/ruleset-on-property', line, column: 6 });
  });
});

describe('a space-list accumulator in a loop keeps every item', () => {
  it.each([
    ['!global', '$a: 0;\n@each $i in 1, 2, 3 { $a: $a $i !global; }\n.x { v: $a; }'],
    ['a plain $a: in the loop', '$a: 0;\n@each $i in 1, 2, 3 { $a: $a $i; }\n.x { v: $a; }']
  ])('%s', async (_label, source) => {
    expect(await compile(source, '.scss')).toBe('.x {\n  v: 0 1 2 3;\n}\n');
  });
});
