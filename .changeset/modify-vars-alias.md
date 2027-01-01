---
"@jesscss/compiler": patch
"@jesscss/patch-css": patch
"rollup-plugin-jess": patch
"vite-plugin-jess": patch
---

A stylesheet with `@expose` also exports `modifyVars()`, for pages that called Less 4's `less.modifyVars()`. It is `set()`, and also takes a variable's own name: `modifyVars({ '@gap-size': '4px' })` is `set({ gapSize: '4px' })`.
