/**
 * Nested output (`collapseNesting: false`) writes a rule an extend raises out of its parent,
 * and a block an exact extender gets of its own, at its source position: the enclosing
 * blocks close before it and open again for what follows it (ledger C10; EXTEND-SEMANTICS
 * §7a, §7b). So the same declaration wins as in flat output.
 */
import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/** [source, nested output, flat output], with white space collapsed. */
type Row = [string, string, string];

const raised: Row[] = [
  [
    '.nav { .item { color: red; } .active { color: blue; } } .tab:extend(.nav .item) {}',
    '.nav .item, .tab { color: red; } .nav { .active { color: blue; } }',
    '.nav .item, .tab { color: red; } .nav .active { color: blue; }'
  ],
  [
    '.nav { .item { color: red; } } .tab:extend(.nav .item) {}',
    '.nav .item, .tab { color: red; }',
    '.nav .item, .tab { color: red; }'
  ],
  [
    '.card { .title { color: blue; } color: red; } .head { &:extend(.card, .card .title); }',
    '.card .title, .head { color: blue; } .card, .head { color: red; }',
    '.card .title, .head { color: blue; } .card, .head { color: red; }'
  ],
  [
    '.d { .c { p: 1; &:extend(.d); } p: 2; } .b:extend(.d .c) {}',
    '.d .c, .b { p: 1; } .d, .d .c, .b { p: 2; }',
    '.d .c, .b { p: 1; } .d, .d .c, .b { p: 2; }'
  ],
  [
    '.a { x: 1; .b { p: 1; } .c { p: 2; } .b { p: 3; } y: 2; } .t:extend(.a .b) {}',
    '.a { x: 1; } .a .b, .t { p: 1; } .a { .c { p: 2; } } .a .b, .t { p: 3; } .a { y: 2; }',
    '.a { x: 1; } .a .b, .t { p: 1; } .a .c { p: 2; } .a .b, .t { p: 3; } .a { y: 2; }'
  ],
  [
    '.a { .b { .c { p: 1; } .d { p: 2; } } .e { p: 3; } } .t:extend(.a .b .c) {}',
    '.a .b .c, .t { p: 1; } .a { .b { .d { p: 2; } } .e { p: 3; } }',
    '.a .b .c, .t { p: 1; } .a .b .d { p: 2; } .a .e { p: 3; }'
  ],
  [
    '.a { .b { .c { p: 1; } .d { p: 2; } } .e { p: 3; } } .t:extend(.b .c all) {}',
    '.a { .b .c, .t { p: 1; } .b { .d { p: 2; } } .e { p: 3; } }',
    '.a .b .c, .a .t { p: 1; } .a .b .d { p: 2; } .a .e { p: 3; }'
  ],
  [
    '.a { @media print { .b { p: 1; } .c { p: 2; } } .d { p: 3; } } .t:extend(.a .b) {}',
    '@media print { .a .b, .t { p: 1; } } .a { @media print { .c { p: 2; } } .d { p: 3; } }',
    '@media print { .a .b, .t { p: 1; } .a .c { p: 2; } } .a .d { p: 3; }'
  ],
  [
    '.a { @layer n { .b { p: 1; } .c { p: 2; } } } .t:extend(.a .b) {}',
    '@layer n { .a .b, .t { p: 1; } } .a { @layer n { .c { p: 2; } } }',
    '@layer n { .a .b, .t { p: 1; } .a .c { p: 2; } }'
  ],
  [
    '.m() { .item { p: 1; } .active { p: 2; } } .nav { .m(); } .tab:extend(.nav .item) {}',
    '.nav .item, .tab { p: 1; } .nav { .active { p: 2; } }',
    '.nav .item, .tab { p: 1; } .nav .active { p: 2; }'
  ],
  [
    '.nav { each(a b, { .i-@{value} { p: @value; } }); .z { p: 3; } } .tab:extend(.nav .i-a) {}',
    '.nav .i-a, .tab { p: a; } .nav { .i-b { p: b; } .z { p: 3; } }',
    '.nav .i-a, .tab { p: a; } .nav .i-b { p: b; } .nav .z { p: 3; }'
  ],
  [
    '@d: { .item { p: 1; } .active { p: 2; } }; .nav { @d(); } .tab:extend(.nav .item) {}',
    '.nav .item, .tab { p: 1; } .nav { .active { p: 2; } }',
    '.nav .item, .tab { p: 1; } .nav .active { p: 2; }'
  ],
  [
    '.nav { .item { p: 1; } .active { p: 2; } } .m() { .tab:extend(.nav .item) {} } .m();',
    '.nav .item, .tab { p: 1; } .nav { .active { p: 2; } }',
    '.nav .item, .tab { p: 1; } .nav .active { p: 2; }'
  ],
  [
    '.m() { .t { p: 1; .k { p: 2; } } .u { p: 3; } } .a { x: 1; @media print { .m(); } y: 2; } .q:extend(.a .t) {} .r:extend(.a .k all) {}',
    '.a { x: 1; @media print { .t { p: 1; .k { p: 2; } } } } @media print { .q { p: 1; } } .a { @media print { .u { p: 3; } } y: 2; }',
    '.a { x: 1; } @media print { .a .t, .q { p: 1; } .a .t .k { p: 2; } .a .u { p: 3; } } .a { y: 2; }'
  ]
];

