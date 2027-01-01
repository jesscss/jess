---
title: "Browser Usage"
slug: "/usage/using-less-in-the-browser"
audiences:
  - less
origin: less
---
Less 5 compiles at build time. Nothing is parsed or compiled in the browser: the
page gets plain CSS, and if you want to change values while it runs, a very small
script that does only that.

To make a variable changeable, name it in `@expose`:

```less title="theme.less"
@use "#less";
@expose brand, gap-size;

@brand: #c00;
@gap-size: 10px;

.button {
  color: @brand;
  border-color: @less.darken(@brand, 10%);
  padding: (@gap-size * 2);
  opacity: @less.lightness(@brand);
}
```

The compiled CSS reads each exposed variable as a custom property, with the
value from your stylesheet as the fallback:

```css
.button {
  color: var(--brand, #c00);
  border-color: hsl(from var(--brand, #c00) h s clamp(0, l - 10, 100));
  padding: calc(var(--gap-size, 10px) * 2);
  opacity: var(--brand-lightness-gg8qx-13wg, 40%);
}
```

So the page looks right before any script runs, and without one.

A generated property is named for the variable and the function, then a short key
for the stylesheet's path and one for the calculation, so two stylesheets never
share one by accident. Two packages built separately can share a path,
such as `src/theme.less`; a calculation written the same in both then has one name.
The name stays the same from build to build.

`@use "#less"` imports the Less functions, which are then called as `@less.name()`.
A file with `@expose` needs it to use them: see [Legacy and Modern Mode](../features/modern-mode).

## Set it up

With Vite:

```bash
npm install --save-dev vite-plugin-jess@alpha
```

```js title="vite.config.js"
import jess from 'vite-plugin-jess';

export default {
  plugins: [jess()]
};
```

Then import the stylesheet from JavaScript. The import adds its CSS to the page
and gives you `set` and `vars`:

```js
import { set } from './theme.less';

document.querySelector('input[type=color]').addEventListener('input', (event) => {
  set({ brand: event.target.value });
});
```

