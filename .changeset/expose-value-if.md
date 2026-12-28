---
"@jesscss/core": patch
"@jesscss/compiler": patch
"@jesscss/fns": patch
"rollup-plugin-jess": patch
"vite-plugin-jess": patch
---

An `if()` whose condition reads an exposed variable compiles to a `var()` with the chosen value as its fallback, and `set()` and `vars()` decide it again: `@less.if((@theme = dark), white, black)` was the error `eval/expose-not-a-value`. `@less.boolean()` over an exposed variable works the same way.

Generated custom properties are named with a short key for the stylesheet's path and one for the calculation, such as `--brand-lightness-gg8qx-13wg` (was `--brand-lightness`), so the stylesheets of a project no longer set each other's. Two packages built separately from the same relative path have the same key.

`set()` works out a value that depends on several exposed variables from what the element holds of the ones it is not given, inherited values included, rather than from the stylesheet's own values. `vars()` is unchanged. A stylesheet's own `rgb()` or `hsl()` color no longer makes `vars()` and `set()` throw when a calculation reads it.
