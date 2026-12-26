---
"@jesscss/core": patch
"@jesscss/less-parser": patch
---

`@compose … with { … }` and `set { … }` take a map written in place, such as `@sizes: { sm: 4px; }`. A block that holds anything but variables is now an error. It used to be written out as a rule named `with`.

`!important` after a composed mixin call (`@theme.lift() !important;`) or a detached ruleset call (`@rules() !important;`) marks everything the call writes.
