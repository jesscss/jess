---
"@jesscss/core": patch
---

With nesting turned off, a rule now has the same priority and order it has in nested CSS:

- Rules nested inside an extended rule: `.b.k { .p {} } #x:extend(.b all) {}` prints `:is(.b.k, #x.k) .p`, not `.b.k .p, #x.k .p`. Some of them were missing the extending selector altogether, such as `&:not(&.off)`.
- A lone `&` under parents of different priority: `h1, .h1 { & {} }` prints `:is(h1, .h1)`.
- Rules and declarations in a nested at-rule: `.a, #b { .c { @media print { x: y } } }` prints `:is(.a, #b) .c` in the `@media` block too.
- A declaration written after a rule in a nested at-rule stays after it: `.a { @media print { &.b { x: 1 } x: 2 } }`.

Also fixed, in nested output: `.n { .a { && {} } }` in a stylesheet that uses `:extend()` printed the full selector inside `.n`, so it matched nothing.