const split: Row[] = [
  [
    '.link:extend(.btn) {} .btn { &:hover { a: 1; } color: red; .icon { color: blue; &:extend(.link); } }',
    '.btn { &:hover { a: 1; } color: red; } .link { color: red; } .btn .icon { color: red; } .btn { .icon { color: blue; } }',
    '.btn:hover { a: 1; } .btn, .link, .btn .icon { color: red; } .btn .icon { color: blue; }'
  ],
  [
    '.btn { color: red; .icon { color: blue; &:extend(.btn); } }',
    '.btn .icon { color: red; } .btn { color: red; .icon { color: blue; } }',
    '.btn, .btn .icon { color: red; } .btn .icon { color: blue; }'
  ],
  [
    '.btn { .a { p: 1; } p: 2; .b { p: 3; } p: 4; } .link:extend(.btn) {}',
    '.btn { .a { p: 1; } p: 2; .b { p: 3; } p: 4; } .link { p: 2; p: 4; }',
    '.btn .a { p: 1; } .btn, .link { p: 2; } .btn .b { p: 3; } .btn, .link { p: 4; }'
  ],
  [
    '.btn { .a { p: 1; } p: 2; .b { p: 3; &:extend(.btn); } p: 4; } .link:extend(.btn) {}',
    '.btn { .a { p: 1; } p: 2; } .btn .b { p: 2; } .link { p: 2; } .btn { .b { p: 3; } p: 4; } .btn .b { p: 4; } .link { p: 4; }',
    '.btn .a { p: 1; } .btn, .btn .b, .link { p: 2; } .btn .b { p: 3; } .btn, .btn .b, .link { p: 4; }'
  ],
  [
    '.w { .btn { color: red; .icon { color: blue; } } } .p .q .r:extend(.w .btn) {}',
    '.p .q .r { color: red; } .w { .btn { color: red; .icon { color: blue; } } }',
    '.w .btn, .p .q .r { color: red; } .w .btn .icon { color: blue; }'
  ],
  [
    '.o { .a { .b { .c { x: 1; .k { y: 1; } } } } } .y .z:extend(.a .b all) {} .x:extend(.o .a .b .c) {}',
    '.o { .a .b, :is(.y .z) { .c { x: 1; .k { y: 1; } } } } .x { x: 1; }',
    '.o .a .b .c, .o :is(.y .z) .c, .x { x: 1; } .o .a .b .c .k, .o :is(.y .z) .c .k { y: 1; }'
  ],
  [
    '.t { p: 1; .k { p: 2; } @media print { .c { p: 3; } } p: 4; } .x:extend(.t) {} .y:extend(.t .c) {}',
    '.t { p: 1; .k { p: 2; } } .x { p: 1; } @media print { .t .c, .y { p: 3; } } .t { p: 4; } .x { p: 4; }',
    '.t, .x { p: 1; } .t .k { p: 2; } @media print { .t .c, .y { p: 3; } } .t, .x { p: 4; }'
  ]
];

