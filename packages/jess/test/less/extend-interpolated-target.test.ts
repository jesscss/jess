/**
 * An extend target that holds a variable (`:extend(.q@{v})`, `@extend .q#{$v}`) is read
 * where the extend is written, once for each run of its body, and then behaves as the same
 * target written out (EXTEND-SEMANTICS §10).
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

const dir = mkdtempSync(join(tmpdir(), 'jess-extend-target-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
for (const [name, source] of [
  ['ext.less', '.a { &:extend(.q@{v}); p: 1 } .r:extend(.q@{v}) {}'],
  ['own.less', '@v: b; .a { &:extend(.q@{v}); p: 1 }'],
  ['target.less', '.qb { x: y }'],
  ['bad.less', '.a { &:extend(.q@{v}); }'],
  ['_ext.scss', '$v: b; .a { @extend .q#{$v}; p: 1 }']
] as const) {
  writeFileSync(join(dir, name), source);
}

type Dialect = 'less' | 'scss';

const render = (source: string, dialect: Dialect, collapseNesting: boolean): Promise<string> =>
  new Compiler({ output: { collapseNesting } })
    .renderString(source, { filePath: join(dir, `entry.${dialect}`), extension: `.${dialect}` })
    .then(css => css.replace(/\s+/g, ' ').trim());

/** [what, source, nested output, flat output when it differs], with white space collapsed. */
type Row = [string, string, string, string?];

const b = '.qb { x: y } ';
const bc = '.qb { x: y } .qc { w: 1 } ';
const extended = '.qb, .a { x: y; }';

