---
"@jesscss/core": patch
"@jesscss/less-parser": patch
---

`@import "theme" layer(base) supports(display: grid) screen;` loads a Less file into the layer, feature query and media query you name. Each condition is optional, in CSS's order. `layer` and `supports()` on a Less file were errors. A CSS `@import` after one keeps the order of the layers.

A CSS `@import` written inside a block, or in a file imported into one, now warns: browsers ignore it there.
