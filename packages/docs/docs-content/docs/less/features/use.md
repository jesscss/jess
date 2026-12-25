---
title: "@use"
slug: "/features/use"
audiences:
  - less
origin: less
---
`@use` brings functions and data into a stylesheet: Less's own functions, a JSON file, or a JavaScript module. For another stylesheet, use [`@compose`](./compose).

```less
@use "#less";
@use "./tokens.json";

.button {
  color: @tokens.brand;
  border-color: @less.darken(#cc0000, 10%);
}
```

`@-use` is another spelling of the same thing. A file with `@use` is in [modern mode](./modern-mode).

## Less functions

`@use "#less";` imports every Less function under the name `@less`:

```less
@use "#less";
.a { color: @less.fade(#3366ff, 50%); }
```

`#less` is a short name for the package module `@jesscss/fns/less`. Either can be used.

## JSON data

A JSON file becomes a map, named after the file:

```json title="tokens.json"
{
  "brand": "#cc0000",
  "size": { "sm": "4px" }
}
```

```less
@use "./tokens.json";

.card {
  color: @tokens.brand;
  padding: @tokens.size.sm;
}
```

```css
.card {
  color: #cc0000;
  padding: 4px;
}
```

`@tokens[brand]` works too.

A string that is a size or a hex color is that value, so you can calculate with it: `(@tokens.size.sm * 2)` is `8px`, and `@less.darken(@tokens.brand, 10%)` works too. Any other string is text, which Less prints as it is. That includes a number with no unit, such as `"500"`, which a color scale often uses as a name. To calculate with a number, write it in the JSON without quotes.

These strings print correctly, but you cannot calculate with them:

- `"rgb(0 0 0 / 50%)"`: write `"#00000080"` to use it in a color function.
- `"4px 8px"`: write `["4px", "8px"]` to read one item, with `@less.extract(@tokens.pad, 1)`. An array prints with commas (`4px, 8px`), so keep the string for a value like `padding`.

The same goes for the strings a JavaScript module exports.

## JavaScript modules

A module's exports become members with the same names:

```js title="sizes.js"
export const gap = '3px';
export function double(size) {
  return `${size.value * 2}px`;
}
```

```less
@use "./sizes.js";

.card {
  gap: @sizes.gap;
  width: @sizes.double(10px);
}
```

```css
.card {
  gap: 3px;
  width: 20px;
}
```

A function receives Less values, not plain numbers: `10px` arrives as an object whose `value` is `10`.

It can return a number, a string, or one of the values it was given. An array is a list, and an object is a map:

```js title="sizes.js"
export const steps = () => ['4px', '8px', '16px'];
export const pads = size => ({ sm: size, lg: `${size.value * 2}px` });
```

```less
@use "#less";
@use "./sizes.js";

.card { padding: @sizes.pads(6px)[lg]; }

@less.each(@sizes.steps(), {
  .gap-@{index} { gap: @value; }
});
```

```css
.card {
  padding: 12px;
}
.gap-1 {
  gap: 4px;
}
.gap-2 {
  gap: 8px;
}
.gap-3 {
  gap: 16px;
}
```

This needs the `@jesscss/plugin-js` package and [Deno](https://deno.com). JavaScript runs in Deno's sandbox while your stylesheet compiles:

```bash
npm install --save-dev @jesscss/plugin-js
```

A function also runs in the browser when you give it a variable you [`@expose`](./expose#your-own-functions), so that its result follows the variable.

`@use` replaces [`@plugin`](./plugins), which is deprecated.

## Rules and limits

- **The name comes from the file name**, and Less has no `as` to change it. `@use "./my-tokens.json";` is read as `@my-tokens`. The file name must work as a variable name, so `my.tokens.json` is an error.
- **Write it at the top level** of the file. It is a syntax error inside a rule.
- **It can come after the code that uses it.** The names are available in the whole file.
- **It is not for stylesheets.** `@use "./theme.less"` is an error; write `@compose "./theme.less"`.
- **It adds nothing to the CSS** by itself.
