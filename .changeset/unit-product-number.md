---
"@jesscss/core": patch
"jess": patch
---

Multiplying or dividing two units into one CSS doesn't have is written as its number, with a warning: `(10px / 14) * 8px` is `5.714285714px`. It was a `calc()` that browsers drop. `100% - 10px` is still `calc(100% - 10px)`. The warning names the current `unitMode`, what was output, and how to fix the math.
