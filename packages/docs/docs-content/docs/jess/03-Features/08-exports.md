---
id: exports
title: Exporting
audiences:
  - jess
origin: jess
---
A stylesheet can share its members with two audiences:

- **Other stylesheets**, through `@-compose` and `@-export`. See
  [Modules & imports](/docs/language/modules-and-imports).
- **JavaScript on the page**, through `@-expose`, described here.

`@-expose` names variables the page can change while it runs. Nothing is parsed
or compiled in the browser.

```jess title="theme.jess"
@-use "#less";
@-expose brand, gap-size;

$brand: #c00;
$gap-size: 10px;

.button {
  color: $brand;
  border-color: $less.darken($brand, 10%);
  padding: $($gap-size * 2);
  opacity: $less.lightness($brand);
}
```

The compiled CSS reads each exposed variable as a custom property, with the
value from your stylesheet as the fallback:

```css
.button {
  color: var(--brand, #c00);
  border-color: hsl(from var(--brand, #c00) h s clamp(0, l - 10, 100));
  padding: calc(var(--gap-size, 10px) * 2);
  opacity: var(--brand-lightness-a5cm8-13wg, 40%);
}
```

So the page looks right before any script runs, and without one.

A generated property is named for the variable and the function, then a short key
for the stylesheet's path and one for the calculation, so the stylesheets of a
project do not set each other's. Two packages built separately can share a path,
such as `src/theme.jess`; a calculation written the same in both then has one name.
The name stays the same from build to build.

`@-expose` lists names without their `$`.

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
import { set } from './theme.jess';

document.querySelector('input[type=color]').addEventListener('input', (event) => {
  set({ brand: event.target.value });
});
```

With Rollup 3 or 4, use `rollup-plugin-jess` the same way, together with
`@rollup/plugin-node-resolve`. It writes the CSS to a file beside the bundle,
which you link from the page yourself. There is no webpack plugin yet.

In Vite's dev server, saving a stylesheet swaps its CSS without reloading the
page. The page reloads when the edit changes what `set()` does.

The default export is the CSS as a string. A script that already read it keeps the
old string after such a swap. If you put that string on the page yourself, as in a
shadow root, import `./theme.jess?inline`: editing it reloads the page.

### Vue

`<style lang="jess">` works in a `.vue` file with `vite-plugin-jess`. A component
cannot import `set` from its own `<style>`: put `@-expose` in a `.jess` file, and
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
<html style="--brand: #08f; --brand-lightness-a5cm8-13wg: 50%;">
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
- **Your own functions follow too.** A [JavaScript function](/docs/language/javascript-functions)
  given an exposed variable is part of the page's script, and `set()` calls it again.
- **Conditions follow too.** `if($($theme == dark): white; else: black)` switches when `set()` changes `theme`,
  decided as the compiler decides it.
- **Values are strings of CSS**, such as `'#08f'` or `'4px'`. A color that
  `set()` has to calculate with must be a hex color, which is what
  `<input type="color">` gives you. A color name throws unless you pass
  `colorNames: true` to the plugin, which adds the list of names to your bundle.
- **To go back**, remove the property: `element.style.removeProperty('--brand')`,
  and the same for a calculated one such as `--brand-lightness-a5cm8-13wg`.

## `vars(values)`

`vars()` returns the custom properties for the values you pass and touches
nothing. It does not read the page: a variable you leave out has the value it has
in the stylesheet, so pass every variable that differs from it. Use it where a
framework owns the element, or on a server:

```jsx
import { vars } from './theme.jess';

<div style={vars({ brand: '#08f' })}>…</div>
// { '--brand': '#08f', '--brand-lightness-a5cm8-13wg': '50%' }
```

## What can be exposed

`@-expose` names variables declared at the top level, not inside a selector. The
entry file can also expose a variable that a file it imports declares.

An exposed variable can be read in any property value. Reading one in a
selector, a media query or a mixin guard is a compile error, because CSS has no
way to change those from a custom property.

## What reaches the browser

Your CSS, and a script made for that stylesheet. In a Vite production build, a
stylesheet whose calculations are all CSS adds about 0.4 KB of JavaScript, and
one that recalculates `lightness()` adds about 3 KB. One that calls your own function
adds 10 to 15 KB. No parser or compiler is
included.

## The default export

With or without `@-expose`, a stylesheet's default export is its compiled CSS as
a string. Under Vite, a `.module.jess` stylesheet goes through Vite's CSS Modules
instead, and its default export is the map of class names.
