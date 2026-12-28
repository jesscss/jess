---
"@jesscss/less-parser": patch
"@jesscss/core": patch
---

A Less variable now works in a pseudo-class inside another: `.row:not(:nth-child(@{n}n + 1))`, `:not(:lang(@{l}))`, `:is(:host(@{sel}))`. These were syntax errors, and in `:global(:is(.@{name}))` the name was left out of the CSS.
