---
"@jesscss/core": patch
"@jesscss/plugin-js": patch
"rollup-plugin-jess": patch
---

Text from JSON or a JavaScript module that is a number, such as `"500"`, works where a number is needed: `(@tokens.weight + 100)`, `@less.ceil(@tokens.size)`, `@tokens.weight > 400`. Printed or compared with a map's keys, it is still text.

In a JavaScript function, `operate()` and `compare()` take text and numbers as well as nodes (`operate('+', size, '4px')`), and a constructor given the wrong thing, such as `color('red')`, says how to call it.

A `deno.json` or `deno.jsonc` with comments, trailing commas or an `importMap` keeps its import names in a stylesheet's scripts.
