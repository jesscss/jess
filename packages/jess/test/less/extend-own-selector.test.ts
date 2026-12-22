/**
 * A rule whose own selector an exact extend adds to it again: it extends itself, or two
 * rules extend each other. The rule has the selector already, so it keeps it with its
 * children; the copy an exact extender gets has none of them (EXTEND-SEMANTICS §7b).
 */
import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/** [source, nested output, flat output], with white space collapsed. */
const rows: [string, string, string][] = [
  ['.t { x: y; &:extend(.t); .k { a: b } }', '.t { x: y; .k { a: b; } }', '.t { x: y; } .t .k { a: b; }'],
  ['.t:extend(.t) { x: y; .k { a: b } }', '.t { x: y; .k { a: b; } }', '.t { x: y; } .t .k { a: b; }'],
  ['.a:extend(.a, .b) { x: y; .k { a: b } }', '.a { x: y; .k { a: b; } }', '.a { x: y; } .a .k { a: b; }'],
  [
    '@media print { .t { x: y; &:extend(.t); .k { a: b } } }',
    '@media print { .t { x: y; .k { a: b; } } }',
    '@media print { .t { x: y; } .t .k { a: b; } }'
  ],
  [
    '.a, .b { x: 1; .k { x: 2 } } .a { &:extend(.b); } .b { &:extend(.a); }',
    '.a, .b { x: 1; .k { x: 2; } }',
    '.a, .b { x: 1; } :is(.a, .b) .k { x: 2; }'
  ],
  [
    '.alert { p: 1; .icon { w: 1 } } .alert-info { &:extend(.alert); c: 1 } .alert { &:extend(.alert); z: 1 }',
    '.alert { p: 1; .icon { w: 1; } } .alert-info { p: 1; } .alert-info { c: 1; } .alert, .alert-info { z: 1; }',
    '.alert, .alert-info { p: 1; } .alert .icon { w: 1; } .alert-info { c: 1; } .alert, .alert-info { z: 1; }'
  ],

  // Only one of the rule's selectors extends itself: both keep the children.
  ['.a, .b { x: 1; .k { x: 2 } } .a { &:extend(.b); }', '.a, .b { x: 1; .k { x: 2; } }', '.a, .b { x: 1; } :is(.a, .b) .k { x: 2; }'],
  ['.t, .u { x: y; .k { a: b } } .t { &:extend(.t); }', '.t, .u { x: y; .k { a: b; } }', '.t, .u { x: y; } :is(.t, .u) .k { a: b; }'],

  // Nested, and from a rule written elsewhere.
  [
    '.t { .k { x: y; &:extend(.t .k); .j { a: b } } }',
    '.t { .k { x: y; .j { a: b; } } }',
    '.t .k { x: y; } .t .k .j { a: b; }'
  ],
  [
    '.t { > .k { x: y; &:extend(.t > .k); .j { a: b } } }',
    '.t { > .k { x: y; .j { a: b; } } }',
    '.t > .k { x: y; } .t > .k .j { a: b; }'
  ],
  [
    '.a { .b { x: y; .k { a: b } } } .a .b { &:extend(.a .b); }',
    '.a { .b { x: y; .k { a: b; } } }',
    '.a .b { x: y; } .a .b .k { a: b; }'
  ],

  // Two extends match spans of one selector that overlap: the block rises out of every rule the longer one reaches.
  [
    '.a { .b { &:extend(.a .b all); } .a { &:extend(.a .a all); &.c, .b { x: 1 } } }',
    ':is(.a .a.c), .a .b { x: 1; }',
    ':is(.a .a.c), .a .b { x: 1; }'
  ],
  ['.a { .a { .b { x: 1 } } } .z:extend(.a .a all) {} .y:extend(.a .b all) {}', '.a .a .b, .z .b { x: 1; }', '.a .a .b, .z .b { x: 1; }'],

  // Under a further parent, extending itself adds nothing.
  [
    '.a { .b { .c { .d { x: 1 } &.e { x: 2 } } } } .b .c:extend(.b .c all) {}',
    '.a { .b .c { .d { x: 1; } } .b .c.e { x: 2; } }',
    '.a .b .c .d { x: 1; } .a .b .c.e { x: 2; }'
  ],

  // Placed by a mixin.
  ['.m() { &:extend(.t); } .t { x: y; .m(); .k { a: b } }', '.t { x: y; .k { a: b; } }', '.t { x: y; } .t .k { a: b; }']
];

describe('an extend that adds a rule its own selector', () => {
  for (const [source, nested, flat] of rows) {
    for (const [collapseNesting, expected] of [[false, nested], [true, flat]] as const) {
      it(`${source} (collapseNesting: ${String(collapseNesting)})`, async () => {
        const css = await new Compiler({ output: { collapseNesting } }).renderString(source, { filePath: 'entry.less', extension: '.less' });
        expect(css.replace(/\s+/gu, ' ').trim()).toBe(expected);
      });
    }
  }
});
