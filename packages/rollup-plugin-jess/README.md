[npm]: https://img.shields.io/npm/v/rollup-plugin-jess
[npm-url]: https://www.npmjs.com/package/rollup-plugin-jess
[size]: https://packagephobia.now.sh/badge?p=rollup-plugin-jess
[size-url]: https://packagephobia.now.sh/result?p=rollup-plugin-jess

[![npm][npm]][npm-url]
[![size][size]][size-url]
[![libera manifesto](https://img.shields.io/badge/libera-manifesto-lightgrey.svg)](https://liberamanifesto.com)

# rollup-plugin-jess

🍣 A Rollup plugin for [Jess](https://jesscss.github.io/)

## Status

A rewrite for the current `jess` compiler: it compiles `.jess` and `.less`
imports, emits their CSS, and gives a stylesheet that exposes variables a small
runtime (below). The 1.x runtime-module architecture is gone. For Vite, use
[`vite-plugin-jess`](../vite-plugin-jess), which is this plugin.

## Install

Using npm:

```console
npm install rollup-plugin-jess@alpha --save-dev
```

Using yarn:

```console
yarn add rollup-plugin-jess@alpha -D
```

## Usage

Create a `rollup.config.js` [configuration file](https://www.rollupjs.org/guide/en/#configuration-files) and add the plugin:

```js
import { nodeResolve } from '@rollup/plugin-node-resolve';
import jess from 'rollup-plugin-jess';

export default {
  input: 'src/main.js',
  output: { dir: 'dist', format: 'es' },
  plugins: [nodeResolve(), jess()]
};
```

`@rollup/plugin-node-resolve` is needed for a stylesheet with `@expose`, whose script
imports parts of this package.

Then call `rollup` either via the [CLI](https://www.rollupjs.org/guide/en/#command-line-reference) or the [API](https://www.rollupjs.org/guide/en/#javascript-api).

It compiles `.jess` and `.less` imports. The module's default export is the
CSS. Under Rollup the CSS is also emitted as an asset (`<name>.css`); under
Vite (see `vite-plugin-jess`) the module imports its CSS, so Vite injects it in
dev and bundles it in a build, and a `.module.*` stylesheet goes through Vite's
CSS Modules. Rollup has no CSS Modules, so there its CSS is not scoped.

Stylesheets that share a base name are emitted under their folders:
`a/index.less` and `b/index.less` become `a/index.css` and `b/index.css`. The
`cssFileName` option names them yourself.

## Source maps

Set `output.sourceMap` in the `config` option or in your `styles.config` file.
Under Rollup each CSS file then has a `.map` file beside it, or where
`sourceMapFilename` says, starting from the CSS file. Under Vite, use Vite's
`css.devSourcemap` instead.

## TypeScript

Add the plugin's types to `tsconfig.json`:

```json
{ "compilerOptions": { "types": ["rollup-plugin-jess/client"] } }
```

They declare the default export, `set`, `vars` and `modifyVars` for every `.less` and `.jess`
import. They are the same for every file, so TypeScript does not check that a
stylesheet exposes a variable, or its name.

## Exposed variables

A stylesheet that exposes a variable writes each value that reads it as a
custom property, and its module exports `vars` and `set`:

```less
// theme.less
@use "#less";
@expose brand;
@brand: #c00;

.button { color: @brand; opacity: @less.lightness(@brand); }
// .button { color: var(--brand, #c00); opacity: var(--brand-lightness-gg8qx-13wg, 40%); }
```

```js
import { vars, set } from './theme.less';

set({ brand: '#08f' });            // on :root
set({ brand: '#08f' }, element);   // on one element
vars({ brand: '#08f' });           // { '--brand': '#08f', '--brand-lightness-gg8qx-13wg': '50%' }, e.g. as a React style
```

`modifyVars` is `set` for a page that called Less 4's `less.modifyVars()`: it also takes
`'@brand'` for `brand`.

A `.jess` stylesheet exposes its variables with `@-expose`, naming them without
their `$`, and its module has the same exports:

```jess
// theme.jess
@-use "#less";
@-expose brand;
$brand: #c00;

.button { color: $brand; opacity: $less.lightness($brand); }
```

```js
import { vars, set } from './theme.jess';
```

`set()` sets the variable's value, and every read of the variable follows it.
A read written before a later assignment of it, or after a `$brand := …`
reassignment, is `var(--brand, <the value that read sees>)` too, and the
runtime's default for the variable is its final value. An exposed variable
assigned more than once in one file warns `eval/expose-reassigned`; an
importer overriding a variable a file it imports declares does not. A nested `$brand: …`
declares a new variable, which `set()` does not reach.

Each value is keyed by the variable's name with dash-case turned to camelCase:
`@brand-color` is `brandColor`.

Values are CSS literals (`#08f`, `8px`, `red`). The runtime recomputes each
derived value with the same function the compile ran, an author's own from
`@use "./fns.js"` included, so such a file may not import a Node or Deno module.

A value that a computed value reads as a colour, or that holds a colour (`@list: #f00 #00f` read through `extract()`), is a hex colour (`#08f`). A
colour name (`red`) throws a `TypeError`, unless the stylesheet itself writes a
name the runtime reads (the variable's own value) or the plugin option
`colorNames: true` is set; this keeps the colour-name table out of the bundle
(R8 runtime spec, colour names). A name a computed call's own argument writes
as a colour, as in `lightness(multiply(@brand, gray))`, is read when the
stylesheet compiles and brings no table.

The module imports the runtime from `@jesscss/fns`, so a Rollup build of such a
stylesheet needs [`@rollup/plugin-node-resolve`](https://github.com/rollup/plugins/tree/master/packages/node-resolve)
to bundle it. Vite resolves it on its own.

## Options

- `config`: passed to the `jess` compiler. See `jess`’s `ConfigOptions`.
- `cssFileName`: a function from a stylesheet's path to the name of its CSS file.
- `colorNames`: accept a colour name from `vars()` and `set()` for a variable a
  computed value reads as a colour. Default `false`.


## License

[MIT](../../LICENSE)