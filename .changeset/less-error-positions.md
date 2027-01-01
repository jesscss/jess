---
"@jesscss/core": patch
"@jesscss/less-parser": patch
---

A Less syntax error inside a rule, a mixin, an at-rule or a detached ruleset is reported where the text stops making sense. It was reported at the start of the outermost rule, often line 1. A missing `}` is still reported at the end of the file.
