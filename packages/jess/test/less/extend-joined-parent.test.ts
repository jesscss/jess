/**
 * An extend that joins a compound (`button.btn` by `.btn`) reaches the rule's `&` children
 * too, in flat output as in nested (EXTEND-SEMANTICS §5).
 */
import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/** [source, nested output, flat output], with white space collapsed. */
type Row = [string, string, string];

/** A child of `button.btn` by `button.primary:extend(.btn all)`: [child, its flat suffix]. */
const children: [string, string][] = [
  ['&:hover', ':hover'],
  ['&.on', '.on'],
  ['&:not(.off)', ':not(.off)'],
  ['&::before', '::before'],
  ['&[disabled]', '[disabled]']
];

const less: Row[] = [
  ...children.map(([child, suffix]): Row => [
    `button.btn { ${child} { x: y } } button.primary:extend(.btn all) {}`,
    `button.btn, button.primary { ${child} { x: y; } }`,
    `:is(button.btn, button.primary)${suffix} { x: y; }`
  ]),

  [
    'button.btn { .on& { x: y } } button.primary:extend(.btn all) {}',
    'button.btn, button.primary { .on& { x: y; } }',
    '.on:is(button.btn, button.primary) { x: y; }'
  ],
  [
    'button.btn { &:hover { &.on { x: y } } } button.primary:extend(.btn all) {}',
    'button.btn, button.primary { &:hover { &.on { x: y; } } }',
    ':is(button.btn, button.primary):hover.on { x: y; }'
  ],
  [
    '.c.btn { &:hover, &.on { x: y } } .primary:extend(.btn all) {}',
    '.c:is(.btn, .primary) { &:hover, &.on { x: y; } }',
    '.c:is(.btn, .primary):hover, .c:is(.btn, .primary).on { x: y; }'
  ],
  [
    'li.x { & + &.k { x: y } } .z:extend(.x all) {}',
    'li:is(.x, .z) { & + &.k { x: y; } }',
    'li:is(.x, .z) + li:is(.x, .z).k { x: y; }'
  ],
  ['.n { .a { && { x: y } } } .q:extend(.z all) {}', '.n { .a { && { x: y; } } }', '.n .a:is(.n .a) { x: y; }'],
  ['.a.x { && { x: y } } .z:extend(.x all) {}', '.a:is(.x, .z).a:is(.x, .z) { x: y; }', '.a:is(.x, .z).a:is(.x, .z) { x: y; }'],
  [
    '.a.x { &:hover { x: y } } .p .z:extend(.x all) {}',
    '.a.x, .p .z.a { &:hover { x: y; } }',
    ':is(.a.x, .p .z.a):hover { x: y; }'
  ],

  // The parent keeps its own order where the `&` follows another simple.
  ['li.x { .on& { x: y } } .z:extend(.on all) {}', 'li.x { :is(.on, .z)& { x: y; } }', ':is(.on, .z):is(li.x) { x: y; }'],
  ['li.x::before { .on& { x: y } } .z:extend(.on all) {}', ':is(.on, .z):is(li.x)::before { x: y; }', ':is(.on, .z):is(li.x)::before { x: y; }'],

  /*
   * A `&` matches nothing under a pseudo-element (CSS Nesting 1 §4), so both outputs write these flat.
   * After another element the parent is one unit, its pseudo-element after it: `:is()` cannot hold one.
   */
  [
    'a.x { &::before { a& { c: 1 } } } .z:extend(.x all) {}',
    'a:is(a:is(.x, .z))::before { c: 1; }',
    'a:is(a:is(.x, .z))::before { c: 1; }'
  ],
  [
    'a.x::before { a& { c: 1 } } .z:extend(.x all) {}',
    'a:is(a:is(.x, .z))::before { c: 1; }',
    'a:is(a:is(.x, .z))::before { c: 1; }'
  ],
  [
    'a.x { &::before { a&:hover { c: 1 } } } .z:extend(.x all) {}',
    'a:is(a:is(.x, .z))::before:hover { c: 1; }',
    'a:is(a:is(.x, .z))::before:hover { c: 1; }'
  ],
  [
    'a.x::before { a&.k:hover { c: 1 } } .z:extend(.x all) {}',
    'a:is(a:is(.x, .z)).k::before:hover { c: 1; }',
    'a:is(a:is(.x, .z)).k::before:hover { c: 1; }'
  ],

  // An exact target matches in any order of its simples.
  ['.a.b { .k& { c: 1 } } .z:extend(.a.b.k) {}', '.k.a.b, .z { c: 1; }', '.k.a.b, .z { c: 1; }'],

  // An exact extend adds a whole selector: the rule's, without its children, or a child's own.
  ['.z:extend(li.x) {} li.x { &:hover { x: y } }', 'li.x { &:hover { x: y; } }', 'li.x:hover { x: y; }'],
  ['.z:extend(.x) {} li.x { &:hover { x: y } }', 'li.x { &:hover { x: y; } }', 'li.x:hover { x: y; }'],
  ['.z:extend(li.x:hover) {} li.x { &:hover { x: y } }', 'li.x:hover, .z { x: y; }', 'li.x:hover, .z { x: y; }'],

  // Known gap, not the intended output: flat misses `li.z`. No extend reaches a `&` in an argument, and a copy would exclude `li.x.q` only.
  [
    'li.x { &:not(&.q) { x: y } } li.z:extend(.x all) {}',
    'li.x, li.z { &:not(&.q) { x: y; } }',
    ':is(li.x, li.z):not(:is(li.x, li.z).q) { x: y; }'
  ]
];

