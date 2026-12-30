---
"@jesscss/core": patch
---

With nesting turned off, a rule now has the same priority it has in nested CSS:

- Rules nested inside an extended rule: `.b.k { .p {} } #x:extend(.b all) {}` prints `:is(.b.k, #x.k) .p`, not `.b.k .p, #x.k .p`. Some of them were missing the extending selector altogether, such as `&:not(&.off)`.
- A lone `&` under parents of different priority: `h1, .h1 { & {} }` prints `:is(h1, .h1)`.

Also fixed, in nested output: `.n { .a { && {} } }` in a stylesheet that uses `:extend()` printed the full selector inside `.n`, so it matched nothing.
