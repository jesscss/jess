---
title: "Vite, Rollup, webpack and esbuild"
slug: "/usage/bundlers"
audiences:
  - less
origin: less
---
Less 5 compiles your stylesheets when you build. Pick the setup by what you have and
whether the page changes values with [`set()`](./using-less-in-the-browser#setvalues-element):

| You have | Plain stylesheets | With `@expose` and `set()` |
|---|---|---|
| Vite | [Vite's own Less support](#vite-without-set), or the plugin | [`vite-plugin-jess`](#vite-with-set) |
| Rollup | `rollup-plugin-jess` | [`rollup-plugin-jess`](#rollup) |
| webpack | [`less-loader`](#webpack) | `less-loader`, and [a script before the build](#set-with-webpack-esbuild-or-anything-else) |
| esbuild, or your own script | [`lessc`](./command-line-usage) | [A script before the build](#set-with-webpack-esbuild-or-anything-else) |
| No build at all | [`lessc`](./command-line-usage), and a `<link>` to the CSS | [Set the custom property yourself](#without-a-bundler) |

Less 5 is in alpha, so the commands here install `@alpha`. Without it you get Less 4.

## Vite, without `set()`

Vite compiles `.less` files itself when `less` is installed. Vite 8 lists only
Less 4 as supported, so npm refuses to install Less 5 beside it until you say it is
what you want. Add this to `package.json` first:

```json title="package.json"
{
  "overrides": {
    "vite": { "less": "$less" }
  }
}
```

```bash
npm install --save-dev vite less@alpha
```

Without `overrides`, npm stops with `ERESOLVE unable to resolve dependency tree`.

Your Less options stay where they were:

```js title="vite.config.js"
export default {
  css: {
    preprocessorOptions: {
      less: {
        math: 'always',
        modifyVars: { brand: '#0088ff' }
      }
    }
  }
};
```

This is the smallest change for a project that uses Less 4 with Vite today. `modifyVars`
here is the build option: it sets values once, when you build.

## Vite, with `set()`

```bash
npm install --save-dev vite vite-plugin-jess@alpha
```

```js title="vite.config.js"
import jess from 'vite-plugin-jess';

export default {
  plugins: [jess()]
};
```

You do not need `less` or `overrides`: the plugin has the compiler in it. Import the
stylesheet from JavaScript. The import adds its CSS to the page, and gives you `set`,
`modifyVars` and `vars`:

```js title="src/main.js"
import { set } from './theme.less';

set({ brand: '#08f' });
```

:::warning The plugin does not read `css.preprocessorOptions.less`
It compiles every `.less` file in place of Vite, so options there have no effect. Put them
in [`styles.config.mjs`](./less-options) or in the plugin's `config`, where `math` is
called `mathMode`:

```js title="vite.config.js"
export default {
  plugins: [jess({ config: { compile: { mathMode: 'always' } } })]
};
```

It has no `globalVars`, `modifyVars` or `additionalData`. Declare those variables in a
file, and `@import` it. If you depend on them, use Vite's own support instead.
:::

**Aliases.** Imports follow the aliases in your Vite config. With
`resolve: { alias: { '@': '/src' } }`, `@import "@/theme.less"` loads `src/theme.less`.

**Editing.** When you save a stylesheet, its CSS is swapped without reloading the page, and
values given to `set()` stay. The page reloads when the edit changes what `set()` does.

**CSS as text.** The default export is the CSS as a string. A script that already read it
keeps the old string after a swap. If you put that string on the page yourself, as in a
shadow root, import `./theme.less?inline`: editing it reloads the page.

### Vue

`<style lang="less">` works in a `.vue` file with `vite-plugin-jess`. A component
cannot import `set` from its own `<style>`: put `@expose` in a `.less` file, and
import that file in `<script>`.

A `scoped` or `module` style is always written without nesting, whatever
`collapseNesting` says, so that `:deep()` works in a nested rule.

### TypeScript

Add the plugin's types to `tsconfig.json`, so that TypeScript knows `set` and `vars`:

```json title="tsconfig.json"
{ "compilerOptions": { "types": ["vite-plugin-jess/client"] } }
```

With Rollup, use `rollup-plugin-jess/client`. The types are the same for every
stylesheet, so they do not check the names you pass.

## Rollup

```bash
npm install --save-dev rollup rollup-plugin-jess@alpha @rollup/plugin-node-resolve
```

```js title="rollup.config.mjs"
import { nodeResolve } from '@rollup/plugin-node-resolve';
import jess from 'rollup-plugin-jess';

export default {
  input: 'src/main.js',
  output: { dir: 'dist', format: 'es' },
  plugins: [nodeResolve(), jess()]
};
```

`src/main.js` imports the stylesheet as with Vite. Rollup writes the CSS beside the bundle,
here `dist/theme.css`, and does not add it to the page. Run `npx rollup -c`, and link it
yourself:

```html
<link rel="stylesheet" href="dist/theme.css">
<script type="module" src="dist/main.js"></script>
```

Rollup 3 and 4 work. Options go in `config` or `styles.config.mjs`, as with Vite.

## webpack

`less-loader` 13 lists only Less 4 as supported. As with Vite, tell npm first:

```json title="package.json"
{
  "overrides": {
    "less-loader": { "less": "$less" }
  }
}
```

```bash
npm install --save-dev webpack webpack-cli less@alpha less-loader css-loader mini-css-extract-plugin
```

```js title="webpack.config.js"
const MiniCssExtractPlugin = require('mini-css-extract-plugin');

module.exports = {
  module: {
    rules: [
      { test: /\.css$/, use: [MiniCssExtractPlugin.loader, 'css-loader'] },
      { test: /\.less$/, use: [MiniCssExtractPlugin.loader, 'css-loader', 'less-loader'] }
    ]
  },
  plugins: [new MiniCssExtractPlugin()]
};
```

Less options go in `less-loader`'s `lessOptions`, as before. `less-loader` gives you the CSS
but not `set()`. For that, use the next section.

## `set()` with webpack, esbuild or anything else

`less.render()` writes the script for you when you pass `js: true`. Run this before your
bundler:

```js title="build-theme.mjs"
import { readFile, writeFile } from 'node:fs/promises';
import less from 'less';

const filename = 'src/theme.less';
const { css, js } = await less.render(await readFile(filename, 'utf8'), { filename, js: true });
await writeFile('src/theme.css', css);
await writeFile('src/theme.js', js);
```

```json title="package.json"
{
  "scripts": {
    "build": "node build-theme.mjs && webpack"
  }
}
```

With webpack, also take `"type": "commonjs"` out of `package.json` if it is there. Recent
versions of `npm init` add it, and webpack then refuses `import` in `src/index.js`.

Then import both files:

```js title="src/index.js"
import './theme.css';
import { set } from './theme.js';

set({ brand: '#08f' });
```

`theme.js` does not change until you run `build-theme.mjs` again. To run it each time you
save, use `node --watch-path=src/theme.less build-theme.mjs` beside your bundler.

`theme.js` imports small parts of `less`, so it has to go through the bundler. When CSS can do
all the calculations, it adds about 0.6 KB. When `set()` has to calculate something itself,
such as `lightness()`, webpack and esbuild add about 14 KB where Vite adds 4 KB, because they
leave in code that is not used.

## Without a bundler

Compile the stylesheet, and set the custom property yourself:

```bash
npx lessc theme.less theme.css
```

```js
document.documentElement.style.setProperty('--brand', '#08f');
```

Everything written as CSS follows it. Two things `set()` does for you:

- A percentage is stored as a number. `@w: 50%` becomes `var(--w, 0.5)`, so set `--w` to
  `0.6` for `60%`.
- A property with a longer generated name, such as `--brand-lightness-gg8qx-ycpo`, holds
  something CSS cannot calculate. It does not change with `--brand`, so build the page's
  script when your CSS has one.
