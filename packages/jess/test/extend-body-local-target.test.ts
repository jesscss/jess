import { describe, expect, it } from 'vitest';
import { Compiler } from '../src/index.js';

/*
 * An `:extend()` / `@extend` target may name a variable only the rule's body
 * has once it runs: declared in it, or set by a mixin it calls. These sheets are
 * valid, so they render. Whether the extend takes effect is not asserted here.
 */
describe.each([false, true])('an extend target that reads a variable of the running body (collapseNesting: %s)', (collapseNesting) => {
  it.each([
    ['scss', 'a rule\'s own variable', '.q { r: s; }\n.a { $v: q; @extend .#{$v}; x: y; }'],
    ['scss', 'an included mixin\'s own variable', '.q { r: s; }\n@mixin m() { $v: q; @extend .#{$v}; }\n.a { @include m(); x: y; }'],
    ['scss', 'a rule\'s own variable inside @each', '.q { r: s; }\n@each $n in a { .#{$n} { $v: q; @extend .#{$v}; x: y; } }'],
    ['scss', 'a rule\'s own variable inside @while', '.q { r: s; }\n$i: 0;\n@while $i < 1 { .a { $v: q; @extend .#{$v}; x: y; } $i: $i + 1; }'],
    ['scss', 'a rule\'s own variable, !optional', '.q { r: s; }\n.a { $v: q; @extend .#{$v} !optional; x: y; }'],
    ['less', 'a variable a called mixin sets', '.q { r: s; }\n.m() { @v: q; }\n.a { .m(); &:extend(.@{v}); x: y; }'],
    ['less', 'a rule\'s own variable', '.q { r: s; }\n.a { @v: q; &:extend(.@{v}); x: y; }'],
    ['less', 'a property read through a variable', '.q { r: s; }\n.a { prop: y; @v: $prop; &:extend(.@{v}); x: @v; }']
  ])('renders .%s: %s', async (language, _case, source) => {
    const result = await new Compiler({ output: { collapseNesting } }).renderToResult(
      { source, filePath: `entry.${language}`, extension: `.${language}` },
      { breakOnError: false }
    );

    expect(result.errors).toEqual([]);
    expect(result.css).toMatch(/\{\n {2}r: s;\n\}/);
    expect(result.css).toMatch(/\n\.a \{\n(?: {2}prop: y;\n)? {2}x: y;\n\}\n$/);
  });
});