/** An `all` target that takes part of a compound the `&` joined to its parent's, or several compounds of one selector, under a further parent. */
const partsOfParent: Row[] = [
  [
    '.card { .btn { &.lg { p: 1; } } } .link:extend(.btn.lg all) {}',
    '.card { .btn.lg, .link { p: 1; } }',
    '.card .btn.lg, .card .link { p: 1; }'
  ],
  [
    '.card { .btn { &.lg { p: 1; .icon { p: 2; } } .tab { p: 3; } } } .link:extend(.btn.lg all) {}',
    '.card { .btn.lg, .link { p: 1; .icon { p: 2; } } .btn { .tab { p: 3; } } }',
    '.card .btn.lg, .card .link { p: 1; } :is(.card .btn.lg, .card .link) .icon { p: 2; } .card .btn .tab { p: 3; }'
  ],
  [
    '.card { .btn { &.lg .icon { p: 1; } } } .link:extend(.btn .icon all) {}',
    '.card { .btn.lg .icon, .lg.link { p: 1; } }',
    '.card .btn.lg .icon, .card .lg.link { p: 1; }'
  ],
  [
    '.card { .btn { &.lg { .icon { p: 1; } } } } .link:extend(.btn .icon all) {}',
    '.card { .btn.lg .icon, .lg.link { p: 1; } }',
    '.card .btn.lg .icon, .card .lg.link { p: 1; }'
  ],
  [
    '.card { .btn { &.lg { .head .icon { &:hover { p: 1; } } } } } .link:extend(.icon:hover all) {}',
    '.card { .btn { &.lg { .head .icon:hover, .head .link { p: 1; } } } }',
    '.card .btn.lg .head .icon:hover, .card .btn.lg .head .link { p: 1; }'
  ],
  [
    '.card { .btn { &.lg { &.on { p: 1; } } } } .link:extend(.btn.on all) {}',
    '.card { .btn.on.lg, .link.lg { p: 1; } }',
    '.card .btn.on.lg, .card .link.lg { p: 1; }'
  ],
  [
    '.card { .btn { &.lg { &.on { p: 1; } } } } .link:extend(.lg.on all) {}',
    '.card { .btn.lg.on, .btn.link { p: 1; } }',
    '.card .btn.lg.on, .card .btn.link { p: 1; }'
  ],
  [
    '.card { .btn { &.lg { @layer { p: 1; } } } } .link:extend(.btn.lg all) {}',
    '@layer { .card { .btn.lg, .link { p: 1; } } }',
    '@layer { .card .btn.lg, .card .link { p: 1; } }'
  ],
  [
    '.card { > .btn { @media print { &.lg { p: 1; } } } } .link:extend(.btn.lg all) {}',
    '.card { @media print { > .btn.lg, > .link { p: 1; } } }',
    '@media print { .card > .btn.lg, .card > .link { p: 1; } }'
  ],
  [
    '.card { .btn { &.lg, .icon { p: 1; } } } .link:extend(.btn.lg all) {}',
    '.card { .btn.lg, .link, .btn .icon { p: 1; } }',
    '.card .btn.lg, .card .link, .card .btn .icon { p: 1; }'
  ],
  [
    '.card { .btn { &.lg { p: 1; } } .tab { &:extend(.btn.lg all); } }',
    '.card { .btn.lg, .tab { p: 1; } }',
    '.card .btn.lg, .card .tab { p: 1; }'
  ],
  [
    '.m() { &.lg { p: 1; } } .card { .btn { .m(); } } .link:extend(.btn.lg all) {}',
    '.card { .btn.lg, .link { p: 1; } }',
    '.card .btn.lg, .card .link { p: 1; }'
  ],
  [
    '.card { .btn { &.lg { p: 1; } } } .link:extend(.btn.lg) {}',
    '.card { .btn { &.lg { p: 1; } } }',
    '.card .btn.lg { p: 1; }'
  ],
  [
    '.card { .head .btn { p: 1; .icon { p: 2; } } } .link:extend(.head .btn all) {}',
    '.card { .head .btn, .link { p: 1; .icon { p: 2; } } }',
    '.card .head .btn, .card .link { p: 1; } :is(.card .head .btn, .card .link) .icon { p: 2; }'
  ],
  [
    '.card { .btn { &.lg .icon { p: 1; } } } .link:extend(.lg .icon all) {}',
    '.card { .btn.lg .icon, .btn.link { p: 1; } }',
    '.card .btn.lg .icon, .card .btn.link { p: 1; }'
  ],
  [
    '.page { .card { .head { .btn { p: 1; } } .tab { &:extend(.head .btn all); } } }',
    '.page { .card { .head .btn, .tab { p: 1; } } }',
    '.page .card .head .btn, .page .card .tab { p: 1; }'
  ],
  [
    '.card { > .head .btn { p: 1; } } .link:extend(.head .btn all) {}',
    '.card { > .head .btn, > .link { p: 1; } }',
    '.card > .head .btn, .card > .link { p: 1; }'
  ],
  [
    '.card { > .head .btn { p: 1; .icon { p: 2; } } .tab { &:extend(.head .btn all); } }',
    '.card { > .head .btn, > .tab { p: 1; .icon { p: 2; } } }',
    '.card > .head .btn, .card > .tab { p: 1; } :is(.card > .head .btn, .card > .tab) .icon { p: 2; }'
  ],
  [
    '.card { &.lg .btn { p: 1; } .tab { &:extend(.lg .btn all); } }',
    '.card { &.lg .btn, .tab { p: 1; } }',
    '.card.lg .btn, .card .tab { p: 1; }'
  ]
];

