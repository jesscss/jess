---
"@jesscss/style-resolver": patch
"@jesscss/scss-parser": patch
"@jesscss/plugin-scss": patch
---

A `.scss` import finds the files Sass finds: `foo.v2` is `foo.v2.scss`, `foo` can be `foo.css` or `foo/index.css`, and `@import` prefers `foo.import.scss`. `@import "foo" screen` and `@import url(foo)` stay in the CSS. A `.sass` file is an error that says its syntax is not read.
