---
"@jesscss/core": patch
"@jesscss/fns": patch
"@jesscss/css-parser": patch
"@jesscss/less-parser": patch
"@jesscss/scss-parser": patch
"@jesscss/jess-parser": patch
"@jesscss/plugin-less-compat": patch
"rollup-plugin-jess": patch
---

**Breaking:** a node's text as written is `raw`, on parsed nodes and on the values a function is given. It was `src` on the first and `bytes` on the second. A parsed `Keyword` and `Any` now have `value` too, as they do in a function.

A quoted string that spells an operator is no longer read as one: SCSS `$prefix + "-" + $name` is `x-y`, and was an error.
