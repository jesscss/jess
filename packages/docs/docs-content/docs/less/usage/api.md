---
title: "API"
slug: "/usage/api"
audiences:
  - less
origin: less
---
`import less from 'less'` gives an object with:

| | |
|---|---|
| `less.render(source, options?, callback?)` | Compiles text. See [Programmatic Usage](./programmatic-usage) |
| `less.renderFile(file, options?)` | Compiles a file, and gives the same result |
| `less.logger` | `addListener()` and `removeListener()`. See [the log](./programmatic-usage#getting-access-to-the-log) |
| `less.version` | The version, as `[5, 0, 0]` |
| `less.FileManager` | The class to extend for a plugin that [loads imports itself](./plugins#file-managers) |

Each one can be imported by name too: `import { render } from 'less'`. With `require`,
`const less = require('less')` gives the same object.

The options are listed in [Less.js Options](./less-options).

Less 4's `less.functions` and `less.tree` are not there. A plugin still gets both, in
[`install(less, pluginManager, functions)`](../features/plugins#writing-your-first-plugin).
`less.parse()` is not there either.
