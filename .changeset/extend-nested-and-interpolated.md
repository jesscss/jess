---
"@jesscss/core": patch
"@jesscss/less-parser": patch
---

Three `:extend()` fixes. A chain of `all` extends reaches a nested rule (`.navbar { .btn {} }` by `.primary:extend(.btn all)` and `.cta:extend(.primary all)`), where nested output used to lose `.cta`. `:extend(.btn-primary all)` matches `.btn-@{name}.active`. In flattened output, an extender is no longer lost from an `@media` or `@supports` that a mixin writes.
