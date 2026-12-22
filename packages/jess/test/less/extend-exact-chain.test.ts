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
    ':is(.a, .q).x { x: 1; } .b { x: 1; .k { y: 2; } }',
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
    '.d, .c { x: 1; .d, .c { y: 2; .j { z: 3; } } } .c :is(.d, .c) { y: 2; } .c .d { y: 2; }',
    '.d, .c { x: 1; } :is(.d, .c) :is(.d, .c), .c :is(.d, .c) { y: 2; } :is(.d, .c) :is(.d, .c) .j { z: 3; }'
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
  ],

  // The extender gets the declarations of the target's at-rules too, and none of the rules in them.
  [
    '.btn { p: 1; &:hover { q: 1; } @media print { p: 2; } } .link:extend(.btn) {}',
    '.btn { p: 1; &:hover { q: 1; } @media print { p: 2; } } .link { p: 1; @media print { p: 2; } }',
    '.btn, .link { p: 1; } .btn:hover { q: 1; } @media print { .btn, .link { p: 2; } }'
  ],
  [
    '.w { .btn { p: 1; &:hover { q: 1; } @media print { p: 2; } } .link:extend(.w .btn) {} }',
    '.w { .btn { p: 1; &:hover { q: 1; } @media print { p: 2; } } .link { p: 1; @media print { p: 2; } } }',
    '.w .btn, .w .link { p: 1; } .w .btn:hover { q: 1; } @media print { .w .btn, .w .link { p: 2; } }'
  ],
  [
    '.btn { @media print { p: 2; } .k { q: 1 } } .link:extend(.btn) {}',
    '.btn { @media print { p: 2; } .k { q: 1; } } .link { @media print { p: 2; } }',
    '@media print { .btn, .link { p: 2; } } .btn .k { q: 1; }'
  ],
  [
    '.btn { p: 1; .k { q: 1 } @media print { p: 2; .j { z: 1 } @supports (a: b) { p: 3; .i { z: 2 } } } p: 4; } .link:extend(.btn) {} .z:extend(.link) {}',
    '.btn { p: 1; .k { q: 1; } @media print { p: 2; .j { z: 1; } @supports (a: b) { p: 3; .i { z: 2; } } } p: 4; } .link { p: 1; @media print { p: 2; @supports (a: b) { p: 3; } } p: 4; } .z { p: 1; @media print { p: 2; @supports (a: b) { p: 3; } } p: 4; }',
    '.btn, .link, .z { p: 1; } .btn .k { q: 1; } @media print { .btn, .link, .z { p: 2; } .btn .j { z: 1; } @supports (a: b) { .btn, .link, .z { p: 3; } .btn .i { z: 2; } } } .btn, .link, .z { p: 4; }'
  ],
  [
    '.btn { @layer x { p: 1; } @container (a: b) { p+: 2; p+: 3; .j { z: 1 } } @starting-style { p: 4; } .k { q: 1 } } .link:extend(.btn) {}',
    '.btn { @layer x { p: 1; } @container (a: b) { p: 2, 3; .j { z: 1; } } @starting-style { p: 4; } .k { q: 1; } } .link { @layer x { p: 1; } @container (a: b) { p: 2, 3; } @starting-style { p: 4; } }',
    '@layer x { .btn, .link { p: 1; } } @container (a: b) { .btn, .link { p: 2, 3; } .btn .j { z: 1; } } .btn, .link { @starting-style { p: 4; } } .btn .k { q: 1; }'
  ],
  [
    '.a { @media print { .btn { p: 1; .k { q: 1 } @media (x) { r: 1 } } } } .link:extend(.a .btn) {}',
    '.a { @media print { .btn { p: 1; .k { q: 1; } @media (x) { r: 1; } } } } @media print { .link { p: 1; @media (x) { r: 1; } } }',
    '@media print { .a .btn, .link { p: 1; } .a .btn .k { q: 1; } @media (x) { .a .btn, .link { r: 1; } } }'
  ],
  [
    '.btn { p: 1; .k { q: 1 } @font-face { f: 1 } @media print { .j { z: 1 } } } .link:extend(.btn) {}',
    '.btn { p: 1; .k { q: 1; } @font-face { f: 1; } @media print { .j { z: 1; } } } .link { p: 1; }',
    '.btn, .link { p: 1; } .btn .k { q: 1; } @font-face { f: 1; } @media print { .btn .j { z: 1; } }'
  ],
  [
    '.btn { p: 1; .k { q: 1 } @apply foo; } .link:extend(.btn) {}',
    '.btn { p: 1; .k { q: 1; } @apply foo; } .link { p: 1; @apply foo; }',
    '.btn, .link { p: 1; } .btn .k { q: 1; } .btn, .link { @apply foo; }'
  ],
  [
    '.a { .b { y: 1; .c { x: 1 } } } .q:extend(.a .b .c) {} .r:extend(.a .b) {}',
    '.a { .b { y: 1; } } .r { y: 1; } .a .b .c, .q { x: 1; }',
    '.a .b, .r { y: 1; } .a .b .c, .q { x: 1; }'
  ],

  // A child rule that ties with the extender still wins over the declarations written before it.
  [
    '.link:extend(.btn) {} .btn { color: red; .icon { color: blue; &:extend(.link); } }',
    '.link { color: red; } .btn .icon { color: red; } .btn { color: red; .icon { color: blue; } }',
    '.btn, .link, .btn .icon { color: red; } .btn .icon { color: blue; }'
  ],
  [
    '.btn { color: red; .icon { color: blue; &:extend(.btn); } }',
    '.btn .icon { color: red; } .btn { color: red; .icon { color: blue; } }',
    '.btn, .btn .icon { color: red; } .btn .icon { color: blue; }'
  ],
  [
    '.w { .btn { color: red; .icon { color: blue; &:extend(.w .btn); } } } .v:extend(.w all) {}',
    ':is(.w, .v) .btn .icon { color: red; } :is(.w, .v) .btn { color: red; .icon { color: blue; } }',
    ':is(.w, .v) .btn, :is(.w, .v) .btn .icon { color: red; } :is(.w, .v) .btn .icon { color: blue; }'
  ],
  [
    '.btn { p: 1; @media print { p: 2; } .k { q: 1 } p: 3; } .x .y:extend(.btn) {}',
    '.x .y { p: 1; @media print { p: 2; } } .btn { p: 1; @media print { p: 2; } .k { q: 1; } p: 3; } .x .y { p: 3; }',
    '.btn, .x .y { p: 1; } @media print { .btn, .x .y { p: 2; } } .btn .k { q: 1; } .btn, .x .y { p: 3; }'
  ],
  [
    '.btn { p: 1; .k { q: 1 } &-el { e: 1 } r: 2; } .m() { .link:extend(.btn) {} } .m();',
    '.link { p: 1; } .btn { p: 1; .k { q: 1; } } .btn-el { e: 1; } .btn { r: 2; } .link { r: 2; }',
    '.btn, .link { p: 1; } .btn .k { q: 1; } .btn-el { e: 1; } .btn, .link { r: 2; }'
  ],

  // An extender another extend adds is a target of every `all` extend, in any source order.
  [
    '.q:extend(.e all) {} .a { .a .e { p: 1; .b { } } } .e { &:extend(.a .a .e); }',
    '.a { .a :is(.e, .q) { p: 1; } } .q { p: 1; } .e { p: 1; }',
    '.a .a :is(.e, .q), .e, .q { p: 1; }'
  ],
  [
    '.e { &:extend(.a .a .e); } .a { .a .e { p: 1; .b { } } } .q:extend(.e all) {}',
    '.a { .a :is(.e, .q) { p: 1; } } .e { p: 1; } .q { p: 1; }',
    '.a .a :is(.e, .q), .e, .q { p: 1; }'
  ],
  [
    '.a { p: 1; } .r:extend(.q all) {} .q:extend(.b all) {} .b:extend(.a) {}',
    '.a, .b, .q, .r { p: 1; }',
    '.a, .b, .q, .r { p: 1; }'
  ],
  [
    '.a { p: 1; } .x .b:extend(.b all) {} .b:extend(.a) {} .y .x:extend(.x all) {} .b .y:extend(.y all) {}',
    '.a, .b, .x .b, .y .x .b, .b .y .x .b { p: 1; }',
    '.a, .b, .x .b, .y .x .b, .b .y .x .b { p: 1; }'
  ],

  // An extender whose selector starts with the target's parent, and one an `all` extend makes of such a selector.
  [
    '.a { .t { p: 1; .k { q: 1 } } } .a .x:extend(.a .t all) {}',
    '.a :is(.t, .x) { p: 1; .k { q: 1; } }',
    '.a .t, .a .x { p: 1; } :is(.a .t, .a .x) .k { q: 1; }'
  ],
  [
    '.a { .t { p: 1; .k { q: 1 } } } .m() { .a .x:extend(.a .t all) {} } .m();',
    '.a :is(.t, .x) { p: 1; .k { q: 1; } }',
    '.a .t, .a .x { p: 1; } :is(.a .t, .a .x) .k { q: 1; }'
  ],
  [
    '.a { .t { p: 1; .k { q: 1 } } .x.y:extend(.a .t) {} } .q:extend(.a .x all) {}',
    '.a { .x.y { p: 1; } .t { p: 1; .k { q: 1; } } } .q.y { p: 1; }',
    '.a .t, .a .x.y, .q.y { p: 1; } .a .t .k { q: 1; }'
  ],

  // A rule a written extend raises keeps its parents for the extends and the rules a mixin places in it.
  [
    '.m() { &:extend(.a .a li); } .a { .a li { p: 3; } } .a.a { > .a { .m(); &:extend(.a .a li); .b { } } } .r:extend(.a.a all) {}',
    '.a .a li, .a.a > .a, .r > .a { p: 3; }',
    '.a .a li, .a.a > .a, .r > .a { p: 3; }'
  ],
  [
    '.m() { &:extend(.t); } .t { p: 3; } .b { .a { .m(); .c { } } } .r:extend(.b all) {}',
    '.t, :is(.b, .r) .a { p: 3; }',
    '.t, :is(.b, .r) .a { p: 3; }'
  ],
  [
    '.m() { .i { z: 1; } } .b { .a { x: 1; .m(); .c { y: 1 } } } .r:extend(.b all) {} .n() { .q:extend(.b .a .i all) {} } .n();',
    ':is(.b, .r) .a { x: 1; } :is(.b, .r) .a .i, .q { z: 1; } :is(.b, .r) .a { .c { y: 1; } }',
    ':is(.b, .r) .a { x: 1; } :is(.b, .r) .a .i, .q { z: 1; } :is(.b, .r) .a .c { y: 1; }'
  ],
  [
    '.c1 { &:extend(.c1.c5 all); &.c5 { p: 1; .c6 { &:extend(.c1.c5); } } }',
    '.c1 { &.c5, &, &.c5 .c6 { p: 1; } } .c1 .c6 { p: 1; }',
    '.c1.c5, .c1, .c1.c5 .c6, .c1 .c6 { p: 1; }'
  ],

  // `&-k` under `.a.x` is `.a.x-k`: the class `.a`, and a class that is not `.x`.
  [
    '.a.x { &-k { c: 1 } } .z:extend(.a all) {}',
    ':is(.a, .z).x-k { c: 1; }',
    ':is(.a, .z).x-k { c: 1; }'
  ],
  [
    '.a.x { &-k { c: 1 } } .z:extend(.a.x-k) {}',
    '.a.x-k, .z { c: 1; }',
    '.a.x-k, .z { c: 1; }'
  ],
  [
    '.a.x { &-k { c: 1 } } .z:extend(.x-k all) {}',
    '.a.x-k, .a.z { c: 1; }',
    '.a.x-k, .a.z { c: 1; }'
  ],
  [
    '.p .a.x { &-k.q { c: 1; .j { d: 1 } } } .z:extend(.a all) {}',
    '.p :is(.a, .z).x-k.q { c: 1; } .p :is(.a, .z).x-k.q .j { d: 1; }',
    '.p :is(.a, .z).x-k.q { c: 1; } .p :is(.a, .z).x-k.q .j { d: 1; }'
  ],
  [
    'li.x { .b&-k { c: 1 } } .z:extend(li all) {}',
    'li.x-k.b, .z.x-k.b { c: 1; }',
    'li.x-k.b, .z.x-k.b { c: 1; }'
  ],
  [
    '.a.x { &-k { c: 1 } } .z:extend(.x all) {}',
    '.a.x-k { c: 1; }',
    '.a.x-k { c: 1; }'
  ],

  // A rule a written extend already raised takes the header a placed one gives it.
  [
    '.a { .b { p: 1; .c { x: 1 } } } .y .z:extend(.a .b all) {} .m() { .q:extend(.a .b all) {} } .m();',
    '.a .b, .y .z, .q { p: 1; .c { x: 1; } }',
    '.a .b, .y .z, .q { p: 1; } :is(.a .b, .y .z) .c, .q .c { x: 1; }'
  ]
];