/** A target that begins with the selector's own first compound: the part it matches stays as it is written. */
const repeatedParent: Row[] = [
  [
    '.item .item .icon { p: 1; } .link:extend(.item .icon all) {}',
    '.item .item .icon, .item .link { p: 1; }',
    '.item .item .icon, .item .link { p: 1; }'
  ],
  [
    '.item > .item .icon { p: 1; } .link:extend(.item .icon all) {}',
    '.item > .item .icon, .item > .link { p: 1; }',
    '.item > .item .icon, .item > .link { p: 1; }'
  ],
  [
    '.item { .item { .icon { p: 1; } } } .link:extend(.item .icon all) {}',
    '.item { .item .icon, .link { p: 1; } }',
    '.item .item .icon, .item .link { p: 1; }'
  ],
  [
    '.item { > .item { .icon { p: 1; } } .link { &:extend(.item .icon all); } }',
    '.item { > .item .icon, > .link { p: 1; } }',
    '.item > .item .icon, .item > .link { p: 1; }'
  ]
];

/** An extender of an extender takes the place of a parent a raised rule would stay in. */
const replacedParent: Row[] = [
  [
    '.page { .card { .btn { &.lg { p: 1; } } } } .link:extend(.card .btn all) {} .link.tab:extend(.page .link all) {}',
    '.page .card .btn.lg, .page .link.lg { p: 1; }',
    '.page .card .btn.lg, .page .link.lg { p: 1; }'
  ],
  [
    '.page { .card { .btn { &-lg { p: 1; } } } } .link:extend(.card .btn all) {} .link.tab:extend(.page .link all) {}',
    '.page .card .btn-lg { p: 1; }',
    '.page .card .btn-lg { p: 1; }'
  ],
  [
    '.page { .card { .btn { p: 1; .icon { p: 2; } } .tab { p: 3; } } } .link:extend(.card .btn all) {} .nav .link:extend(.page .link all) {}',
    '.page .card .btn, .page .link, .nav .link { p: 1; .icon { p: 2; } } .page { .card { .tab { p: 3; } } }',
    '.page .card .btn, .page .link, .nav .link { p: 1; } :is(.page .card .btn, .page .link, .nav .link) .icon { p: 2; } .page .card .tab { p: 3; }'
  ],
  [
    '.page { .card { .btn { p: 1; .icon { p: 2; } } .tab { p: 3; } } } .link:extend(.card .btn all) {} .nav .link:extend(.page .link) {}',
    '.page { .card .btn, .link { p: 1; .icon { p: 2; } } } .nav .link { p: 1; } .page { .card { .tab { p: 3; } } }',
    '.page .card .btn, .page .link, .nav .link { p: 1; } :is(.page .card .btn, .page .link) .icon { p: 2; } .page .card .tab { p: 3; }'
  ],
  [
    '.page { .card { .btn { p: 1; .icon { p: 2; } } } } .link:extend(.card .btn all) {} .main:extend(.page all) {}',
    ':is(.page, .main) .card .btn, :is(.page, .main) .link { p: 1; .icon { p: 2; } }',
    ':is(.page, .main) .card .btn, :is(.page, .main) .link { p: 1; } :is(:is(.page, .main) .card .btn, :is(.page, .main) .link) .icon { p: 2; }'
  ],
  [
    '.page { .card { .btn { p: 1; .icon { p: 2; } } } } .link:extend(.card .btn all) {} .main:extend(.page all) {} .nav .link:extend(.page .link all) {}',
    ':is(.page, .main) .card .btn, :is(.page, .main) .link, .nav .link { p: 1; .icon { p: 2; } }',
    ':is(.page, .main) .card .btn, :is(.page, .main) .link, .nav .link { p: 1; } :is(:is(.page, .main) .card .btn, :is(.page, .main) .link, .nav .link) .icon { p: 2; }'
  ],
  [
    '.m() { .btn { &.lg { p: 1; } } } .page { .card { .m(); } } .link:extend(.card .btn all) {} .link.tab:extend(.page .link all) {}',
    '.page .card .btn.lg, .page .link.lg { p: 1; }',
    '.page .card .btn.lg, .page .link.lg { p: 1; }'
  ],
  [
    '.page { .card { @media print { .btn { p: 1; } } } } .link:extend(.card .btn all) {} .link.tab:extend(.page .link all) {}',
    '@media print { .page .card .btn, .page .link, .link.tab { p: 1; } }',
    '@media print { .page .card .btn, .page .link, .link.tab { p: 1; } }'
  ],
  [
    '.page { .card { .btn { .icon { p: 1; } } } } .link:extend(.btn .icon all) {} .main:extend(.page all) {}',
    ':is(.page, .main) .card { .btn .icon, .link { p: 1; } }',
    ':is(.page, .main) .card .btn .icon, :is(.page, .main) .card .link { p: 1; }'
  ],
  [
    '.a { .b { > .b { .c:extend(.a .b > .b .c) {} } } } .a:extend(.a .b > .b) {} .b:extend(.b > .b all) { p: 1; }',
    '.b { p: 1; }',
    '.b { p: 1; }'
  ]
];