const less: Row[] = [
  ['on a selector', `@v: b; ${b}.a:extend(.q@{v}) {}`, extended],
  ['in a body', `@v: b; ${b}.a { &:extend(.q@{v}); }`, extended],
  ['`all`', '@v: b; .qb .k { x: y } .a:extend(.q@{v} all) {} .c { &:extend(.q@{v} all); }', ':is(.qb, .a, .c) .k { x: y; }'],
  ['in a list', `@v: b; ${bc}.a:extend(.qc, .q@{v}) {}`, '.qb, .a { x: y; } .qc, .a { w: 1; }'],
  ['two variables', `@v: b; @w: c; ${bc}.a:extend(.q@{v}, .q@{w}) {}`, '.qb, .a { x: y; } .qc, .a { w: 1; }'],
  ['an element', `@v: b; qb { x: y } .a:extend(q@{v}) {}`, 'qb, .a { x: y; }'],
  ['before its target', `@v: b; .a:extend(.q@{v}) {} ${b}`, extended],
  ['whole, a class', `@s: ~".qb"; ${b}.a:extend(@{s}) {}`, extended],
  ['whole, a list', `@s: selector(.qb, .qc); ${bc}.a:extend(@{s}) {} .c { &:extend(@{s}); }`, '.qb, .a, .c { x: y; } .qc, .a, .c { w: 1; }'],
  ['whole, a complex selector', '@s: selector(.p .qb); .p .qb { x: y } .a:extend(@{s}) {} .c { &:extend(@{s}); }', '.p .qb, .a, .c { x: y; }'],
  ['whole, a complex selector as text', '@s: ~".p .qb"; .p .qb { x: y } .a:extend(@{s}) {}', '.p .qb, .a { x: y; }'],
  ['whole, a compound as text', '@s: ~"i.qb"; i.qb { x: y } .a:extend(@{s}) {}', 'i.qb, .a { x: y; }'],
  ['a mixin parameter, per call', `${bc}.m(@v) { &:extend(.q@{v}); } .a { .m(b); } .c { .m(c); }`, '.qb, .a { x: y; } .qc, .c { w: 1; }'],
  ['a mixin called twice in one rule', `${bc}.m(@v) { &:extend(.q@{v}); } .a { .m(b); .m(c); }`, '.qb, .a { x: y; } .qc, .a { w: 1; }'],
  ['on a selector in a mixin', `${b}.m(@v) { .a:extend(.q@{v}) {} } .m(b);`, extended],
  ['a variable the mixin sets', `${b}.m(@n) { @v: @n; &:extend(.q@{v}); } .a { .m(b); }`, extended],
  ['a rule in a mixin', `.m(@v) { .w { &:extend(.q@{v}); } } ${b}.m(b);`, '.qb, .w { x: y; }'],
  ['a loop', `${bc}each(b c, { .a-@{value} { &:extend(.q@{value}); } });`, '.qb, .a-b { x: y; } .qc, .a-c { w: 1; }'],
  ['on a selector in a loop', `${bc}each(b c, { .a-@{value}:extend(.q@{value}) {} });`, '.qb, .a-b { x: y; } .qc, .a-c { w: 1; }'],
  ['a detached ruleset', `@v: b; @r: { &:extend(.q@{v}); }; ${b}.a { @r(); }`, extended],
  ['a block in a mixin reads its own scope', `@v: b; .m(@v, @r) { @r(); } ${bc}.a { .m(c, { &:extend(.q@{v}); }); }`, '.qb, .a { x: y; } .qc { w: 1; }'],
  ['a mixin called in an at-rule', '.m(@v) { .a { &:extend(.q@{v}); } } @media print { .qb { x: y } .m(b); }', '@media print { .qb, .a { x: y; } }'],
  [
    'an at-rule block in a rule',
    '@v: b; .a { @media print { .qb { x: y } &:extend(.q@{v} all); } }',
    '.a { @media print { .qb, .a { x: y; } } }',
    '@media print { .a :is(.qb, .a) { x: y; } }'
  ],
  ['a recursive mixin', `${bc}.m(@l, @i: 1) when (@i <= length(@l)) { .a@{i} { @v: extract(@l, @i); &:extend(.q@{v}); } .m(@l, @i + 1); } .m(b c);`, '.qb, .a1 { x: y; } .qc, .a2 { w: 1; }'],
  [
    'set by a called mixin, in an at-rule a hoisted rule is in',
    '.d { p: 1; @media print { .b { .s(); &:extend(.@{v}); } } } .s() { @v: d; } .c:extend(.d all) {}',
    '.d, .c { p: 1; }'
  ],
  ['a variable set later, at the root', `${b}.a:extend(.q@{v}) {} @v: b;`, extended],
  ['a variable a called mixin sets', `${b}.s() { @v: b; } .a { .s(); &:extend(.q@{v}); }`, extended],
  ['a property of the body', `${b}.a { p: b; @v: $p; &:extend(.q@{v}); }`, '.qb, .a { x: y; } .a { p: b; }'],
  ['before others, set by a called mixin', `${b}.s() { @v: b; } .a { .s(); &:extend(.q@{v}, .qc); } .c { .s(); &:extend(.qb); }`, '.qb, .c, .a { x: y; }'],
  ['a variable set later, in the body', `@v: c; ${bc}.a { &:extend(.q@{v}); @v: b; }`, '.qb, .a { x: y; } .qc { w: 1; }'],
  ['on a selector, not the body\'s variable', `@v: b; ${bc}.a:extend(.q@{v}) { @v: c; }`, '.qb, .a { x: y; } .qc { w: 1; }'],
  ['an imported target', '@v: b; @import "target.less"; .a:extend(.q@{v}) {}', extended],
  ['an imported extend', `@v: b; ${b}@import "ext.less";`, '.qb, .a, .r { x: y; } .a { p: 1; }'],
  ['an imported extend and variable', `${b}@import "own.less";`, '.qb, .a { x: y; } .a { p: 1; }'],
  ['a (reference) target, from a mixin', '@import (reference) "target.less"; .m(@v) { &:extend(.q@{v}); } .a { .m(b); }', '.a { x: y; }'],
  [
    'an extend imported in a rule',
    `@v: b; ${b}.w { @import "ext.less"; }`,
    '.qb, .w .a, .w .r { x: y; } .w { .a { p: 1; } }',
    '.qb, .w .a, .w .r { x: y; } .w .a { p: 1; }'
  ],
  ['a target that matches nothing', `@v: z; ${b}.a:extend(.q@{v}) {}`, '.qb { x: y; }'],
  ['an undefined name in a rule that never runs', `${b}.a when (false) { &:extend(.q@{v}); }`, '.qb { x: y; }']
];

