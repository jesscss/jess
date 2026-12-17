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
  ],
  [
    '.m() { @layer { &.k { a: 1; } } b: 2; } .card { .btn { p: 1; .head { .m(); } q: 2; } } .link:extend(.btn .head all) {} .my .tab:extend(.card .btn) {}',
    '.card { .btn { p: 1; } } .my .tab { p: 1; } @layer { .card { .btn .head.k, .link.k { a: 1; } } } .card { .btn .head, .link { b: 2; } .btn { q: 2; } } .my .tab { q: 2; }',
    '.card .btn, .my .tab { p: 1; } @layer { .card .btn .head.k, .card .link.k { a: 1; } } .card .btn .head, .card .link { b: 2; } .card .btn, .my .tab { q: 2; }'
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

/** A rule raised where something before it was written outside all its blocks stays in the parents the match leaves it. */
const raisedAfterHoist: Row[] = [
  [
    '.states() { &-icon { w: 1; } &:hover { p: 1; } } .card { .head { .btn { .states(); } } } .link:extend(.head .btn all) {}',
    '.card .head .btn-icon { w: 1; } .card { .head .btn:hover, .link:hover { p: 1; } }',
    '.card .head .btn-icon { w: 1; } .card .head .btn:hover, .card .link:hover { p: 1; }'
  ],
  [
    '@s: { &-icon { w: 1; } &:hover { p: 1; } }; .card { .head { .btn { @s(); } } } .link:extend(.head .btn all) {}',
    '.card .head .btn-icon { w: 1; } .card { .head .btn:hover, .link:hover { p: 1; } }',
    '.card .head .btn-icon { w: 1; } .card .head .btn:hover, .card .link:hover { p: 1; }'
  ],
  [
    '@s: { @layer { x: 1; } &:hover { p: 1; } }; .card { .head { .btn { @s(); } } } .link:extend(.head .btn all) {}',
    '@layer { .card { .head .btn, .link { x: 1; } } } .card { .head .btn:hover, .link:hover { p: 1; } }',
    '@layer { .card .head .btn, .card .link { x: 1; } } .card .head .btn:hover, .card .link:hover { p: 1; }'
  ],
  [
    '.card { .head { .btn { each(a b, { &-icon { w: 1; } &:hover { p: @value; } }); } } } .link:extend(.head .btn all) {}',
    '.card .head .btn-icon { w: 1; } .card { .head .btn:hover, .link:hover { p: a; } } .card .head .btn-icon { w: 1; } .card { .head .btn:hover, .link:hover { p: b; } }',
    '.card .head .btn-icon { w: 1; } .card .head .btn:hover, .card .link:hover { p: a; } .card .head .btn-icon { w: 1; } .card .head .btn:hover, .card .link:hover { p: b; }'
  ],
  [
    '.card { .head { .btn { each(a, { @layer { x: 1; } &:hover { p: @value; } }); } } } .link:extend(.head .btn all) {}',
    '@layer { .card { .head .btn, .link { x: 1; } } } .card { .head .btn:hover, .link:hover { p: a; } }',
    '@layer { .card .head .btn, .card .link { x: 1; } } .card .head .btn:hover, .card .link:hover { p: a; }'
  ],
  [
    '.states() { &-icon { w: 1; } &:hover { p: 1; } } .page { .card { .head { .btn { .states(); } } } } .link:extend(.head .btn all) {}',
    '.page .card .head .btn-icon { w: 1; } .page { .card { .head .btn:hover, .link:hover { p: 1; } } }',
    '.page .card .head .btn-icon { w: 1; } .page .card .head .btn:hover, .page .card .link:hover { p: 1; }'
  ],
  [
    '.states() { &.k { a: 1; @layer { .z { c: 3; } } } } .card { .head { .btn { .states(); } } } .link:extend(.head .btn all) {}',
    '.card { .head .btn.k, .link.k { a: 1; } } @layer { .card { .head .btn.k, .link.k { .z { c: 3; } } } }',
    '.card .head .btn.k, .card .link.k { a: 1; } @layer { .card .head .btn.k .z, .card .link.k .z { c: 3; } }'
  ],
  [
    '.card { .head { .btn { @layer { .k { c: 3; } } } } } .link:extend(.head .btn all) {} .alt:extend(.head .btn .k all) {}',
    '@layer { .card { .head .btn .k, .link .k { c: 3; } } }',
    '@layer { .card .head .btn .k, .card .link .k { c: 3; } }'
  ],
  [
    '.card { .head { .btn { @layer { .k { @layer { .z { d: 1; } } } } } } } .link:extend(.head .btn all) {} .alt:extend(.head .btn .k .z all) {}',
    '@layer { @layer { .card { .head .btn .k .z, .link .k .z { d: 1; } } } }',
    '@layer { @layer { .card .head .btn .k .z, .card .link .k .z { d: 1; } } }'
  ]
];

/** A name built with `&` in a raised rule keeps every parent it is written in. */
const nameInRaised: Row[] = [
  [
    '.card { .btn { &-icon { w: 1; } } } .link:extend(.card .btn all) {}',
    '.card .btn-icon { w: 1; }',
    '.card .btn-icon { w: 1; }'
  ],
  [
    '.card { .btn { p: 1; &__icon { w: 1; &:hover { w: 2; } } p: 2; } } .link:extend(.card .btn all) {}',
    '.card .btn, .link { p: 1; } .card .btn__icon { w: 1; } .card .btn__icon:hover { w: 2; } .card .btn, .link { p: 2; }',
    '.card .btn, .link { p: 1; } .card .btn__icon { w: 1; } .card .btn__icon:hover { w: 2; } .card .btn, .link { p: 2; }'
  ],
  [
    '.card { .head { .btn { &-icon { w: 1; } } } } .link:extend(.head .btn all) {}',
    '.card .head .btn-icon { w: 1; }',
    '.card .head .btn-icon { w: 1; }'
  ],
  [
    '.card { .head { .btn { &-icon { w: 1; } } } } .link:extend(.card .head .btn all) {}',
    '.card .head .btn-icon { w: 1; }',
    '.card .head .btn-icon { w: 1; }'
  ],
  [
    '.m() { &-icon { w: 1; } } .card { .btn { .m(); } } .link:extend(.card .btn all) {}',
    '.card .btn-icon { w: 1; }',
    '.card .btn-icon { w: 1; }'
  ],
  [
    '.m() { &-icon { w: 1; } } .card { .head { .btn { .m(); } } } .link:extend(.head .btn all) {}',
    '.card .head .btn-icon { w: 1; }',
    '.card .head .btn-icon { w: 1; }'
  ],
  [
    '.m() { .btn { &-icon { w: 1; } } } .card { .m(); } .link:extend(.card .btn all) {}',
    '.card .btn-icon { w: 1; }',
    '.card .btn-icon { w: 1; }'
  ],
  [
    '.card, .box { .btn { &-icon { w: 1; } } } .link:extend(.card .btn all) {}',
    '.card .btn-icon, .box .btn-icon { w: 1; }',
    '.card .btn-icon, .box .btn-icon { w: 1; }'
  ],
  [
    '.card { .btn { &-icon { w: 1; } } } .link:extend(.card .btn-icon all) {}',
    '.card .btn-icon, .link { w: 1; }',
    '.card .btn-icon, .link { w: 1; }'
  ],
  [
    '.card { .btn { p: 1; &-icon { w: 1; } } } .link:extend(.card .btn all, .card .btn-icon all) {}',
    '.card .btn, .link { p: 1; } .card .btn-icon, .link { w: 1; }',
    '.card .btn, .link { p: 1; } .card .btn-icon, .link { w: 1; }'
  ],
  [
    '.card { .btn { @media print { &-icon { w: 1; } } } } .link:extend(.card .btn all) {}',
    '@media print { .card .btn-icon { w: 1; } }',
    '@media print { .card .btn-icon { w: 1; } }'
  ]
];

/** A mixin places an extend in an at-rule of the rule it extends: an exact extender still gets no child rule of it. */
const placedInOwnAtRule: Row[] = [
  [
    '.m() { .tag:extend(.btn) { p: 1; } } .btn { @media print { p: 2; .m(); } p: 3; .icon { p: 4; } } .link:extend(.btn) {}',
    '.btn { @media print { p: 2; } } .link { @media print { p: 2; } } @media print { .btn .tag { p: 1; } } .btn { p: 3; .icon { p: 4; } } .link { p: 3; }',
    '@media print { .btn, .link { p: 2; } .btn .tag { p: 1; } } .btn, .link { p: 3; } .btn .icon { p: 4; }'
  ],
  [
    '.m() { .tag:extend(.card .btn) { p: 1; } } .card { .btn { @layer { p: 2; .m(); } p: 3; .icon { p: 4; } } } .link:extend(.card .btn) {}',
    '@layer { .card .btn { p: 2; } .link { p: 2; } .card .btn .tag { p: 1; } } .card .btn { p: 3; .icon { p: 4; } } .link { p: 3; }',
    '@layer { .card .btn, .link { p: 2; } .card .btn .tag { p: 1; } } .card .btn, .link { p: 3; } .card .btn .icon { p: 4; }'
  ],
  [
    '.l() { .link:extend(.btn) {} } .l(); .m() { .tag:extend(.btn) { p: 1; } } .btn { @media print { p: 2; .m(); } p: 3; .icon { p: 4; } }',
    '.btn { @media print { p: 2; } } .link { @media print { p: 2; } } @media print { .btn .tag { p: 1; } } .btn { p: 3; .icon { p: 4; } } .link { p: 3; }',
    '@media print { .btn, .link { p: 2; } .btn .tag { p: 1; } } .btn, .link { p: 3; } .btn .icon { p: 4; }'
  ]
];

const render = (source: string, collapseNesting: boolean, compress = false, extension = '.less'): Promise<string> =>
  new Compiler({ output: { collapseNesting, compress } }).renderString(source, { filePath: `entry${extension}`, extension });

const oneLine = (css: string): string => css.replace(/\s+/g, ' ').trim();

describe('nested output writes a raised rule at its source position', () => {
  describe.each([['a raised rule', raised], ['a split', split], ['where a split stands', splitPlace], ['an anonymous @layer', anonymousLayer], ['a raised rule after one written outside its blocks', raisedAfterHoist], ['a name built in a raised rule', nameInRaised], ['a rule extended from its own at-rule', placedInOwnAtRule]] as const)('%s', (_name, rows) => {
    it.each(rows)('%s', async (source, nested, flat) => {
      expect(oneLine(await render(source, false))).toBe(nested);
      expect(oneLine(await render(source, true))).toBe(flat);
    });
  });

  it('a raised rule after an anonymous @layer a mixin places keeps its outer parent', async () => {
    expect(oneLine(await render('.states() { @layer { x: 1; } &:hover { p: 1; } } .card { .head { .btn { .states(); } } } .link:extend(.head .btn all) {}', false)))
      .toBe('@layer { .card { .head .btn, .link { x: 1; } } } .card { .head .btn:hover, .link:hover { p: 1; } }');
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
