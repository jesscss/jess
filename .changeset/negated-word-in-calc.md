---
"@jesscss/core": patch
"@jesscss/less-parser": patch
---

In `.less`, a minus right after a unit is a minus whatever follows it. `2px-@var` with `@var: 1px` wrote `2px- 1px`; it is `1px`, as `2-@var` and `2px-1px` already were. So are `2px-(1px)`, `2px-.5px`, `2px--1px` and `2px- @var`.

A minus in front of a variable that holds a word or a quoted string is an error inside `calc()` and other functions too. `@name: gap; .a { width: calc(1px + -@name); }` wrote `calc(1px + -1 * gap)`, which browsers ignore. An error about `-@name` now points at it; it pointed at the first line of the file.