const scss: Row[] = [
  ['`@extend`', `$v: b; ${b}.a { @extend .q#{$v}; }`, extended],
  ['in a list', `$v: b; ${bc}.a { @extend .qc, .q#{$v}; }`, '.qb, .a { x: y; } .qc, .a { w: 1; }'],
  ['a placeholder', '$v: b; %qb { x: y } .a { @extend %q#{$v}; }', '.a { x: y; }'],
  ['whole, a class', `$s: ".qb"; ${b}.a { @extend #{$s}; }`, extended],
  ['whole, a complex selector', '$s: ".p .qb"; .p .qb { x: y } .a { @extend #{$s}; }', '.p .qb, .a { x: y; }'],
  ['a mixin parameter, per call', `${bc}@mixin m($v) { @extend .q#{$v}; } .a { @include m(b); @include m(c); }`, '.qb, .a { x: y; } .qc, .a { w: 1; }'],
  ['a placeholder, from a mixin', '%qb { x: y } @mixin m($v) { @extend %q#{$v}; } .a { @include m(b); }', '.a { x: y; }'],
  ['a variable the mixin sets', `${b}@mixin m($n) { $s: ".q#{$n}"; @extend #{$s}; } .a { @include m(b); }`, extended],
  ['a variable the rule sets', `${b}.a { $v: b; @extend .q#{$v}; }`, extended],
  ['a list, with a variable the rule sets', `${bc}.a { $v: b; @extend .qc, .q#{$v}; }`, '.qb, .a { x: y; } .qc, .a { w: 1; }'],
  ['a loop', `${bc}@each $v in b, c { .a-#{$v} { @extend .q#{$v}; } }`, '.qb, .a-b { x: y; } .qc, .a-c { w: 1; }'],
  [
    'a responsive grid, where each size also extends the base container',
    '$sizes: ("": 0, "-sm": 576px, "-md": 768px); $widths: ("-sm": 540px, "-md": 720px); @mixin make { width: 100%; } '
    + '@if true { .container, .container-fluid { @include make; } @each $size, $width in $widths { .container#{$size} { @extend .container-fluid; } '
    + '@media (min-width: map-get($sizes, $size)) { %responsive#{$size} { max-width: $width; } $more: true; '
    + '@each $name, $_ in $sizes { @if $more { .container#{$name} { @extend %responsive#{$size}; } @if $name == $size { $more: false; } } } } } }',
    '.container, .container-fluid, .container-sm, .container-md { width: 100%; } @media (min-width: 576px) { .container, .container-sm { max-width: 540px; } } '
    + '@media (min-width: 768px) { .container, .container-sm, .container-md { max-width: 720px; } }'
  ],
  [
    '`@while`, with a variable the rule sets',
    '.q1 { x: 1 } .q2 { x: 2 } $i: 1; @while $i < 3 { .a#{$i} { $v: $i; t: $v; @extend .q#{$v}; } $i: $i + 1; }',
    '.q1, .a1 { x: 1; } .q2, .a2 { x: 2; } .a1 { t: 1; } .a2 { t: 2; }'
  ],
  [
    '`@while`, where each pass writes a rule extends target',
    '.q1 { x: 1 } .q2 { x: 2 } $i: 1; @while $i < 3 { .q#{$i} { t: $i; } .a#{$i} { $v: $i; @extend .q#{$v}; } $i: $i + 1; }',
    '.q1, .a1 { x: 1; } .q2, .a2 { x: 2; } .q1, .a1 { t: 1; } .q2, .a2 { t: 2; }'
  ],
  [
    '`@while`, three passes, whole',
    '.q1 { x: 1 } .q2 { x: 2 } .q3 { x: 3 } $i: 1; @while $i < 4 { .a#{$i} { $s: ".q#{$i}"; @extend #{$s}; } $i: $i + 1; }',
    '.q1, .a1 { x: 1; } .q2, .a2 { x: 2; } .q3, .a3 { x: 3; }'
  ],
  [
    '`@while` in a mixin',
    '.q1 { x: 1 } .q2 { x: 2 } @mixin m($n) { $i: 1; @while $i < $n { .a#{$i} { $v: $i; t: $v; @extend .q#{$v}; } $i: $i + 1; } } @include m(3);',
    '.q1, .a1 { x: 1; } .q2, .a2 { x: 2; } .a1 { t: 1; } .a2 { t: 2; }'
  ],
  [
    '`@while` in `@while`, under `@if`',
    '.q1 { x: 1 } .q2 { x: 2 } $i: 1; @while $i < 3 { $j: 1; @while $j < 3 { @if $j > 0 { .a#{$i}#{$j} { $v: $j; @extend .q#{$v}; } } $j: $j + 1; } $i: $i + 1; }',
    '.q1, .a11, .a21 { x: 1; } .q2, .a12, .a22 { x: 2; }'
  ],
  [
    '`@while`, with an import in the rule',
    `${bc}$i: 1; @while $i < 3 { .a#{$i} { @import "ext"; @extend .qc; } $i: $i + 1; }`,
    '.qb, .a1 .a, .a2 .a { x: y; } .qc, .a1, .a2 { w: 1; } .a1 { .a { p: 1; } } .a2 { .a { p: 1; } }',
    '.qb, .a1 .a, .a2 .a { x: y; } .qc, .a1, .a2 { w: 1; } .a1 .a { p: 1; } .a2 .a { p: 1; }'
  ],
  [
    '`@while`, with an import in the rule and no extend around it',
    '.qb { x: y } $i: 1; @while $i < 3 { .a#{$i} { @import "ext"; } $i: $i + 1; }',
    '.qb, .a1 .a, .a2 .a { x: y; } .a1 { .a { p: 1; } } .a2 { .a { p: 1; } }',
    '.qb, .a1 .a, .a2 .a { x: y; } .a1 .a { p: 1; } .a2 .a { p: 1; }'
  ],
  [
    'no variable, placed by a mixin in `@media`',
    '@mixin x { @extend .qb !optional; } .d { c: 1; @media print { .b { @include x; } } } .qb { o: 1; } .c { @extend .d; }',
    '.d, .c { c: 1; } .qb { o: 1; }'
  ],
  ['a variable set later, at the root', `${bc}$v: b; .a { @extend .q#{$v}; } $v: c;`, '.qb, .a { x: y; } .qc { w: 1; }'],
  ['a variable set later, in the body', `${bc}$v: b; .a { @extend .q#{$v}; $v: c; }`, '.qb, .a { x: y; } .qc { w: 1; }'],
  ['an imported extend', `${b}@import "ext";`, '.qb, .a { x: y; } .a { p: 1; }'],
  ['`!optional`, matching nothing', `$v: z; ${b}.a { @extend .q#{$v} !optional; }`, '.qb { x: y; }']
];