/** A split stands in the blocks and at-rules its rule does: not in a child that follows it, and not in an at-rule the child alone is in. */
const splitPlace: Row[] = [
  [
    '.card { &:hover { o: 1; } color: red; .body { .item { .icon { w: 1; } } } } .side .panel:extend(.card) {} .glyph:extend(.item .icon all) {}',
    '.card { &:hover { o: 1; } color: red; } .side .panel { color: red; } .card { .body { .item .icon, .glyph { w: 1; } } }',
    '.card:hover { o: 1; } .card, .side .panel { color: red; } .card .body .item .icon, .card .body .glyph { w: 1; }'
  ],
  [
    '.card { &:hover { o: 1; } color: red; .body { .item { .icon { w: 1; } } } } .side .panel:extend(.card) {} .m() { .glyph:extend(.item .icon all) {} } .m();',
    '.card { &:hover { o: 1; } color: red; } .side .panel { color: red; } .card { .body { .item .icon, .glyph { w: 1; } } }',
    '.card:hover { o: 1; } .card, .side .panel { color: red; } .card .body .item .icon, .card .body .glyph { w: 1; }'
  ],
  [
    '.card { &:hover { o: 1; } color: red; .body { .item { .icon { w: 1; } } } } .m() { .side .panel:extend(.card) {} } .m(); .glyph:extend(.item .icon all) {}',
    '.card { &:hover { o: 1; } color: red; } .side .panel { color: red; } .card { .body { .item .icon, .glyph { w: 1; } } }',
    '.card:hover { o: 1; } .card, .side .panel { color: red; } .card .body .item .icon, .card .body .glyph { w: 1; }'
  ],
  [
    '.nav { .item { color: red; @layer { pad: 1; .icon { p: 1; } } } .link { &:extend(.nav .item); } } .menu:extend(.nav .item) {}',
    '.nav { .item { color: red; } .link { color: red; } } .menu { color: red; } @layer { .nav { .item { pad: 1; .icon { p: 1; } } .link { pad: 1; } } .menu { pad: 1; } }',
    '.nav .item, .nav .link, .menu { color: red; } @layer { .nav .item, .nav .link, .menu { pad: 1; } .nav .item .icon { p: 1; } }'
  ],
  [
    '.a { x: 1; .b { x: 1; @layer { y: 1; .c { z: 1; } } } } .a:extend(.a .b) {} .q:extend(.a) {}',
    '.a { x: 1; } .q { x: 1; } .a { .b { x: 1; } & { x: 1; } } .q { x: 1; } @layer { .a { .b { y: 1; .c { z: 1; } } & { y: 1; } } .q { y: 1; } }',
    '.a, .q { x: 1; } .a .b, .a, .q { x: 1; } @layer { .a .b, .a, .q { y: 1; } .a .b .c { z: 1; } }'
  ],
  [
    '.btn { &:hover { a: 1; } color: red; @media (min-width: 1px) { &.lg { color: blue; } } } .my .link:extend(.btn) {}',
    '.btn { &:hover { a: 1; } color: red; } .my .link { color: red; } .btn { @media (min-width: 1px) { &.lg { color: blue; } } }',
    '.btn:hover { a: 1; } .btn, .my .link { color: red; } @media (min-width: 1px) { .btn.lg { color: blue; } }'
  ],
  [
    '.btn { &:hover { a: 1; } color: red; @supports (display: grid) { &.lg { color: blue; } } } .my .link:extend(.btn) {}',
    '.btn { &:hover { a: 1; } color: red; } .my .link { color: red; } .btn { @supports (display: grid) { &.lg { color: blue; } } }',
    '.btn:hover { a: 1; } .btn, .my .link { color: red; } @supports (display: grid) { .btn.lg { color: blue; } }'
  ],
  [
    '.btn { &:hover { a: 1; } color: red; @container (min-width: 1px) { &.lg { color: blue; } } } .my .link:extend(.btn) {}',
    '.btn { &:hover { a: 1; } color: red; } .my .link { color: red; } .btn { @container (min-width: 1px) { &.lg { color: blue; } } }',
    '.btn:hover { a: 1; } .btn, .my .link { color: red; } @container (min-width: 1px) { .btn.lg { color: blue; } }'
  ],
  [
    '.btn { &:hover { a: 1; } color: red; @layer x { &.lg { color: blue; } } } .my .link:extend(.btn) {}',
    '.btn { &:hover { a: 1; } color: red; } .my .link { color: red; } .btn { @layer x { &.lg { color: blue; } } }',
    '.btn:hover { a: 1; } .btn, .my .link { color: red; } @layer x { .btn.lg { color: blue; } }'
  ],
  [
    '.btn { &:hover { a: 1; } color: red; @media print { @supports (display: grid) { &.lg { color: blue; } } } } .my .link:extend(.btn) {}',
    '.btn { &:hover { a: 1; } color: red; } .my .link { color: red; } .btn { @media print { @supports (display: grid) { &.lg { color: blue; } } } }',
    '.btn:hover { a: 1; } .btn, .my .link { color: red; } @media print { @supports (display: grid) { .btn.lg { color: blue; } } }'
  ],
  [
    '.m() { .btn { &:hover { a: 1; } color: red; @media print { &.lg { color: blue; } } } } .m(); .my .link:extend(.btn) {}',
    '.btn { &:hover { a: 1; } color: red; } .my .link { color: red; } .btn { @media print { &.lg { color: blue; } } }',
    '.btn:hover { a: 1; } .btn, .my .link { color: red; } @media print { .btn.lg { color: blue; } }'
  ],
  [
    '.w { @media print { .btn { &:hover { a: 1; } color: red; @supports (display: grid) { b: 2; &.lg { color: blue; } } } } } .x .y .z:extend(.w .btn) {}',
    '.w { @media print { .btn { &:hover { a: 1; } color: red; @supports (display: grid) { b: 2; } } } } @media print { .x .y .z { color: red; @supports (display: grid) { b: 2; } } } .w { @media print { .btn { @supports (display: grid) { &.lg { color: blue; } } } } }',
    '@media print { .w .btn:hover { a: 1; } .w .btn, .x .y .z { color: red; } @supports (display: grid) { .w .btn, .x .y .z { b: 2; } .w .btn.lg { color: blue; } } }'
  ]
];

