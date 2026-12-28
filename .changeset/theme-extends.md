---
"@jesscss/core": patch
---

Two files that `@compose` one module with different `with` values no longer add their extends to each other's copy: `.dark:extend(.lib)` in a dark theme stays out of the light theme's copy.
