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
    ['in a mixin, read after the include', '$a: 1;\n@mixin m { $a: 3 !global; }\n.y { @include m; }\n.x { v: $a; }', '.x {\n  v: 3;\n}\n']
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
