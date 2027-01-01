---
"@jesscss/core": patch
"@jesscss/less-parser": patch
---

In `.less`, a minus right after a unit is a minus whatever follows it. `2px-@var` with `@var: 1px` wrote `2px- 1px`; it is `1px`, as `2-@var` and `2px-1px` already were. So are `2px-(1px)`, `2px-.5px`, `2px--1px` and `2px- @var`.

A minus in front of a variable that holds a word or a quoted string is an error inside `calc()` and other functions too. `@name: gap; .a { width: calc(1px + -@name); }` wrote `calc(1px + -1 * gap)`, which browsers ignore. An error about `-@name` now points at it; it pointed at the first line of the file.

A minus right after a unit is no part of a function's name either: `6px-floor(1.5px)` is `5px`.

Math kept as written because it has a bare `/` in it computes in the right order when something does compute it. With `@v: 4 / 2 + 5em`, `@v * 2` was `1.14em` and is `14em`, and `calc(1px + abs(3px - 4 / 4))` was `calc(1px + 0.25px)` and is `calc(1px + 2px)`. Parentheses around a variable that holds a division divide it: with `@v: 10px/2`, `(@v)` was written `(10px / 2)`, which is no CSS value, and is `5px`.

A comparison computes the math on both sides in every `math` mode, in a guard and in `if()`: `when (10px/2 = 5px)` matches. Two slash values compare as written, so `2/4 = 1/2` is false. A function that takes a number computes its whole argument: `percentage(1/2 + 1)` is `150%`.
