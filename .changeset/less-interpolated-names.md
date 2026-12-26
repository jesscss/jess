---
"@jesscss/core": patch
"@jesscss/less-parser": patch
---

`@{…}` works in the name of a `@keyframes` or `@container` rule, such as `@keyframes fade-@{name}`, and in a string inside a custom property, such as `--icon: url("@{file}.svg")`. In a custom property the string used to be written out as it was, `@{file}` included.