With Rollup 3 or 4, use `rollup-plugin-jess` the same way, together with
`@rollup/plugin-node-resolve`. It writes the CSS to a file beside the bundle,
which you link from the page yourself. For webpack or another
bundler, see [With another bundler](#with-another-bundler).

Imports follow the aliases in your Vite config. With `resolve: { alias: { '@': '/src' } }`,
`@import "@/theme.less"` loads `src/theme.less`.

In Vite's dev server, saving a stylesheet swaps its CSS without reloading the
page. The page reloads when the edit changes what `set()` does.

The default export is the CSS as a string. A script that already read it keeps the
old string after such a swap. If you put that string on the page yourself, as in a
shadow root, import `./theme.less?inline`: editing it reloads the page.

### Vue

`<style lang="less">` works in a `.vue` file with `vite-plugin-jess`. A component
cannot import `set` from its own `<style>`: put `@expose` in a `.less` file, and
import that file in `<script>`.

A `scoped` or `module` style is always written without nesting, whatever
`collapseNesting` says, so that `:deep()` works in a nested rule.

### TypeScript

Add the plugin's types to `tsconfig.json`, so that TypeScript knows `set` and
`vars`:

```json title="tsconfig.json"
{ "compilerOptions": { "types": ["vite-plugin-jess/client"] } }
```

With Rollup, use `rollup-plugin-jess/client`. The types are the same for every
stylesheet, so they do not check the names you pass.

## `set(values, element?)`

`set()` changes exposed variables on the page. It writes custom properties on an
element's inline style, and the browser updates everything that reads them.
Nothing is recompiled.

```js
set({ brand: '#08f' });          // the whole page (<html>)
set({ brand: '#08f' }, card);    // only `card` and what is inside it
```

The first call leaves this on `<html>`:

```html
<html style="--brand: #08f; --brand-lightness-gg8qx-13wg: 50%;">
```

- **Names.** Leave out the sigil. A dash becomes camelCase: `gap-size` is
  `gapSize`. A name the stylesheet does not expose throws a `TypeError`.
- **Only what you pass changes.** `set({ gapSize: '4px' })` leaves `brand` alone.
  A value that depends on several variables is worked out from the ones you pass
  and what the element has now for the others, inherited values included.
- **An element keeps what you set on it.** If you set one of those variables on
  `card` and later another on the page, the value on `card` stays as it was
  until you call `set()` on `card` again.
- **Calculated values follow.** Most calculations are written as CSS, so the
  browser does them. One that CSS cannot express, like `lightness()` above, is
  recalculated by `set()` with the same function the compiler used.
- **Your own functions follow too.** A function from your JavaScript file is part of the
  page's script, and `set()` [calls it again](../features/expose#your-own-functions).
- **Conditions follow too.** `@less.if((@theme = dark), white, black)` switches when `set()` changes `theme`,
  decided as the compiler decides it.
- **Values are strings of CSS**, such as `'#08f'` or `'4px'`. A color that
  `set()` has to calculate with must be a hex color, which is what
  `<input type="color">` gives you. If your stylesheet writes one of its exposed
  colors as `rgb()` or `hsl()`, such as `@brand: rgb(200 0 0);`, `set()` takes
  those too, which adds about 1 KB. A color name throws unless you pass
  `colorNames: true` to the plugin, which adds the list of names to your bundle.
  Other color functions, such as `hwb()` and `oklch()`, throw.
- **To go back**, remove the property: `element.style.removeProperty('--brand')`,
  and the same for a calculated one such as `--brand-lightness-gg8qx-13wg`.

### `modifyVars()`

If your page called `less.modifyVars()` in Less 4, import `modifyVars` instead. It is
`set()` under its old name, and it also takes the variable's name as your stylesheet
writes it:

```js
import { modifyVars } from './theme.less';

modifyVars({ '@gap-size': '4px' });   // the same as set({ gapSize: '4px' })
```

It does not recompile your stylesheet, so some calls behave differently:

| | Less 4 | Less 5 |
|---|---|---|
| A second call | Starts again from the stylesheet's values | Adds to the first call |
| `modifyVars({})` | Resets every variable | Does nothing. [Remove the property](#setvalues-element) to go back |
| A value | Any Less, such as `darken(@brand, 10%)` or `@other` | CSS only, such as `'#08f'` or `'4px'`. A Less expression is not calculated |
| A variable not named in `@expose` | Changes | Throws, and nothing in that call changes |
| When it is done | When its promise resolves | When it returns. There is no promise |

### Several stylesheets

A custom property belongs to the page, not to a stylesheet. When several
stylesheets of one build expose the same variable, usually because each imports
one theme file, `set()` from any of them updates the calculated values of all of
them:

```js
import { set } from './card.less';   // imports theme.less, which exposes brand
import './button.less';              // imports it too

set({ brand: '#08f' });              // both follow
```

- A stylesheet that loads later, with a lazy route, catches up with what `set()`
  has already changed. A value it cannot use is reported in the console, and the
  rest catches up.
- If one stylesheet cannot use a value, `set()` throws and nothing changes. A
  stylesheet with no calculated value has no script to ask: only its own `set()`
  checks the unit its math needs.
- This adds about 0.6 KB, and only when two stylesheets of the build expose the
  same variable and one of them has a calculated value.
- Two bundles built separately, such as a prebuilt component library and your
  app's own stylesheets, do not update each other's calculated values. Build them
  together, or call `set()` from both.
- If a stylesheet declares the variable again with another kind of value (`50%` in
  the theme, `10px` in the stylesheet), it no longer agrees with the others on what
  `set()` gives. Use the same kind of value everywhere.

## `vars(values)`

`vars()` returns the custom properties for the values you pass and touches
nothing. It does not read the page: a variable you leave out has the value it has
in the stylesheet, so pass every variable that differs from it. It includes the
calculated values of every loaded stylesheet that exposes the same variable; on a
server, those are the stylesheets loaded there. Use it where a framework owns the
element, or on a server:

```jsx
import { vars } from './theme.less';

<div style={vars({ brand: '#08f' })}>…</div>
// { '--brand': '#08f', '--brand-lightness-gg8qx-13wg': '50%' }
```

## What can be exposed

Any variable that is only used in property values. [`@expose`](../features/expose#limits) lists the limits.

## What reaches the browser

Your CSS, and a script made for that stylesheet. In a Vite production build, a
stylesheet whose calculations are all CSS adds about 0.5 KB of JavaScript, and
one that recalculates `lightness()` adds about 3 KB. One that puts text together
adds 1.3 to 1.6 KB, and one that calls a function on the result of another, such as
`@less.lightness(@less.darken(@brand, 10%))`, about 16 KB. One whose `if()` tests for a
word, such as `(@theme = dark)`, adds about 1.3 KB, and one whose `if()` compares
numbers adds about 5 KB, or 7 KB with math in the condition. One that calls your own
function adds 9 to 16 KB. No parser or compiler is included.

## With another bundler

`less.render()` returns the script as `js` when you ask for it. If the stylesheet has
no `@expose`, there is no `js`.

```js
const { css, js } = await less.render(source, { filename: 'theme.less', js: true });
```

`js` is a JavaScript module that exports `set()` and `vars()`. It imports parts of the
`less` package, so give it to your bundler, for example by writing it to a `theme.js`
that your page's code imports. It does not work in a `<script>` tag as it is. If the
stylesheet calls your own functions, `js` imports their files by full path.

## Without a bundler

`lessc` writes the same CSS, but no script. You can set the custom property yourself:

```js
document.documentElement.style.setProperty('--brand', '#08f');
```

A percentage is stored as a number, as the CSS shows: `@w: 50%` becomes
`var(--w, 0.5)`, so set `--w` to `0.6` for `60%`. `set()` does that for you.

Everything written as CSS follows it. A calculated property such as
`--brand-lightness-gg8qx-13wg` does not, so use the plugin when a stylesheet has one.

## Development build

`dist/less-browser-dev.js` compiles Less in the page, for demos, playgrounds and
quick experiments. **It contains the whole compiler and is not meant for
production.**

```html
<link rel="stylesheet/less" href="styles.less">
<script src="https://unpkg.com/less@beta"></script>
```

A stylesheet in a `<link>` or a `<style type="text/less">` can `@import` and
`@compose` other files. Each is fetched from your server, relative to the
stylesheet it is written in. It cannot load a web address, a JSON or JavaScript
file, or an npm package.

It provides `window.less` with `render()`, `refresh()` and `modifyVars()`, a
subset of the Less 4 browser API. In production, replace `modifyVars()` with
`@expose` and `set()`.
