---
"@jesscss/core": patch
"@jesscss/less-parser": patch
---

A mixin's argument can be a namespaced mixin call, `.card(#theme.dark())`, or a lookup on a call, `.card(.sizes()[@gap])`. `@less.each()` takes a namespaced call too. The warning for math such as `100% - 10px` says that it was written as `calc()`.
