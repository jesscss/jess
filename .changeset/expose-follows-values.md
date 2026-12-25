---
"@jesscss/core": patch
"@jesscss/compiler": patch
"@jesscss/fns": patch
"@jesscss/plugin-js": patch
"@jesscss/plugin-less-compat": patch
"rollup-plugin-jess": patch
"vite-plugin-jess": patch
---

An exposed variable is followed through everything a property's value is made from: other variables (`@link: @brand` changes with `@brand`), mixin arguments, lists, text and URLs (`"Hi @{name}"`), math on two exposed colors, and nested function calls.

A function from your own JavaScript file (`@use "./sizes.js"`) can take an exposed variable. It is bundled into the page's script and `set()` runs it again. An `async` function, or a file that imports something only Node or Deno has, is an error.

An exposed variable in the path of an `@import` or `@compose`, or given to a `@plugin` function, is now an error at the variable; it compiled before and never changed. A descriptor in `@font-face` or `@property` is an error too, since browsers ignore `var()` there.

`set()` and `vars()` refuse an `rgb()` or `hsl()` that CSS does not have, such as `rgb(1, 2 3)`, and the message names the variable.