/* Each anonymous `@layer` block is a layer of its own, so it is written once, its rules opened inside it. */
const anonymousLayer: Row[] = [
  [
    '.a { @layer { .b { p: 1; } .c { p: 2; } } } .t:extend(.a .b) {}',
    '@layer { .a .b, .t { p: 1; } .a { .c { p: 2; } } }',
    '@layer { .a .b, .t { p: 1; } .a .c { p: 2; } }'
  ],
  [
    '.a { x: 1; @layer { .b.z { p: 1; } .c { p: 2; } q: 1; } y: 2; } .t:extend(.a .b.z) {}',
    '.a { x: 1; } @layer { .a .b.z, .t { p: 1; } .a { .c { p: 2; } q: 1; } } .a { y: 2; }',
    '.a { x: 1; } @layer { .a { q: 1; } .a .b.z, .t { p: 1; } .a .c { p: 2; } } .a { y: 2; }'
  ],
  [
    '.a { @media print { .d { @layer { .b { p: 1; } .c { p: 2; } } } } } .t:extend(.a .d .b) {}',
    '@media print { @layer { .a .d .b, .t { p: 1; } .a { .d { .c { p: 2; } } } } }',
    '@media print { @layer { .a .d .b, .t { p: 1; } .a .d .c { p: 2; } } }'
  ],
  [
    '.m() { .b { p: 1; } .c { p: 2; } } .a { @layer { .m(); } z: 1; } .n() { .t:extend(.a .b) {} } .n();',
    '@layer { .a .b, .t { p: 1; } .a { .c { p: 2; } } } .a { z: 1; }',
    '@layer { .a .b, .t { p: 1; } .a .c { p: 2; } } .a { z: 1; }'
  ],
  [
    '.a { @layer { .k { p: 1; } p: 2; } } .t:extend(.a) {}',
    '@layer { .a { .k { p: 1; } p: 2; } .t { p: 2; } }',
    '@layer { .a, .t { p: 2; } .a .k { p: 1; } }'
  ]
];

