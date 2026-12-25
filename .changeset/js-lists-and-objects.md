---
"@jesscss/core": patch
"@jesscss/plugin-less-compat": patch
---

The list or map a function from a `@use`d JavaScript file returns works wherever a value goes: `@sizes.pads(6px)[lg]`, `@less.each(@sizes.steps(), { … })`, `.mixin(@sizes.steps()...)`. A function's result can also build a selector or property name. A list held in a variable or passed to a mixin can be read by position, `@list[2]`, and a variable calls the function once.
