---
"@jesscss/core": patch
"@jesscss/less-parser": patch
"@jesscss/parser-shared": patch
---

`@compose … with { … }` and `set { … }` take a map written in place, such as `@sizes: { sm: 4px; }`. A block that holds anything but variables is now an error. It used to be written out as a rule named `with`.

`!important` after a composed mixin call (`@theme.lift() !important;`) or a detached ruleset call (`@rules() !important;`) marks everything the call writes.

`@{theme.gap}` reads a member of a composed module in a string, a selector, a property name, a custom property or an at-rule.

A call such as `@rules()` or `@theme.lift()` with no `;` is now an error, unless it is last in its block. What followed it used to be written into the CSS as part of an at-rule, or, before another at-rule, the call ran.
