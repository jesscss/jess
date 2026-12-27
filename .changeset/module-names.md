---
"@jesscss/core": patch
---

Two modules with one name in a stylesheet, such as `@compose "./buttons/index.less"; @compose "./cards/index.less";`, are an error (`compose/name-taken`); the second used to replace the first without a message. `@theme > .mixin();` on a composed module is an error that gives the right spelling, `@theme.mixin();`; it was written into the CSS.
