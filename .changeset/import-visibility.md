---
"@jesscss/core": patch
---

`@import "lib" screen;` declares the sheet's variables and mixins in the importing sheet; the media query applies to its CSS only. An `if()` (`$if`, `@if`) at the top level of an imported sheet declares its arm's variables and mixins there too, in source order, as one written in the importing sheet does.
