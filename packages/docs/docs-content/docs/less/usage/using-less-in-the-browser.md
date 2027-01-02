---
title: "Browser Usage"
slug: "/usage/using-less-in-the-browser"
audiences:
  - less
origin: less
---
Less 4 had one script that did everything in the page: it compiled your stylesheets, and
`less.modifyVars()` compiled them again with new values. Less 5 has a tool for each job.

| You want to | Use | For |
|---|---|---|
| Show a page styled with Less | [Compile ahead of time](./bundlers), and link the CSS. No script | Production |
| Change colors, sizes or a theme while the page runs | [`@expose` and `set()`](#change-values-in-the-page) | Production |
| Edit Less and reload, with no build step | [The development build](#development-build) | Your own machine, demos, playgrounds |

Nothing is parsed or compiled in the browser in production. The page gets plain CSS, and
`set()` is a small script that only changes values.

## Move a page from Less 4

This page compiles Less in the browser and changes the brand color:

```html title="Less 4"
<link rel="stylesheet/less" href="theme.less">
<script>less = { globalVars: { radius: '4px' } };</script>
<script src="less.js"></script>
<script>
  function pickColor(color) {
    less.modifyVars({ '@brand': color });
  }
</script>
```

```less title="theme.less"
@brand: #c00;

.button {
  background: @brand;
  border-color: darken(@brand, 10%);
  border-radius: @radius;
}
```

**1. Name the variables the page changes.** Add `@expose` to the stylesheet. That also
makes it a [modern mode](../features/modern-mode) file, so add `@use "#less";` and put
`@less.` in front of its Less functions. Your other files stay as they are.

```less title="theme.less"
@use "#less";
@expose brand;

@brand: #c00;
@radius: 4px;

.button {
  background: @brand;
  border-color: @less.darken(@brand, 10%);
  border-radius: @radius;
}
```

A variable from `globalVars` can be declared in the stylesheet now, like `@radius` here.

**2. Build the page**, with [Vite, Rollup, webpack or esbuild](./bundlers). For Vite:

```bash
npm install --save-dev vite vite-plugin-jess@alpha
```

```js title="vite.config.js"
import jess from 'vite-plugin-jess';

export default {
  plugins: [jess()]
};
```

**3. Import what the page calls** from the stylesheet, and take out `less.js`:

```html title="index.html"
<script type="module" src="/src/main.js"></script>
```

```js title="src/main.js"
import { modifyVars } from './theme.less';

window.pickColor = (color) => modifyVars({ '@brand': color });
```

`modifyVars()` is [another name for `set()`](#modifyvars), so you can keep your calls.

### What each Less 4 call becomes

| In the page, with Less 4 | In Less 5 |
|---|---|
| `less.modifyVars({ '@brand': '#08f' })` | `set({ brand: '#08f' })`, or `modifyVars()` with the same values |
| `less.modifyVars({})`, to reset | [Remove the properties](#go-back) |
| `globalVars` | A variable in the stylesheet, or the [same option](./less-options) of `lessc` and `less.render()`. If only the page knows the value, expose the variable and call `set()` |
| `functions: { … }` | A JavaScript file that the stylesheet loads: `@use "./functions.js";`. Install `@jesscss/plugin-js` beside the compiler. See [JavaScript Functions](../features/javascript-functions.mdx) |
| `less.pageLoadFinished` | Nothing to wait for: the CSS is a normal stylesheet |
| `less.watch()`, `less.refresh()` | Your bundler's dev server, which updates the CSS when you save |
| `less.render(text)` of something a visitor typed | The [development build](#development-build), on that page only |
| `errorReporting`, `async`, `fileAsync`, `poll`, `useFileCache` | Nothing. Errors stop the build |

### What `set()` cannot change

`set()` changes custom properties, and CSS only reads those in a property's value. A
variable used anywhere else is an error when you compile, so you find out before your
visitors do:

```text
Exposed variable read where a page cannot follow it: @wide is exposed, so a CSS value
that reads it becomes var(--wide, …); here it is read outside a CSS value (a selector,
an at-rule prelude, a mixin guard or other condition that picks rules).
```

Less 4 could change these because it compiled everything again. Here is what to write
instead:

| Your page changes | Write |
|---|---|
| Which rules apply, such as a dark theme | Both themes in the stylesheet, and a class or attribute on `<html>` that the page switches |
| A breakpoint in `@media` | A rule for each breakpoint you offer, switched the same way. Or a [container query](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_containment/Container_queries), and change the container's width |
| A selector or a property name | A rule for each name you need |
| Which file is imported | Each theme as its own CSS file, and change the `href` of the `<link>` |
| One value for another in a property, such as `if((@theme = dark), white, black)` | Nothing to do: `@less.if()` in a value follows `set()` |

For example, a dark theme that a guard chose in Less 4:

```less title="Less 4"
.card when (@theme = dark) {
  background: #222;
  color: white;
}
```

```less title="Less 5"
.card {
  background: white;
  color: #222;

  [data-theme=dark] & {
    background: #222;
    color: white;
  }
}
```

```js
document.documentElement.dataset.theme = 'dark';
```

## Change values in the page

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
  opacity: var(--brand-lightness-gg8qx-ycpo, 40%);
}
```

So the page looks right before any script runs, and without one. With a
[bundler](./bundlers), import the stylesheet from JavaScript to get `set`:

```js
import { set } from './theme.less';

document.querySelector('input[type=color]').addEventListener('input', (event) => {
  set({ brand: event.target.value });
});
```

A generated property is named for the variable and the function, then a short key
for the stylesheet's path and one for the calculation, so two stylesheets never
share one by accident. Two packages built separately can share a path,
such as `src/theme.less`; a calculation written the same in both then has one name.
The name stays the same from build to build.

`@use "#less"` imports the Less functions, which are then called as `@less.name()`.
A file with `@expose` needs it to use them: see [Legacy and Modern Mode](../features/modern-mode).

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
<html style="--brand: #08f; --brand-lightness-gg8qx-ycpo: 50%;">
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

### Go back to the stylesheet's values {#go-back}

Remove what `set()` wrote. `vars()` names every property, the calculated ones included:

```js
import { vars } from './theme.less';

for (const name in vars({ brand: '#000' })) {
  document.documentElement.style.removeProperty(name);
}
```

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
| `modifyVars({})` | Resets every variable | Does nothing. [Remove the properties](#go-back) to go back |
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
// { '--brand': '#08f', '--brand-lightness-gg8qx-ycpo': '50%' }
```

## What can be exposed

Any variable that is only used in property values. [`@expose`](../features/expose#limits) lists the limits.

## What reaches the browser

Your CSS, and a script made for that stylesheet. In a Vite production build, a
stylesheet whose calculations are all CSS adds about 0.5 KB of JavaScript, and
one that recalculates `lightness()` adds about 4 KB. One that puts text together
adds about 2 KB, and one that calls a function on the result of another, such as
`@less.lightness(@less.darken(@brand, 10%))`, about 17 KB. One whose `if()` tests for a
word, such as `(@theme = dark)`, adds about 1.5 KB, and one whose `if()` compares
numbers adds about 6 KB, or 8 KB with math in the condition. These are sizes before gzip,
which halves them. One that calls your own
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

## Keep a visitor's choice

`set()` lasts until the page reloads. To keep it, save the values and call `set()` again
when the page loads:

```js
import { set } from './theme.less';

const saved = JSON.parse(localStorage.getItem('theme') ?? '{}');
set(saved);

export function choose(values) {
  Object.assign(saved, values);
  localStorage.setItem('theme', JSON.stringify(saved));
  set(values);
}
```

The page shows your stylesheet's own values until that script runs. If your server knows
the visitor's choice, write [`vars(values)`](#varsvalues) into the `style` of `<html>`
instead, and the first paint is right.

## Development build

`dist/less-browser-dev.js` compiles Less in the page, as Less 4's `less.js` did. **It is
the whole compiler, about 1.1 MB, and is not meant for production.**

```html
<link rel="stylesheet/less" href="styles.less">
<script src="https://unpkg.com/less@alpha"></script>
```

That is all. The page needs a web server, because a browser does not let a page opened from
a file read other files. Any will do, such as `npx serve`.

**What it does**

- Compiles each `<link rel="stylesheet/less">` and `<style type="text/less">`, and the files
  they import. The page stays hidden until its CSS is in.
- Shows an error in the page, with the file, the line and the source, until you fix it.
- Recompiles when you save a file, if `#!watch` is at the end of the page's address or the
  page calls `less.watch()`. Values from `less.modifyVars()` stay.

**What the page can call**

| | |
|---|---|
| `less.modifyVars({ '@brand': '#08f' })` | Compiles again with these values. Another call starts from the stylesheet's own values |
| `less.refresh()` | Compiles again |
| `less.watch()`, `less.unwatch()` | Starts and stops recompiling when a file changes |
| `less.render(text, options?)` | Compiles text, with the page's options |
| `less.registerStylesheets()` | Finds the sheets you added to the page. `less.refresh()` compiles them |

**Options** go in a `less` object before the script, or in `data-` attributes of the script
tag or of one `<link>`:

```html
<script>
  less = {
    globalVars: { radius: '4px' },
    math: 'always',
    functions: { double: (size) => new less.tree.Dimension(size.value * 2, size.unit) }
  };
</script>
<script src="https://unpkg.com/less@alpha" data-poll="500"></script>
```

| Option | Default | |
|---|---|---|
| `errorReporting` | `'html'` | `'console'` writes errors to the console only. A function is called with `('add', error, href)` and `('remove', href)` |
| `async` | `false` | `true` shows the page before its CSS is ready |
| `poll` | `1500` | How often `watch()` looks for changes, in milliseconds |
| `onReady` | `true` | `false` compiles nothing until you call `less.refresh()` |
| `env` | | `'production'` puts errors in the console instead of the page |
| `functions` | | Your own functions, by name |
| `plugins` | | Less plugins. `window.LESS_PLUGINS` works too |

The [Less options](./less-options) work as well, such as `math`, `globalVars` and `rootpath`.

**Differences from Less 4's script**

- `@plugin` in a page's stylesheet is not supported. Use `plugins` or `functions`.
- `fileAsync`, `useFileCache` and `logLevel` do nothing.
- `@import` loads files from your server. It cannot load a JSON or JavaScript file, an npm
  package, or a file from another site.

Before you publish the page, [move it to a build](#move-a-page-from-less-4).

## Stay on Less 4

Less 5 has no `dist/less.js` or `dist/less.min.js`. A page that loads Less without naming a
version will stop working when Less 5 becomes the latest one, so name it:

```html
<script src="https://cdn.jsdelivr.net/npm/less@4/dist/less.min.js"></script>
```
