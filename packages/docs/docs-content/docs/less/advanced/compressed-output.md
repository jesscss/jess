---
title: "Compressed Output (compress)"
slug: "/advanced/compressed-output"
audiences:
  - less
origin: less
---
`compress` writes smaller CSS that means the same thing:

```bash
npx lessc --compress styles.less styles.css
```

```js
const { css } = await less.render(source, { compress: true });
```

It removes whitespace and comments, and writes numbers, colors and quotes in a shorter form. It never merges,
reorders or drops declarations, so the cascade stays as you wrote it. It works with
[nested or collapsed output](./output-model) and with [source maps](../usage/sourcemaps).

## Whitespace and comments

| | Written | Compressed |
| --- | --- | --- |
| Blocks | `.a { color: red; top: 1px; }` | `.a{color:red;top:1px}` |
| Selector lists | `.a, .b` | `.a,.b` |
| Combinators | `.a > .b`, `.a + .b`, `.a ~ .b` | `.a>.b`, `.a+.b`, `.a~.b` |
| At-rules | `@media (min-width: 40em)` | `@media(min-width:40em)` |
| Lists with commas | `a 1s, b 2s` | `a 1s,b 2s` |
| A slash between values | `12px / 1.5` | `12px/1.5` |
| `!important` | `1px !important` | `1px!important` |
| Empty rules | `.a { }` | *(removed)* |
| Comments | `/* note */` | *(removed)* |

A comment that starts with `/*!`, such as a license, is kept, unless it is inside a value.

## Values

| | Written | Compressed | |
| --- | --- | --- | --- |
| Hex colors | `#ffffff`, `#ff0000` | `#fff`, `red` | The shorter of the hex and the name |
| `rgb()` and `rgba()` | `rgba(0, 0, 0, .65)`, `rgb(255, 0, 0)` | `#000000a6`, `red` | When it is shorter and the same color: whole channels from 0 to 255, and an alpha of at most two decimals |
| Zeros | `0.5`, `-0.5px`, `1.50px` | `.5`, `-.5px`, `1.5px` | |
| Quotes in `url()` | `url("a.png")` | `url(a.png)` | Kept when the address has a space, quote, parenthesis or backslash |
| Quotes in an attribute selector | `[type="text"]` | `[type=text]` | Kept unless the value is a plain name |

Internet Explorer does not read a hex color with an alpha, such as `#000000a6`.

## What stays as you wrote it

- **Color names.** `white` stays `white`: in `animation-name: white` it is not a color.
- **The unit of a zero.** `0px` stays `0px`. Many properties need it, such as
  `transition-duration: 0s`, and so does `calc()`.
- **Other color functions**, such as `hsl()`, `oklch()` and `rgb(0 0 0 / 50%)`. Only the spaces
  after commas and the extra zeros go.
- **Text a variable becomes part of.** With `@c: #ffffff`, `.s-@{c}` and `"@{c}"` keep all six
  digits, because shorter text would be a different name or string.
- **Custom properties.** `--gap: 0.50px` keeps its value, spaces and comments, because a script can
  read them.
- **`calc()`**, and values such as `margin: 0 0 0 0` that have a shorter equivalent.
- **Repeated rules, selectors and media queries.** They are not merged.

## Changes from Less 4

| | Less 4 | Less 5 |
| --- | --- | --- |
| A zero length from a variable or math | `0` | `0px` |
| `a / b`, as in `grid-area: 1 / 2` | Stays | `a/b` |
| Custom properties | Shortened | Stay as written |
| `#ff0000` | Stays | `red` |
| `rgba()` with transparency | Stays | Hex, when shorter |
| `@media (…)` | Keeps the space | `@media(…)` |
| `!important` | Keeps the space | No space |
| Unneeded quotes in `url()` and attribute selectors | Kept | Removed |
