---
"@jesscss/core": patch
"@jesscss/fns": patch
"@jesscss/plugin-js": patch
"rollup-plugin-jess": patch
"@jesscss/plugin-less-compat": patch
"@jesscss/compiler": patch
"@jesscss/diagnostics-core": patch
---

**Breaking:** a function from a `@use`d JavaScript file receives the compiler's nodes instead of Less 4 objects, the same from `.less`, `.scss` and `.jess`. A size is `size.number` and `size.unit`, not `size.value`, and `${size}` is its CSS. Make a value with `dimension()`, `color()`, `quoted()`, `keyword()`, `list()` or `collection()` from `@jesscss/core`, which a script can import without installing it. These replace `makeDimension()` and the other `make…` names, which are gone, and `Keyword.text` is now `Keyword.value`. A function returns a node, text, a number, a boolean, nothing, or an array of these, which is a comma-separated list. A node can also be written by hand or copied, `{ ...size, number: 8 }`. An object that is no node is an error that names the function. `@plugin` functions still get Less 4 objects.