const render = async (source: string, collapseNesting: boolean): Promise<string> =>
  (await new Compiler({ output: { collapseNesting } }).renderString(source, { filePath: 'entry.less', extension: '.less' })).replace(/\s+/gu, ' ').trim();

describe('an extend of an exact extender', () => {
  for (const [source, nested, flat] of rows) {
    for (const [collapseNesting, expected] of [[false, nested], [true, flat]] as const) {
      it(`${source} (collapseNesting: ${String(collapseNesting)})`, async () => {
        expect(await render(source, collapseNesting)).toBe(expected);
      });
    }
  }

  const placedAtRule = '.mx() { m: 1; @supports (a: b) { m: 2; } } .btn { p: 1; .mx(); .k { q: 1 } } .link:extend(.btn) {}';

  it('gives the extender an at-rule a mixin places, in nested output', async () => {
    expect(await render(placedAtRule, false)).toBe('.btn { p: 1; m: 1; @supports (a: b) { m: 2; } .k { q: 1; } } .link { p: 1; m: 1; @supports (a: b) { m: 2; } }');
  });

  // The target is written alone there.
  it.fails('gives the extender an at-rule a mixin places, in flat output', async () => {
    expect(await render(placedAtRule, true)).toBe('.btn, .link { p: 1; m: 1; } @supports (a: b) { .btn, .link { m: 2; } } .btn .k { q: 1; }');
  });

  it('keeps the separators of a split block under compress', async () => {
    const css = await new Compiler({ output: { collapseNesting: false, compress: true } })
      .renderString('.btn { p+: 1; p+: 2; .k { q: 1 } @media print { p: 3; --c: 4; .j { z: 1 } @supports (a: b) { r: 5; } } s: 6; } .link:extend(.btn) {}', { filePath: 'entry.less', extension: '.less' });
    expect(css).toBe('.btn{p:1, 2;.k{q:1}@media print{p:3;--c: 4;.j{z:1}@supports(a:b){r:5}}s:6}.link{p:1, 2;@media print{p:3;--c: 4;@supports(a:b){r:5}}s:6}');
  });
});
