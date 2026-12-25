---
title: "@expose"
slug: "/features/expose"
audiences:
  - less
origin: less
---
`@expose` lets the page change a Less variable while it runs. The variable becomes a CSS custom property, and everything calculated from it keeps up.

```less
@use "#less";
@expose brand, gap;

@brand: #c00;
@gap: 10px;

.button {
  color: @brand;
  border-color: @less.darken(@brand, 10%);
  padding: (@gap * 2);
}
```

```css
.button {
  color: var(--brand, #c00);
  border-color: hsl(from var(--brand, #c00) h s clamp(0, l - 10, 100));
  padding: calc(var(--gap, 10px) * 2);
}
```

Then change it from JavaScript:

```js
import { set } from './theme.less';

set({ brand: '#08f' });
```

[Browser Usage](../usage/using-less-in-the-browser) covers `set()`, the Vite and Rollup plugins, and using it without a bundler. This page covers the stylesheet.

## Writing it

List the names without their `@`, separated by commas. Declare the variables as usual, before or after:

```less
@expose brand, gap;
@brand: #c00;
@gap: 10px;
```

`@expose` names a variable; it does not declare one. `@expose @brand: #c00;` is an error that shows the right form.

`@-expose` is another spelling of the same thing. A file with `@expose` is in [modern mode](./modern-mode), so its Less functions need `@use "#less";` and `@less.`.

## What each value becomes

| In your Less | In the CSS |
|---|---|
| The variable itself: `@brand` | `var(--brand, #c00)` |
| Math: `(@gap * 2)` | `calc(var(--gap, 10px) * 2)` |
| Text: `"Hi @{name}"`, `url("@{img}.png")`, `@{n}px` | `var(--name-text-gg8qx-u911, "Hi Ann")`, put together again by `set()` |
| A function CSS can express: `@less.darken(@brand, 10%)` | the CSS for it, such as `hsl(from var(--brand, #c00) …)` |
| A function CSS cannot express: `@less.lightness(@brand)` | `var(--brand-lightness-gg8qx-13wg, 40%)`, recalculated by `set()` |
| A function from your own JavaScript file: `@sizes.double(@gap)` | `var(--gap-double-gg8qx-k0s3, 20px)`, run again by `set()` |
| A choice by an exposed variable: `@less.if((@theme = dark), white, black)` | `var(--theme-if-gg8qx-vwwa, black)`, decided again by `set()` |
| Anything not based on an exposed variable | its calculated value, as always |

The value from your stylesheet is always there as the fallback, so the page looks right before any script runs.

A generated name such as `--theme-if-gg8qx-vwwa` holds a short key for the stylesheet's path and one for the calculation, so two stylesheets never share one by accident, and the name stays the same from build to build. Two packages built separately can share a path, such as `src/theme.less`; a calculation written the same in both then has one name.

## Switching between values

An `if()` that chooses a value can read an exposed variable, so one variable can switch a whole theme:

```less
@use "#less";
@expose theme;
@theme: light;

.card {
  color: @less.if((@theme = dark), white, black);
}
```

```css
.card {
  color: var(--theme-if-gg8qx-vwwa, black);
}
```

```js
import { set } from './theme.less';

set({ theme: 'dark' });   // the card's text is white
```

The condition can compare with `=`, `<`, `>`, `=<` and `>=`, join comparisons with `and`, `or` and `not`, do math such as `(@n * 2 > 10)`, and call functions such as `@less.lightness(@brand)`. Every branch is calculated when you compile, so an error in either one is a compile error. With no third argument, the property has no value when the condition is false, and the browser uses its inherited or initial value.

The same goes for any calculation that gives nothing, such as a function of yours that returns `null`. The compiler leaves such a declaration out, and an earlier one in the rule would apply; a page cannot remove a declaration, so there the browser uses the inherited or initial value.

## Text

An exposed variable can be part of a string, a `url()` or a word:

```less
@expose name, n, brand;
@name: Ann;
@n: 4;
@brand: #c00;

.greeting::before {
  content: "Hi @{name}";
  width: @{n}px;
  --accent: @{brand};
}
```

```css
.greeting::before {
  content: var(--name-text-gg8qx-u911, "Hi Ann");
  width: var(--n-text-gg8qx-njxd, 4px);
  --accent: var(--brand, #c00);
}
```

The text is joined exactly as `set()` is given it: `set({ n: '.5' })` makes `.5px`.

### Images

A bundler renames the images in your CSS (`img/home.png` becomes `assets/home-B3kd9.png`), but it cannot rename an address that `set()` puts together. So for `url("img/@{icon}.png")`, either use a public path, which a bundler leaves alone:

```less
background: url("/img/@{icon}.png");
```

or expose the whole address, and give `set()` one the bundler knows:

```less
@expose icon;
@icon: url("img/home.png");
.logo { background: @icon; }
```

```js
import about from './img/about.png';

set({ icon: `url("${about}")` });
```

## Your own functions

