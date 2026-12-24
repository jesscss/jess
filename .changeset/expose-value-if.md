---
"@jesscss/core": patch
"@jesscss/compiler": patch
"@jesscss/fns": patch
"rollup-plugin-jess": patch
"vite-plugin-jess": patch
---

An `if()` whose condition reads an exposed variable compiles to a `var()` with the chosen value as its fallback, and `set()` and `vars()` decide it again: `@less.if((@theme = dark), white, black)` was the error `eval/expose-not-a-value`. `@less.boolean()` over an exposed variable works the same way.

Generated custom properties are named with a short key for the stylesheet's path and one for the calculation, such as `--brand-lightness-gg8qx-13wg` (was `--brand-lightness`), so two stylesheets on one page no longer set each other's.
