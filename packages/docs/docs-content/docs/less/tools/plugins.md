---
title: "Less Plugins"
slug: "/tools/plugins"
audiences:
  - less
origin: less
---
Less plugin support is documented in the official usage docs:

* [Plugin options and usage](../usage/plugins)
* [Pre-loaded plugins](../usage/plugins)

## Discover Maintained Plugins

* [npm search: less-plugin](https://www.npmjs.com/search?q=less-plugin)
* [GitHub topic: less-plugin](https://github.com/topics/less-plugin)

Plugins that add functions or change where `@import` finds files work in Less 5, such as
[less-plugin-npm-import](https://github.com/less/less-plugin-npm-import). Plugins that change
the compiled CSS do not:

| Plugin | Use instead |
|---|---|
| [less-plugin-clean-css](https://github.com/less/less-plugin-clean-css) | The [`compress`](../usage/less-options#compress) option |
| [less-plugin-autoprefix](https://github.com/less/less-plugin-autoprefix) | [Autoprefixer](https://github.com/postcss/autoprefixer) on the compiled CSS |
