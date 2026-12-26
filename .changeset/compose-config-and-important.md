---
"@jesscss/core": patch
"@jesscss/less-parser": patch
"@jesscss/parser-shared": patch
---

`@compose … with { … }` and `set { … }` take a map written in place, such as `@sizes: { sm: 4px; }`. A block that holds anything but variables is now an error. It used to be written out as a rule named `with`.

`!important` after a composed mixin call (`@theme.lift() !important;`) or a detached ruleset call (`@rules() !important;`) marks everything the call writes.

`@{theme.gap}` reads a member of a composed module wherever `@{…}` works: in a string, a selector, a property name, a custom property or an at-rule.

`@rules()` without its `;`, followed by more on the next line, is now an error. It used to be written into the CSS.