const render = (source: string, collapseNesting: boolean, compress = false, extension = '.less'): Promise<string> =>
  new Compiler({ output: { collapseNesting, compress } }).renderString(source, { filePath: `entry${extension}`, extension });

const oneLine = (css: string): string => css.replace(/\s+/g, ' ').trim();

describe('nested output writes a raised rule at its source position', () => {
  describe.each([['a raised rule', raised], ['a split', split], ['where a split stands', splitPlace], ['an anonymous @layer', anonymousLayer]] as const)('%s', (_name, rows) => {
    it.each(rows)('%s', async (source, nested, flat) => {
      expect(oneLine(await render(source, false))).toBe(nested);
      expect(oneLine(await render(source, true))).toBe(flat);
    });
  });

  it('.jess `$extend … !exact` splits off outside the at-rule of the child it follows', async () => {
    expect(oneLine(await render('.btn { &:hover { a: 1; } color: red; @media print { &.lg { color: blue; } } } .my .link { $extend .btn !exact; }', false, false, '.jess')))
      .toBe('.btn { &:hover { a: 1; } color: red; } .my .link { color: red; } .btn { @media print { &.lg { color: blue; } } }');
  });

  it('indents a block it opens again as the one it closed', async () => {
    expect(await render('.o { .a { .b { p: 1; } .c { p: 2; } } } .t:extend(.o .a .b) {}', false))
      .toBe('.o .a .b,\n.t {\n  p: 1;\n}\n.o {\n  .a {\n    .c {\n      p: 2;\n    }\n  }\n}\n');
  });

  it.each([
    [raised[4]![0], '.a{x:1}.a .b,.t{p:1}.a{.c{p:2}}.a .b,.t{p:3}.a{y:2}'],
    [split[3]![0], '.btn{.a{p:1}p:2}.btn .b{p:2}.link{p:2}.btn{.b{p:3}p:4}.btn .b{p:4}.link{p:4}'],
    ['.m() { .b { p: 1; } --q: 2; .c { p: 2; } } .a { .m(); --r: 3; } .t:extend(.a .b) {}', '.a .b,.t{p:1}.a{--q: 2;.c{p:2}--r: 3;}']
  ])('compressed: %s', async (source, expected) => {
    expect(await render(source, false, true)).toBe(expected);
  });

  it('a rule written twice from one interpolated selector stays closed when the second is empty', async () => {
    expect(oneLine(await render('@x: a; .q@{x} { p: 1; } .q@{x} { } .z { p: 2; }', false))).toBe('.qa { p: 1; } .z { p: 2; }');
  });

  it.each([
    [
      '@mixin m { .item { p: 1; .k { q: 1; } } .active { p: 2; } } .nav { @include m; p: 4; .x { @extend .nav; p: 3; } }',
      '.nav .item, .nav .x .item { p: 1; .k { q: 1; } } .nav .active, .nav .x .active { p: 2; } .nav, .nav .x { p: 4; } .nav .x { p: 3; }'
    ],
    [
      '.nav { .item { p: 1; } .active { p: 2; } p: 3; } .a .b { @extend .nav; } .c { @extend .active; }',
      '.nav .item, .a .b .item { p: 1; } .nav :is(.active, .c), .a .b :is(.active, .c) { p: 2; } .nav, .a .b { p: 3; }'
    ]
  ])('.scss @extend: %s', async (source, nested) => {
    expect(oneLine(await render(source, false, false, '.scss'))).toBe(nested);
  });
});
