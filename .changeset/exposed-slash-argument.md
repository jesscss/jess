---
'@jesscss/core': patch
---

Less: with `@expose n;`, `@less.percentage(@n / 2)` follows `set({ n })`. The stylesheet was right, but the page was given `n` and `2` as two values, so `set()` failed with "expected Dimension, got List". Every function that takes a number now gets the division, as it does in the compile.
