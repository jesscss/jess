---
"@jesscss/style-resolver": patch
"@jesscss/scss-parser": patch
"@jesscss/plugin-scss": patch
---

A `.scss` import finds the files Sass finds: `foo.v2` is `foo.v2.scss`, and `foo` can be `foo.css` or `foo/index.css`. `@import "foo" screen` and `@import url(foo)` stay in the CSS. A `.sass` file is an error that says its syntax is not read.
