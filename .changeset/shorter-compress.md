---
'@jesscss/core': patch
---

`compress` writes smaller CSS. `rgb()` and `rgba()` become a hex or a name when that is shorter and the same color (`rgba(0, 0, 0, .65)` is `#000000a6`), and `url("a.png")` and `[type="text"]` lose quotes they don't need.
