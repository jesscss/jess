---
"@jesscss/core": patch
"@jesscss/plugin-less": patch
---

`urlArgs` is added to a quoted CSS `@import` (`@import "a.css"`) as it is to `@import url(a.css)`. A quoted name with a variable in it (`@import "@{dir}/a.css"`) gets `rootpath`, `rewriteUrls` and `urlArgs` too.
