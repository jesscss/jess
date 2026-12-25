---
"@jesscss/core": patch
"@jesscss/jess-parser": patch
"@jesscss/compiler": patch
---

`.jess` takes `@-import` inside a block, such as `@media print { @-import "./print.jess"; }`, and a `.less` import with a media query, or written in a block, now converts to it. `@-compose` stays top level only: one in an `$if`, `$while` or `if()` body is now an error too.

A sheet imported again where its CSS is already written, as in `.a { @import "lib"; } .a { @import "lib"; }`, a loop or a mixin called twice, still gives that scope its variables and mixins.
