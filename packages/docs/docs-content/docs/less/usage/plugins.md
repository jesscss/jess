---
title: "Pre-Loaded Plugins"
slug: "/usage/plugins"
audiences:
  - less
origin: less
---
:::info
Load plugins before parsing begins in Less.js so plugin features are available during compilation.
:::

:::warning 5.x+ status
In the 5.x+ track, `@plugin` is **deprecated** and currently **experimental**.

`@use` script modules are the replacement for imported functions and data.
Less derives their namespace from the file name; it does not implement `@from`.
For the canonical syntax and support status, see
[Modules and Imports](../features/modules-and-imports.mdx).
:::

### Less 5.x script runtime policy

Legacy file-based `@plugin` scripts are treated as executable code. They do not
run in the Node host process. To load a local or package `.js`/`.ts` plugin file,
configure `@jesscss/plugin-js`; that path runs the legacy Less wrapper inside a
Deno sandbox with Less-compatible injected variables such as `functions`, `tree`,
`less`, and `registerPlugin`.

The sandbox read root is the project root: the directory of the
`styles.config.*` above the entry Less file, or the entry file's own directory
when there is none. A source with no file path (`less.render()` without
`filename`) has the current working directory as its root. A plugin script
outside that root is refused, and so is any file read outside it, with one
exception: an installed package the stylesheet names (`@plugin "name"`), which
package resolution found in a `node_modules` outside the root. The directory of
that package is readable too, and nothing else around it. Set
`compile.jsReadRoot` in a `styles.config.*` to an absolute path to choose
another root. Environment and process access are denied, and network access is
disabled unless plugin-js policy explicitly allows it.

This is a deliberate difference from Less 4.x, which ran a plugin script in the
Node process with full access to the file system, the environment, and the
network.

Use `disableScriptModules` to disable executable script modules entirely,
including file-based `@plugin`. The old Less-compatible `disablePluginRule`
option is accepted as a deprecated alias for the same behavior; new configs and
CLI flags should use `disableScriptModules`.

While the easiest way to use a plugin is using the [`@plugin` at-rule](../features/plugins), in a Node.js environment, you can pre-load a global Less.js plugin via the command line or by specifying it in the [Less options](./less-options).

### Preprocessing

In Less 4.x, pre-loading plugins was necessary to add a Less.js Pre-processor. That is, a plugin that gets called and passed the raw Less source before parsing even starts. An example of this would be a [Sass-To-Less Pre-processor plugin](../tools/plugins). Less 5 does not run pre-processors or visitors: such a plugin is refused with an error naming the replacement. See [Plugins](../features/plugins).

Less 4.x _pre-evaluation_ plugins (visitors that run after the Less source is parsed, but before it is evaluated) are refused in the same way.

### Plugins that change the CSS

A plugin can change the finished CSS with `pluginManager.addPostProcessor()`, as [less-plugin-autoprefix](https://github.com/less/less-plugin-autoprefix) and [less-plugin-clean-css](https://github.com/less/less-plugin-clean-css) do. Pass it in the `plugins` option:

```js
import less from 'less';
import LessPluginAutoPrefix from 'less-plugin-autoprefix';

const { css } = await less.render('.a { .b { user-select: none; } }', {
  plugins: [new LessPluginAutoPrefix({ browsers: ['last 2 versions'] })]
});
```

With such a plugin, Less 5 writes flat CSS (`.a .b { … }`) instead of nested rules. These plugins were written before CSS nesting, and `less-plugin-clean-css` deletes the rules inside a rule. To give a plugin nested CSS, set [`collapseNesting: false`](./less-options#collapse-nesting).

### File managers

A plugin can load imports itself, with `pluginManager.addFileManager()`: an alias, a pattern such as `@import "widgets/*.less"` ([less-plugin-glob](https://www.npmjs.com/package/less-plugin-glob)), or a prefix such as `npm://` ([less-plugin-npm-import](https://github.com/less/less-plugin-npm-import)). Pass it in the `plugins` option. For each import, Less asks the file manager added last that supports the name as you wrote it. When that one does not find the file, Less looks on disk and in packages. File managers are not asked about web addresses.

Two limits:

- A file manager's `loadFile` can return a promise or a result. `loadFileSync` and `supportsSync` are never called.
- A stylesheet that uses `@plugin` runs in the script sandbox. File managers, such as Vite's and `less-loader`'s, still load its imports, but only from the folders the sandbox can read: your project and its packages. A file anywhere else is an error. A plugin that adds functions has to go into the sandbox, so its functions cannot use anything from outside `install`. If they do, pass the plugin that `@plugin` names in the `plugins` option instead.

## Node.js

### Using the Command Line

If you are using lessc, the first thing you need to do is install that plugin. In registries like NPM, we recommend a Less.js plugin is registered with the "less-plugin-" prefix (for easier searching), though that isn't required. So, for a custom plugin, you might install with:
```
npm install less-plugin-myplugin
```
To use the plugin, you can pass this on the command line by simply writing:
```
lessc --myplugin
```
Less.js will try to load either the "less-plugin-myplugin" and the "myplugin" modules as plugins whenever there's an unknown Less option (like "myplugin").

You can also explicitly specify the plugin with:
```
lessc --plugin=myplugin
```

To pass options to the plugin, you can write that in one of two ways.
```
lessc --myplugin="advanced"
lessc --plugin=myplugin=advanced
```

Loading a Plugin via Less.js
----------------------

In Node, require the plugin and pass it to `less` in an array as an option plugins. E.g.

```js
var LessPlugin = require('less-plugin-myplugin');
less.render(myCSS, { plugins: [LessPlugin] })
  .then(
    function(output) { },
    function(error) { }
  );
```
