---
"@jesscss/core": patch
---

A file you import is written even if a `(reference)` import brought it in earlier. `@import (reference) "theme"; @import "buttons";` left out the CSS of `buttons` when `theme` imports it too.

A file that `@import`s one you have already composed gets its variables and mixins. It was an error that a name was not found.

A file composed twice with different `with` values has the names of the files it imports both times.
