---
"@jesscss/core": patch
"@jesscss/less-parser": patch
---

`@import "theme" layer(base) supports(display: grid) screen;` loads a Less file into the layer, feature query and media query you name. Each condition is optional, in CSS's order. `layer` and `supports()` on a Less file were errors.
