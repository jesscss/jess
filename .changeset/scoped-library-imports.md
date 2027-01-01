---
"@jesscss/core": patch
---

A library imported inside a rule, `.scope { @import "library"; }` or `& { @import "library"; }`, compiles to what the library is on its own, scoped:

- A stylesheet it imports can use a mixin or a variable that a later one defines. Bootstrap 3 failed with `".pull-left()" is undefined in this scope`.
- An `:extend()` in a stylesheet that the library imports applies, whether or not anything else extends. Bootstrap's `.row` and `.container` lost their clearfix. An `:extend()` that names a rule exactly gets that rule's own declarations in nested output too.
- Comments and unknown at-rules hidden by `(reference)` are no longer printed, and a hidden rule that extends another one stays hidden.
- With nesting turned off, an `@import (inline)` file and the rules an `:extend()` shows from a `(reference)` import are written in source order, and an `@import (inline)` in a stylesheet from another folder is found.
- A hidden `(reference)` rule next to a visible one with the same selector no longer hides it or prints with it.
- `.scope { @import (reference) "library"; .btn:extend(.btn all) {} }` shows all of `.btn`, its own declarations too.
- A mixin that is never called may hold an `@import` of a file that does not exist or does not parse.
