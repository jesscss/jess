---
'@jesscss/plugin-less-compat': patch
'@jesscss/plugin-less': patch
'@jesscss/plugin-js': patch
'@jesscss/compiler': patch
'@jesscss/core': patch
---

Less 4 plugins that change the finished CSS work, such as `less-plugin-clean-css` and `less-plugin-autoprefix`. Pass them in `lessPlugin({ plugins })`. They were refused. With one, nested rules are flattened unless `collapseNesting` is set, because `clean-css` drops the rules inside a rule.

A Jess plugin changes the finished CSS with `postProcessCss({ css, map })`, which returns both and may be async. It replaces `postProcessCss(css, context)` and `runPostProcessors(css, options)`.
