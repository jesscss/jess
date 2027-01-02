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

These kinds of plugins work in Less 5:

| What the plugin does | Examples |
|---|---|
| Changes where `@import` finds files | [less-plugin-npm-import](https://github.com/less/less-plugin-npm-import), [less-plugin-glob](https://www.npmjs.com/package/less-plugin-glob) |
| Changes the finished CSS | [less-plugin-autoprefix](https://github.com/less/less-plugin-autoprefix) |
| Adds functions | [Write your own](../features/plugins) |

Plugins that change the Less source, or the parsed stylesheet, do not.

To make the CSS smaller, use [`compress`](../usage/less-options#compress), which needs no plugin. `less-plugin-clean-css` is no longer maintained.
