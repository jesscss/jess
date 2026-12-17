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
  ['&[disabled]', '[disabled]'],
  ['.on&', '.on']
];

const less: Row[] = [
  ...children.map(([child, suffix]): Row => [
    `button.btn { ${child} { x: y } } button.primary:extend(.btn all) {}`,
    `button.btn, button.primary { ${child} { x: y; } }`,
    `button.btn${suffix}, button.primary${suffix} { x: y; }`
  ]),
  [
    'button.btn { &:hover { &.on { x: y } } } button.primary:extend(.btn all) {}',
    'button.btn, button.primary { &:hover { &.on { x: y; } } }',
    'button.btn:hover.on, button.primary:hover.on { x: y; }'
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
  ['.a.x { && { x: y } } .z:extend(.x all) {}', '.a:is(.x, .z).a:is(.x, .z) { x: y; }', '.a:is(.x, .z).a:is(.x, .z) { x: y; }'],
  [
    '.a.x { &:hover { x: y } } .p .z:extend(.x all) {}',
    '.a.x, .p .z.a { &:hover { x: y; } }',
    '.a.x:hover, .p .z.a:hover { x: y; }'
  ],

  // The parent keeps its own order where the `&` follows another simple.
  ['li.x { .on& { x: y } } .z:extend(.on all) {}', 'li.x { :is(.on, .z)& { x: y; } }', 'li.x:is(.on, .z) { x: y; }'],
  ['li.x::before { .on& { x: y } } .z:extend(.on all) {}', 'li.x::before { :is(.on, .z)& { x: y; } }', 'li.x:is(.on, .z)::before { x: y; }'],

  // After another element the parent is one unit, its pseudo-element after it: `:is()` cannot hold one.
  [
    'a.x { &::before { a& { c: 1 } } } .z:extend(.x all) {}',
    'a:is(.x, .z) { &::before { a& { c: 1; } } }',
    'a:is(a:is(.x, .z))::before { c: 1; }'
  ],
  [
    'a.x::before { a& { c: 1 } } .z:extend(.x all) {}',
    'a:is(.x, .z)::before { a& { c: 1; } }',
    'a:is(a:is(.x, .z))::before { c: 1; }'
  ],
  [
    'a.x { &::before { a&:hover { c: 1 } } } .z:extend(.x all) {}',
    'a:is(.x, .z) { &::before { a&:hover { c: 1; } } }',
    'a:is(a:is(.x, .z))::before:hover { c: 1; }'
  ],
  [
    'a.x::before { a&.k:hover { c: 1 } } .z:extend(.x all) {}',
    'a:is(.x, .z)::before { a&.k:hover { c: 1; } }',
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
    'li.x:not(li.x.q) { x: y; }'
  ]
];

const scss: Row[] = [
  [
    'button.btn { &:hover { x: y } } button.primary { @extend .btn; }',
    'button.btn, button.primary { &:hover { x: y; } }',
    'button.btn:hover, button.primary:hover { x: y; }'
  ],
  ['.btn%btn { &:hover { z: 1 } } .primary { @extend %btn; }', '.btn.primary { &:hover { z: 1; } }', '.btn.primary:hover { z: 1; }']
];

describe('an extend that joins a compound with `&` children', () => {
  for (const [extension, rows] of [['.less', less], ['.scss', scss]] as const) {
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
