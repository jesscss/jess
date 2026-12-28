---
"@jesscss/core": patch
---

Every CSS `@import` is written at the top of the output in the order you wrote it. One with a web address, such as a Google Fonts URL, used to come after the `.css` ones, or after a rule, where browsers ignore it. A `@layer a, b;` before an import stays before it.
