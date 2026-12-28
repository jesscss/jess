---
"@jesscss/core": patch
---

`@compose` gives you a module's plain class and id rules, the mixins inside an id rule, and the members of the sheets it `@import`s. With `as *`, a module's mixins use the module's own imports. `@theme.pad(@size)` reads `@size` where you write it. `with` and `set` take a variable that holds a map or a list. A map reaches a mixin through an alias (`@a: @sizes; .m(@a);`) or a member (`.m(@sizes[@md])`).

With `as *`, a module's plain `.row` rule now runs together with your own `.row()` mixin, as it does with `@import`.

A composed module's mixin no longer reads the variables and mixins of the stylesheet that calls it: pass them in as arguments.
