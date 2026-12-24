---
title: "Legacy and Modern Mode"
slug: "/features/modern-mode"
audiences:
  - less
origin: less
---
Less 5 reads each `.less` file in one of two modes:

- **Legacy mode** is Less as you know it. Every Less function is available everywhere.
- **Modern mode** is for files that use Less 5's module features. Less functions are imported, and a plain call such as `min()` is the CSS function.

You don't choose the mode with a setting. **A file is in modern mode if it contains [`@use`](./use), [`@compose`](./compose) or [`@expose`](./expose), anywhere in the file.** Every other file is in legacy mode, so your existing Less keeps working as it is.

## What changes

| | Legacy mode | Modern mode |
|---|---|---|
| Turned on by | nothing, it is the default | `@use`, `@compose` or `@expose` in the file |
| Less functions | `darken(red, 10%)` | `@less.darken(red, 10%)`, after `@use "#less";` |
| `if()`, `boolean()`, `each()` | `each(@list, { … })` | `@less.each(@list, { … });`, after `@use "#less";` |
| String formatting | `%("%d px", 3)` | `@less.string-format("%d px", 3)`, after `@use "#less";` |
| A plain `min()`, `max()`, `round()` … | calculated by Less | left for the browser, as CSS |
| Mixins read variables from where they are called | yes, if their own scope has none | no |

Everything else is the same in both modes: variables, nesting, mixins, guards, operations and `:extend`.

## Using Less functions in modern mode

Import them once per file with `@use "#less";`, and put `@less.` in front of each call:

```less
@use "#less";
@brand: #3366ff;

.button {
  color: @less.darken(@brand, 10%);
  width: min(100%, 40rem);
}
```

```css
.button {
  color: #0040ff;
  width: min(100%, 40rem);
}
```

`@less.darken()` is the Less function. `min()` has no `@less.`, so it is CSS's `min()`, and the browser works it out.

End `@less.each(@list, { … });` with a semicolon, like any other call. Less needs it when another rule follows.

:::warning Adding `@expose` or `@use` to an existing file
The file switches to modern mode, so add `@use "#less";` and prefix its Less function calls in the same edit. A Less function you forget is written to the CSS as is, like any function Less does not know:

```less
@expose brand;
@brand: #3366ff;

.button { color: darken(@brand, 10%); }           // ✗ browsers have no darken()
.button { color: @less.darken(@brand, 10%); }     // ✓ with @use "#less";
```
:::

In a guard, `default()` and type checks such as `iscolor()` need no prefix in either mode. Any other Less function does, and without it the guard does not match, with no error:

```less
.m(@c) when (lightness(@c) > 50%) { … }          // ✗ in modern mode, never matches
.m(@c) when (@less.lightness(@c) > 50%) { … }    // ✓
```

## Mixing modes

The mode belongs to the file, not to the project. A legacy file imported into a modern one keeps its functions, and the other way round:

```less title="old.less"
.old { color: darken(red, 10%); }
```

```less title="main.less"
@use "#less";
@import "old.less";

.new { color: @less.darken(red, 10%); }
```

```css
.old {
  color: #cc0000;
}
.new {
  color: #cc0000;
}
```

So you can convert one file at a time.

## Using modern mode everywhere

To put every `.less` file in modern mode, whatever it contains, set [`moduleMode`](../usage/less-options#module-mode) to `modern`:

```bash
lessc --module-mode=modern styles.less styles.css
```

```js title="styles.config.js"
export default {
  language: {
    less: { moduleMode: 'modern' }
  }
};
```

There is no setting that forces legacy mode on a file that uses `@use`, `@compose` or `@expose`.