/** An extender placed in one selector of a parent list, under a parent an `all` extend matches: the parent is written once */
const listedExtender: Row[] = [
  [
    '.card { .btn.lg, .x { p: 1; } .link { &:extend(.btn all); } } .big:extend(.card all) {}',
    ':is(.card, .big) .btn.lg, :is(.card, .big) .link.lg, :is(.card, .big) .x { p: 1; }',
    ':is(.card, .big) .btn.lg, :is(.card, .big) .link.lg, :is(.card, .big) .x { p: 1; }'
  ],
  [
    '.c { &:extend(.c all); .b.k, .a { p: 1; } .i { &:extend(.b all); } }',
    '.c .b.k, .c .i.k, .c .a { p: 1; }',
    '.c .b.k, .c .i.k, .c .a { p: 1; }'
  ],
  [
    '.c { &:extend(.c all); .b.b, .a { p13: 13; } .c { &:extend(.b all); } }',
    '.c .b.b, .c .c.b, .c .c.b, .c .c.c, .c .a { p13: 13; }',
    '.c .b.b, .c .b.c, .c .c.b, .c .c.c, .c .a { p13: 13; }'
  ],
  [
    '.card { .btn.lg { p: 1; } .link { &:extend(.btn all); } } .big:extend(.card all) {}',
    ':is(.card, .big) .btn.lg, :is(.card, .big) .link.lg { p: 1; }',
    ':is(.card, .big) .btn.lg, :is(.card, .big) .link.lg { p: 1; }'
  ]
];

const scss: Row[] = [
  [
    'button.btn { &:hover { x: y } } button.primary { @extend .btn; }',
    'button.btn, button.primary { &:hover { x: y; } }',
    ':is(button.btn, button.primary):hover { x: y; }'
  ],
  ['.btn%btn { &:hover { z: 1 } } .primary { @extend %btn; }', '.btn.primary { &:hover { z: 1; } }', '.btn.primary:hover { z: 1; }']
];

describe('an extend that joins a compound with `&` children', () => {
  for (const [extension, rows] of [['.less', less], ['.less', listedExtender], ['.less', replacedParent], ['.less', repeatedParent], ['.less', partsOfParent], ['.scss', scss]] as const) {
    for (const [source, nested, flat] of rows) {
      for (const [collapseNesting, expected] of [[false, nested], [true, flat]] as const) {
        it(`${source} (${extension}, collapseNesting: ${String(collapseNesting)})`, async () => {
          const css = await new Compiler({ output: { collapseNesting } }).renderString(source, { filePath: `entry${extension}`, extension });
          expect(css.replace(/\s+/gu, ' ').trim()).toBe(expected);
        });
      }
    }
  }
});
