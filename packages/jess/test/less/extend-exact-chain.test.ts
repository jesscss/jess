/**
 * An extend of an exact extender (`.b {…} .a:extend(.b) {} .q:extend(.a) {}`). An exact
 * extender gets the target's declarations and none of its child rules, so nor does what
 * extends it (EXTEND-SEMANTICS §7b): nested output writes both beside the target.
 */
import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/** [source, nested output, flat output], with white space collapsed. */
const rows: [string, string, string][] = [
  // An extender of an exact extender goes where that one does, without the children.
  [
    '.b { x: 1; .k { y: 2 } } .a:extend(.b) {} .q:extend(.a) {}',
    '.b { x: 1; .k { y: 2; } } .a { x: 1; } .q { x: 1; }',
    '.b, .a, .q { x: 1; } .b .k { y: 2; }'
  ],
  [
    '.b { x: 1; .k { y: 2 } } .a:extend(.b) {} .q:extend(.a) {} .r:extend(.q) {}',
    '.b { x: 1; .k { y: 2; } } .a { x: 1; } .q { x: 1; } .r { x: 1; }',
    '.b, .a, .q, .r { x: 1; } .b .k { y: 2; }'
  ],
  [
    '.b { x: 1; .k { y: 2 } } .a:extend(.b) {} .q:extend(.a all) {}',
    '.b { x: 1; .k { y: 2; } } .a { x: 1; } .q { x: 1; }',
    '.b, .a, .q { x: 1; } .b .k { y: 2; }'
  ],
  [
    '.b { x: 1; .k { y: 2 } } .a.x:extend(.b) {} .q:extend(.a all) {}',
    '.b { x: 1; .k { y: 2; } } :is(.a, .q).x { x: 1; }',
    '.b, :is(.a, .q).x { x: 1; } .b .k { y: 2; }'
  ],
  [
    '.b { .k { y: 2 } } .a:extend(.b) {} .q:extend(.a) {}',
    '.b { .k { y: 2; } }',
    '.b .k { y: 2; }'
  ],
  [
    '@media print { .b { x: 1; .k { y: 2 } } .a:extend(.b) {} .q:extend(.a) {} }',
    '@media print { .b { x: 1; .k { y: 2; } } .a { x: 1; } .q { x: 1; } }',
    '@media print { .b, .a, .q { x: 1; } .b .k { y: 2; } }'
  ],

  // An extender of an `all` extender is exact too; the `all` one keeps the children.
  [
    '.b { x: 1; .k { y: 2 } } .a:extend(.b all) {} .q:extend(.a) {}',
    '.b, .a, .q { x: 1; } :is(.b, .a) .k { y: 2; }',
    '.b, .a, .q { x: 1; } :is(.b, .a) .k { y: 2; }'
  ],
  [
    '.a { .b { x: 1; .k { y: 2 } } } .p:extend(.b all) {} .q:extend(.a .p) {}',
    '.a { .b, .p { x: 1; .k { y: 2; } } } .q { x: 1; }',
    '.a :is(.b, .p), .q { x: 1; } .a :is(.b, .p) .k { y: 2; }'
  ],

  // The target names the same classes in another order.
  [
    '.b.c { x: 1; .k { y: 2 } } .a:extend(.c.b) {}',
    '.b.c { x: 1; .k { y: 2; } } .a { x: 1; }',
    '.b.c, .a { x: 1; } .b.c .k { y: 2; }'
  ],

  // A nested target.
  [
    '.a { .b { x: 1; .k { y: 2 } } } .p:extend(.a .b) {} .q:extend(.p) {}',
    '.a { .b { x: 1; .k { y: 2; } } } .p { x: 1; } .q { x: 1; }',
    '.a .b, .p, .q { x: 1; } .a .b .k { y: 2; }'
  ],
  [
    '.a { .b { x: 1; .k { y: 2 } } } .p.y:extend(.a .b) {} .q:extend(.p all) {}',
    '.a { .b { x: 1; .k { y: 2; } } } :is(.p, .q).y { x: 1; }',
    '.a .b, :is(.p, .q).y { x: 1; } .a .b .k { y: 2; }'
  ],
  [
    '.a { .b { x: 1; .k { y: 2 } } } .p:extend(.a .b) {} .a { .q { &:extend(.p); } }',
    '.a { .b { x: 1; .k { y: 2; } } .q { x: 1; } } .p { x: 1; }',
    '.a .b, .p, .a .q { x: 1; } .a .b .k { y: 2; }'
  ],

  // A nested target without children, and an extender written under its parent.
  [
    '.w { .k { x: 1 } .y { &:extend(.w .k); } } .q:extend(.w .y) {}',
    '.w :is(.k, .y), .q { x: 1; }',
    '.w .k, .w .y, .q { x: 1; }'
  ],
  [
    '.w { .k { x: 1 } .y { &:extend(.w .k); } .q { &:extend(.w .y); } }',
    '.w { .k, .y, .q { x: 1; } }',
    '.w .k, .w .y, .w .q { x: 1; }'
  ],
  [
    '.w { .k { x: 1; .j { y: 2 } } .y { &:extend(.w .k); } } .q:extend(.w .y) {}',
    '.w { .k { x: 1; .j { y: 2; } } .y { x: 1; } } .q { x: 1; }',
    '.w .k, .w .y, .q { x: 1; } .w .k .j { y: 2; }'
  ],
  [
    '.p { .k { x: 1; .j { y: 1 } } > .y { &:extend(.p .k); } } .q:extend(.y all) {}',
    '.p { .k { x: 1; .j { y: 1; } } > :is(.y, .q) { x: 1; } }',
    '.p .k, .p > :is(.y, .q) { x: 1; } .p .k .j { y: 1; }'
  ],
  [
    '.h { .n { x: 1; &:before { y: 1 } } } .f { .m { &:extend(.h .n all); } }',
    '.h .n, .f .m { x: 1; &:before { y: 1; } }',
    '.h .n, .f .m { x: 1; } .h .n:before, .f .m:before { y: 1; }'
  ],

  // The extender shares only some of the levels the target nests in, so its block is written outside them.
  [
    '.a { .m { .b { x: 1; .j { y: 1 } } } .q { &:extend(.a .m .b); } }',
    '.a { .m { .b { x: 1; .j { y: 1; } } } } .a .q { x: 1; }',
    '.a .m .b, .a .q { x: 1; } .a .m .b .j { y: 1; }'
  ],
  [
    '.a { .m { .b { x: 1; .j { y: 1 } } } &:extend(.a .m .b); }',
    '.a { .m { .b { x: 1; .j { y: 1; } } } } .a { x: 1; }',
    '.a .m .b, .a { x: 1; } .a .m .b .j { y: 1; }'
  ],
  [
    '.a { .m { .b { x: 1 } .p { &:extend(.a .m .b); } } .q { &:extend(.a .m .p); } }',
    '.a .m :is(.b, .p), .a .q { x: 1; }',
    '.a .m .b, .a .m .p, .a .q { x: 1; }'
  ],

  // Every child of the target rises out of it: the extender still gets its own block.
  [
    '.c { .d { x: 1; .k { y: 2 } } } .p:extend(.c .d) {} .q:extend(.p) {} .r:extend(.c .d .k) {}',
    '.c { .d { x: 1; } } .p { x: 1; } .q { x: 1; } .c .d .k, .r { y: 2; }',
    '.c .d, .p, .q { x: 1; } .c .d .k, .r { y: 2; }'
  ],

  // Placed by a mixin.
  [
    '.b { x: 1; .k { y: 2 } } .m() { .a:extend(.b) {} } .m(); .n() { .q:extend(.a) {} } .n();',
    '.b { x: 1; .k { y: 2; } } .a { x: 1; } .q { x: 1; }',
    '.b, .a, .q { x: 1; } .b .k { y: 2; }'
  ],
  [
    '.m() { .c:extend(.d all) {} } .m(); .c { .d { &:extend(.c .c all); } } .d { x: 1; .d { y: 2; .j { z: 3 } } }',
    '.d, .c { x: 1; .d, .c { y: 2; .j { z: 3; } } } .c .d { y: 2; }',
    '.d, .c { x: 1; } :is(.d, .c) :is(.d, .c), .c .d { y: 2; } :is(.d, .c) :is(.d, .c) .j { z: 3; }'
  ],

  // The extends a mixin places move a rule written in place out of its block.
  [
    '.m0() { .z { &:extend(.k all); } .y { p: 1; &:extend(.a .z); } } .m0(); .a { p6: 1; .k { p7: 1 } }',
    '.y { p: 1; } .a { p6: 1; } .a :is(.k, .z), .y { p7: 1; }',
    '.y { p: 1; } .a { p6: 1; } .a :is(.k, .z), .y { p7: 1; }'
  ],
  [
    '.m() { &:extend(.a .b); } .a { .b { y: 1 } } .x { .m(); }',
    '.a .b, .x { y: 1; }',
    '.a .b, .x { y: 1; }'
  ],
  [
    '.b { &:extend(.b .d); .d { p: 1; } .k { } } .m() { .q:extend(.b) {} } .m(); .n() { .r:extend(.q) {} } .n();',
    '.b .d, .b, .q, .r { p: 1; }',
    '.b .d, .b, .q, .r { p: 1; }'
  ],

  // A top-level target keeps the extender its own at-rule's extend does not reach.
  [
    '.btn { color: red; @media print { &:extend(.hide all); } } .card .hide:extend(.btn) {}',
    '.btn, .card .hide { color: red; }',
    '.btn, .card .hide { color: red; }'
  ],

  // A rule that moves out with its children keeps an exact extender out of its header.
  [
    '.card { .title { .icon { width: 1px; } } .head { &:extend(.card .title); } } .panel { .theme(); } .theme() { &:extend(.card all); }',
    ':is(.card, .panel) .title { .icon { width: 1px; } }',
    ':is(.card, .panel) .title .icon { width: 1px; }'
  ],
  [
    '.card { .title { x: 1; .icon { width: 1px; } } .head { &:extend(.card .title); } } .panel { &:extend(.card all); }',
    ':is(.card, .panel) .title { x: 1; .icon { width: 1px; } } :is(.card, .panel) .head { x: 1; }',
    ':is(.card, .panel) .title, :is(.card, .panel) .head { x: 1; } :is(.card, .panel) .title .icon { width: 1px; }'
  ],

  // A rule that moves out of a rule that moved out itself keeps the whole selector.
  [
    '.z .y:extend(.c .d all) {} .q:extend(.a all) {} .a { x: 1; .c { y: 1; .d { z: 1; } } }',
    '.a, .q { x: 1; } :is(.a, .q) .c { y: 1; } :is(.a, .q) .c .d, :is(.a, .q) :is(.z .y) { z: 1; }',
    '.a, .q { x: 1; } :is(.a, .q) .c { y: 1; } :is(.a, .q) .c .d, :is(.a, .q) :is(.z .y) { z: 1; }'
  ]
];

describe('an extend of an exact extender', () => {
  for (const [source, nested, flat] of rows) {
    for (const [collapseNesting, expected] of [[false, nested], [true, flat]] as const) {
      it(`${source} (collapseNesting: ${String(collapseNesting)})`, async () => {
        const css = await new Compiler({ output: { collapseNesting } }).renderString(source, { filePath: 'entry.less', extension: '.less' });
        expect(css.replace(/\s+/gu, ' ').trim()).toBe(expected);
      });
    }
  }
});
