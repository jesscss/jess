---
'@jesscss/core': patch
'@jesscss/less-parser': patch
---

Less: under `math: parens-division` (the default), the math on each side of a slash is calculated. Only the division waits for parentheses: `12px / 1 + 1` is `12px / 2`, and `font: @size*1.2/1.5 Arial` with `@size: 12px` is `font: 14.4px / 1.5 Arial`. Before, any math beside an undivided slash was written out unchanged, which browsers ignore.
