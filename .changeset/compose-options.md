---
"@jesscss/less-parser": patch
"@jesscss/core": patch
---

In Less, `@compose` takes what `@import` takes: the options (`@compose (reference) "theme";`) and the conditions (`@compose "print" print;`, `layer()`, `supports()`).

End a `@compose` with `;` now, as you do an `@import`, unless it ends in a `with` or `set` block.

Composing a file twice with the same `with` values writes its CSS once, in `.jess` too.

You can use what a composed file's mixin gives, as you can with `@import`: `width: @theme.size(2)[@w];`, `@sizes: @theme.size(2);`, `.box(@theme.size(2));` and `@less.each(@theme.sizes(), { … });`.
