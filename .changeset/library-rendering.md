---
"@jesscss/core": patch
"@jesscss/less-parser": patch
---

Fixes found by loading published Less libraries in a browser:

- A root `& { … }` in a `.less` file only scopes variables, so nested output no longer wraps its rules in `& { … }`. Semantic UI's styles did not match with the wrapper.
- `@keyframes`, `@font-face`, `@page` and the other at-rules CSS does not allow inside a style rule are now written outside it in nested output too. Browsers dropped them.
- `@media (max-width: (@w))` prints `(max-width: 767px)`, not `(max-width: (767px))`.
- A rule whose `when` guard fails no longer applies its `:extend()`.
- With `math: 'always'`, `font: 14px/1 Arial` keeps its slash instead of dividing.
- With nesting turned off, a rule in a root `& { … }` no longer prints `& .a` when the stylesheet uses `:extend()`.
