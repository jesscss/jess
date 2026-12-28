---
"@jesscss/core": patch
"rollup-plugin-jess": patch
"vite-plugin-jess": patch
---

Under Vite, a stylesheet's imports follow the aliases of the Vite config: `@import "@/theme.less"`, `@import "~pkg/theme.less"`. A Jess plugin can do the same with the new `renameImport(specifier)`, which gives the name to look for instead. `require('vite-plugin-jess')` works.