A function from a JavaScript file you load with [`@use`](./use#javascript-modules) works too. It goes into the page's script, and `set()` calls it again with the new value:

```js title="sizes.js"
import { dimension } from '@jesscss/core';

export const double = size => dimension(size.number * 2, size.unit);
```

```less
@use "./sizes.js";
@expose gap;
@gap: 10px;

.card { width: @sizes.double(@gap); }
```

```js
set({ gap: '12px' });   // the card is 24px wide
```

It gets the same [nodes](./javascript-functions.mdx) as when you compile, so it needs no changes. Three things are different from a function that only runs when you compile:

- It must be able to run in a browser. An `async` function is an error, and so is a file that imports something only Node or Deno has, such as `node:fs`.
- You cannot read a part of a list or an object it returns, as with `@sizes.pads(@gap)[lg]`. Return that one value instead, or take a list's item with `@less.extract()`.
- It gets the kind of value your stylesheet gives it. If `@gap` is a length, `set({ gap: 'red' })` throws.

Your functions add their own size to the page. Reading and making nodes there adds 9 to 11 KB (4 to 5 KB compressed), or about 16 KB (7 KB) together with a Less function.

## Through variables, mixins and lists

It works through other variables, mixin arguments, lists and nested function calls too:

```less
@use "#less";
@expose brand;
@brand: #c00;
@border: @less.darken(@brand, 10%);
@line: 1px solid @brand;

.tint(@color) { color: @color; }

.a {
  .tint(@brand);              // color: var(--brand, #c00)
  border-color: @border;      // follows @brand
  outline-color: @less.extract(@line, 3);  // follows @brand
}
```

## Several files

- An `@expose` in a file you `@import` or [`@compose`](./compose) works as if it were in yours.
- You can expose a variable that a file you `@import` declares. For a composed file, put `@expose` in that file.
- An `@expose` in a file imported with `(reference)` does nothing.
- When several stylesheets on a page expose the same variable, usually by importing one theme file, `set()` from any of them updates all of them. See [Browser Usage](../usage/using-less-in-the-browser#several-stylesheets).

## Limits

**An exposed variable can only be used in a property value.** CSS has no way to change anything else from a custom property, so these are compile errors:

| Where | Example |
|---|---|
| A selector or property name | `.btn-@{size} { … }` |
| A media query | `@media (min-width: @bp) { … }` |
| A guard, or an `if()` that chooses between `{ … }` blocks | `.a when (@theme = dark) { … }` |
| The file of an `@import` or `@compose` | `@import "@{theme}.less";` |
| What `each()` goes over | `@less.each(@sizes, { … })` |
| A map read by key | `@sizes[sm]`, where `@sizes` is exposed. Expose the values instead: `@sm` in `@sizes: { sm: @sm }` |
| A list spread into arguments | `.box(@sizes...)`, where `@sizes` is exposed |
| A comparison with a function CSS keeps, such as `url()`, inside the condition of an `if()` | `@less.if((@image = url(a.png)), a, b)` |
| An `if()` where only some of the choices are `!important` | `@less.if((@theme = dark), @a, @b)` with `@a: red !important` |
| A descriptor in `@font-face`, `@property`, `@counter-style`, `@view-transition` or `@font-feature-values` | `@font-face { font-family: @font }` |
| The custom property it already is | `:root { --brand: @{brand} }` |
| A `url()` that `rootpath`, `rewriteUrls` or `urlArgs` changes | `url("@{img}.png")` |
| The name of a file to read | `@less.data-uri(@icon)`, `@less.image-size(@icon)` |
| An `async` function, or one from a [`@plugin`](./plugins) | `@fns.load(@gap)` |
| Part of a CSS function in a list that is given to a function | `@list: 1px foo(@gap); @less.length(@list)` |

It is also an error to pass it to a mixin that does one of these with it.

**Names**
- The variable must be declared at the top level, and `@expose` must be written there too, not inside a rule or an at-rule block.
- Two files that each declare and expose the same name are an error, and so are two names that become the same JavaScript name, such as `brand-color` and `brandColor`.

**Values**
- In `+` and `-`, a number without a unit takes the unit of the other side, as it does in all Less math: `(@gap + 1)` is `calc(var(--gap, 10px) + 1px)`.
- The structure is fixed when you compile. `set()` changes values, not which rules or properties exist.
- When a calculation depends on the variable's unit, `set()` accepts only that unit: a variable that started as `10px` cannot become `1em` there, and `set()` throws. A plain `0` is fine: it takes the unit the variable was declared with, so `0` for `@gap: 10px` is `0px`.
- A color that `set()` has to calculate with must be a hex color, or a plain `rgb()` or `hsl()` when your stylesheet writes one of its exposed colors that way. See [Browser Usage](../usage/using-less-in-the-browser#setvalues-element).
- Exposing a variable that is declared twice gives a warning. The last value is the one `set()` replaces.

**Browsers**
- Colors calculated from an exposed variable use CSS [relative color syntax](https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_colors/Relative_colors), which needs a recent browser.

An exposed variable that nothing uses is fine, and adds nothing to the CSS.
