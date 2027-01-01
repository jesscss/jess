# vite-plugin-jess

A Vite plugin for [Jess](https://jesscss.github.io/): `.jess` and `.less`
imports, compiled by the `jess` compiler.

It is [`rollup-plugin-jess`](../rollup-plugin-jess) under Vite's name and
types. Under Vite the stylesheet's module imports its CSS, so Vite injects it
in dev and bundles it in a build.

## Install

```console
npm install vite-plugin-jess@alpha --save-dev
```

## Usage

```js
// vite.config.js
import jess from 'vite-plugin-jess';

export default {
  plugins: [jess()]
};
```

```js
import css from './theme.less';
```

The module's default export is the CSS. `./theme.less?inline` is that CSS as a
string, with nothing injected. Import a stylesheet from JavaScript: a `<link>`
to a `.less` or `.jess` file is not served in dev.

## Aliases

Imports follow Vite's `resolve.alias`, in every language and for `@use`,
`@compose` and `data-uri()` too:

```js
export default {
  plugins: [jess()],
  resolve: { alias: { '@': '/src' } }
};
```

```less
@import "@/theme.less";
```

An alias to a package works as well, such as `{ find: /^~/, replacement: '' }` for
`@import "~pkg/theme.less"`. An alias's `customResolver` is not called.

## Editing in dev

When you save a stylesheet, its CSS is swapped without reloading the page, and
values given to `set()` stay. The page reloads when the edit changes what `set()`
does: a new exposed variable, or a new starting value for one that `set()`
calculates something from. It also reloads for a `.module.*` stylesheet.

Saving a file that a stylesheet loads, such as an imported `.less` file or a `.json`
or `.js` file from `@use`, updates every stylesheet that loads it in the same way. A file that the `.js` file
itself imports needs a restart of the dev server.

A script that already read the default export keeps the old CSS string until the
page reloads. If you put that string on the page yourself, as in a shadow root,
import `./theme.less?inline`: editing it reloads the page.

## Vue

`<style lang="less">` and `<style lang="jess">` in a `.vue` file work, with
`scoped`, `module` and `src`. The order of `vue()` and `jess()` does not matter.

The CSS of a `scoped` or `module` style is always written without nesting, as
`collapseNesting: 'native'` writes it. This overrides your own `collapseNesting`
setting: Vue and CSS Modules read one selector at a time, and `:deep()` in a
nested rule would match nothing. Other styles follow your setting.

Vue keeps only what is inside `:global()`, and drops the rest of the selector, the
rules around it included. Write the whole selector in it: `:global(.dark .card)`.

A component cannot import `set` from its own `<style>`. Put the `@expose` in a
`.less` file, and import that file in `<script>`:

```vue
<script setup>
import { set } from './theme.less';
</script>
```

## Source maps

Set Vite's `css.devSourcemap` to get CSS source maps in dev. Vite has no CSS
source maps in a build.

## TypeScript

Add the plugin's types to `tsconfig.json`:

```json
{ "compilerOptions": { "types": ["vite-plugin-jess/client"] } }
```

They include `vite/client`, and declare the default export, `set`, `vars` and `modifyVars` for
every `.less` and `.jess` import. They are the same for every file, so TypeScript
does not check that a stylesheet exposes a variable, or its name.

## CSS Modules

A `.module.less` (or `.module.jess`) stylesheet goes through Vite's CSS
Modules, as a `.module.css` file does: Jess evaluates it, then Vite scopes its
class names. The default export is the class map, and Vite's `css.modules`
options apply.

Its CSS is written without nesting, whatever `collapseNesting` says, because CSS
Modules can't read `:global { … }` inside a nested rule.

A stylesheet that also exposes variables has named exports `vars`, `set` and `modifyVars`,
so a class with one of those names is read from the default export.

```less
// card.module.less
.card { &__title { font-weight: bold; } }
```

```js
import styles from './card.module.less';

styles.card;         // '_card_1u2kc_1'
styles.card__title;  // '_card__title_1u2kc_2'
```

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

A value that a computed value reads as a colour, or that holds a colour (`@list: #f00 #00f` read through `extract()`), is a hex colour (`#08f`). A
colour name (`red`) throws a `TypeError`, unless the stylesheet itself writes a
name the runtime reads (the variable's own value) or the plugin option
`colorNames: true` is set; this keeps the colour-name table out of the bundle
(R8 runtime spec, colour names). A name a computed call's own argument writes
as a colour, as in `lightness(multiply(@brand, gray))`, is read when the
stylesheet compiles and brings no table.

## Options

The same as `rollup-plugin-jess`:
- `config`: passed to the `jess` compiler (see `jess`'s `ConfigOptions`).
- `colorNames`: accept a colour name from `vars()` and `set()` for a variable a
  computed value reads as a colour. Default `false`.

## License

[MIT](../../LICENSE)
