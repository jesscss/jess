---
"@jesscss/core": patch
---

`--x: @bg` writes `@bg` as text, since a custom property can hold any text. It now warns when `@bg` is a variable, and says to write `@{bg}` for its value.
