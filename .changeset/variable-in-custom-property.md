---
"@jesscss/core": patch
"@jesscss/less-parser": patch
---

`--x: @bg` writes `@bg` as text, since a custom property can hold any text. It now warns, and says to write `@{bg}` for the variable's value.
