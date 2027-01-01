---
"@jesscss/core": patch
---

A mixin call runs the definitions of the nearest scope that has one for its arguments, and no longer also those of every scope around it. Importing Bootstrap 3 wrote 20 MB of CSS, as its grid mixins each define a helper of one name. A nested rule or mixin now hides one of its name further out: in `.active() { a: b; } .nav { .active { c: d; } .item { .active(); } }`, `.item` gets `c: d`.