describe('an extend target that holds a variable', () => {
  describe.each<[Dialect, Row[]]>([['less', less], ['scss', scss]])('%s', (dialect, rows) => {
    it.each(rows)('%s', async (_, source, nested, flat) => {
      expect(await render(source, dialect, false)).toBe(nested);
      expect(await render(source, dialect, true)).toBe(flat ?? nested);
    });
  });

  it.each<[string, string, Dialect, string, number]>([
    ['an undefined name, on a selector', '.a:extend(.q@{v}) {}', 'less', 'resolve/name-not-found', 13],
    ['an undefined name, in a body', '.a { &:extend(.q@{v}); }', 'less', 'resolve/name-not-found', 17],
    ['an undefined name, in a mixin', '.m() { &:extend(.q@{v}); } .a { .m(); }', 'less', 'resolve/name-not-found', 19],
    ['an undefined name, in an import', '@import "bad.less";', 'less', 'resolve/name-not-found', 17],
    ['a variable that holds a mixin call', '.mm() { a: b } @v: .mm(); .a:extend(.q@{v}) {}', 'less', 'eval/uncalled-mixin-reference', 39]
  ])('reports %s', async (_, source, dialect, code, column) => {
    for (const collapseNesting of [false, true]) {
      await expect(render(source, dialect, collapseNesting)).rejects.toMatchObject({ code, line: 1, column });
    }
  });

  it('reports an undefined name in `.scss`', async () => {
    for (const collapseNesting of [false, true]) {
      await expect(render('.a { @extend .q#{$v}; }', 'scss', collapseNesting)).rejects.toMatchObject({ code: 'resolve/name-not-found' });
    }
  });

  /* KNOWN GAP: the SCSS parser records no position for a declaration, so an outer one, which reads before the body runs, wins. */
  it.fails('reads the rule\'s own `$v` set before the extend over an outer one', async () => {
    expect(await render(`$v: c; ${bc}.a { $v: b; @extend .q#{$v}; }`, 'scss', false)).toBe('.qb, .a { x: y; } .qc { w: 1; }');
  });

  /* KNOWN GAP: as `t: $v` there reads `c` too, the last value the body gives it. */
  it.fails('reads the rule\'s own `$v` as set before the extend, not after', async () => {
    expect(await render(`${bc}.a { $v: b; @extend .q#{$v}; $v: c; }`, 'scss', false)).toBe('.qb, .a { x: y; } .qc { w: 1; }');
  });

  /* KNOWN GAP: flat output writes a nested rule when its parent's body is done, so every pass reads the last `$i` (PINNED-DEFECTS-AUDIT DF28). */
  it.fails('reads each pass of a `@while` nested in a rule, in flat output', async () => {
    const source = '.q1 { x: 1 } .q2 { x: 2 } .w { $i: 1; @while $i < 3 { .a#{$i} { @extend .q#{$i}; } $i: $i + 1; } }';
    expect(await render(source, 'scss', true)).toBe('.q1, .w .a1 { x: 1; } .q2, .w .a2 { x: 2; }');
  });

  /* KNOWN GAP: escaped text is one selector, commas included, as it is in a rule's selector (ledgers O8, X7). */
  it.fails('reads a list held as text', async () => {
    expect(await render(`@s: ~".qb, .qc"; ${bc}.a:extend(@{s}) {}`, 'less', false)).toBe('.qb, .a { x: y; } .qc, .a { w: 1; }');
  });
});
