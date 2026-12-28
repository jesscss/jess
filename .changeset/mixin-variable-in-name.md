---
"@jesscss/core": patch
---

A variable a mixin call gives its caller can name a rule beside the call: `.sizes(); .col-@{n} { … }` said `@n` was undefined. The rule can be called as a mixin under the name it is written with, also where the call that names it is in the same mixin body.
