---
"@jesscss/compiler": patch
"@jesscss/core": patch
"@jesscss/fns": patch
"rollup-plugin-jess": patch
---

`@jesscss/compiler/page-module` writes the script that gives a page `vars()` and `set()` for a stylesheet with `@expose`. The Rollup and Vite plugins use it, and other tools can.
