# @jesscss/plugin-less-compat

**A Less compatibility bridge for Jess.**

[Jess](https://github.com/jesscss/jess) accepts typed AST-v2 `Fn` values here
and provides the shared Jess-owned bridge for Less-style plugin function
registration and Less-shaped function values.

The public compiler does **not** support Less 4 visitors, pre/post-processors
or a full Less tree AST adapter. The plugin manager handed
to `install()` installs plugins (`addPlugin`, `addPlugins`, `get`,
`installedPlugins`, `pluginCache`) and takes file managers (`addFileManager`,
`getFileManagers`, `fileManagers`); a plugin that adds, lists or reads its
visitors, pre/post-processors or `Loader` (or reads
`less.visitors`, `less.environment`) is refused with a
`plugin/unsupported-feature` error that names the replacement: `output.compress` instead of a minifier such as
`less-plugin-clean-css`, and running other post-processors (e.g. PostCSS with
autoprefixer) on the compiled CSS.

## How it works

- **Native functions only** — pass `Fn` values from `@jesscss/core`; their
  bodies receive typed values and `FnCtx` capabilities.
- **Less plugin function bridge** — pass Less-style plugins with
  `install(less, manager, functions)` through `plugins`. The bridge supplies a
  Less-shaped `functions.functionRegistry`, `less.logger` and the `less.tree`
  nodes and factories (`less.dimension(1, 'px')`) a `@plugin` file gets, then
  adapts function arguments and return values at the Jess boundary. A function
  returns a value; a ruleset, declaration or at-rule is refused with
  `plugin/invalid-result`. A plain JavaScript array is a comma list; use
  `less.expression([...])` for a space-separated one. A dimension's `unit` is a
  `less.tree.Unit` (`numerator`, `is()`, `isEmpty()`), and in text it is its
  unit: `String(value.unit) === 'px'`. A function written with `function` reads
  its call site from `this.context`, as in a `@plugin` file: variables with
  `frames[0].variable('@name')`, built-in functions with
  `pluginManager.less.functions.functionRegistry.get('name')`, and
  `importantScope`.

- **File managers** — a plugin that adds one, such as `less-plugin-npm-import` or
  `less-plugin-glob`, goes in the `plugins` of `lessPlugin()` from
  `@jesscss/plugin-less`, which loads the imports; `lessCompatPlugin()` refuses it.
  The file manager last added that supports a name, as written, loads it, and the
  disk is next when it finds nothing. `less.FileManager` (exported as
  `LessFileManager`) is the class to extend. It has `supports`, `loadFile`,
  `isPathAbsolute` and `tryAppendExtension`; the `Sync` methods are not there and are
  never called. A stylesheet that uses `@plugin` runs in a sandbox, which a file
  manager can enter only when its plugin uses nothing from outside `install`.

```ts
import NpmImport from 'less-plugin-npm-import';
import lessPlugin from '@jesscss/plugin-less';

const compiler = new Compiler({
  compile: { plugins: [lessPlugin({ plugins: [new NpmImport({ prefix: 'npm://' })] })] }
});
```

For example, migrate a Less `functionRegistry.add('increment', fn)` contribution
to a typed function and register it through `functions`:

```ts
import { Compiler } from 'jess';
import { defineFunction, makeDimension } from '@jesscss/core';
import lessCompatPlugin from '@jesscss/plugin-less-compat';

const increment = defineFunction('increment', {
  params: [{ type: 'Dimension' }] as const,
  body: value => makeDimension(value.number + 1, value.unit)
});

const compiler = new Compiler({
  compile: { plugins: [lessCompatPlugin({ functions: [increment] })] }
});
```

For legacy Less function plugins:

```ts
const legacyPlugin = {
  install(less, _manager, functions) {
    functions.add('increment', value =>
      new less.tree.Dimension(value.value + 1, value.unit)
    );
  }
};

const compiler = new Compiler({
  compile: { plugins: [lessCompatPlugin({ plugins: [legacyPlugin] })] }
});
```

Less-shaped values are boundary values only. Jess owns their conversion back
into typed AST-v2 values. The current bridge supports function registration and
value conversion; it does not install a broad Less tree facade for visitors or
prototype-patching plugins.

## Status

**Alpha / experimental.** The supported public routes are native function
contribution, Less plugin function bridging and file managers. Less visitors
and broad Less tree AST mutation are a deliberate non-goal for Less 5, not
pending work, and minification is the `output.compress` option. Imports from
packages need no plugin (`@jesscss/plugin-node-modules`). If you depend on a visitor plugin, use Less.js 4.x.

The programmatic plugin/compiler API is **not yet stabilized** — the `jess` CLI
is the documented public surface for the alpha. Watch the
[docs site](https://jesscss.github.io/) for the API once it settles. Current
design notes live in [DESIGN.md](./DESIGN.md).

- Project overview & positioning: <https://github.com/jesscss/jess#readme>
- Docs: <https://jesscss.github.io/> (currently pre-alpha content)
- Issues: <https://github.com/jesscss/jess/issues>
- License: MIT
