---
"@jesscss/core": patch
"@jesscss/plugin-less-compat": patch
---

A function from a `@use`d JavaScript file can return an array, which is a list, or an object, which is a map: `@sizes.pads(6px)[lg]`, `@less.each(@sizes.steps(), { … })`, `.mixin(@sizes.steps()...)`. Its result can also build a selector or property name. A list held in a variable or passed to a mixin can be read by position, `@list[2]`, and a variable calls the function once.
