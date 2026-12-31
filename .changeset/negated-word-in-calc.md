---
"@jesscss/core": patch
"@jesscss/less-parser": patch
---

In `.less`, a minus in front of a variable that holds a word or a quoted string is an error inside `calc()` and other functions too. `@name: gap; .a { width: calc(1px + -@name); }` wrote `calc(1px + -1 * gap)`, which browsers ignore. An error about `-@name` now points at it; it pointed at the first line of the file.
