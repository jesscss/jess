---
"@jesscss/core": patch
---

Fixes found by loading published Less libraries in a browser:

- A root `& { … }` in a `.less` file only scopes variables, so nested output no longer wraps its rules in `& { … }`. A rule for `html` or `:root` matched nothing in the wrapper, which lost Semantic UI's base font size. Declarations of its own are written in `& { … }` in both outputs, those of an at-rule or an imported stylesheet in it too: `& { @media print { color: red; } }` is `@media print { & { color: red; } }`, where a browser ignored the bare declaration.
- `@keyframes`, `@font-face`, `@page` and the other at-rules CSS does not allow inside a style rule are now written outside it in nested output too. Browsers dropped them.
- `@media (max-width: (@w))` prints `(max-width: 767px)`, not `(max-width: (767px))`.
- A rule whose `when` guard fails no longer applies its `:extend()`.
- With `math: 'always'`, `font: 14px/1 Arial` keeps its slash instead of dividing.
- With nesting turned off, a rule in a root `& { … }` no longer prints `& .a` when the stylesheet uses `:extend()`.
- A rule that holds an `@import (reference)` keeps the declarations before the import when the stylesheet uses `:extend()`.
- Comments between the rules of a stylesheet imported inside a rule are kept.
- An `@import (reference)` written inside a rule or a root `& { … }`, in a stylesheet that uses `:extend()`, no longer fails when a mixin is called before the import that defines it, and its CSS imports are not written.
