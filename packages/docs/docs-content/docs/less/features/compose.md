---
title: "@compose"
slug: "/features/compose"
audiences:
  - less
origin: less
---
`@compose` adds another stylesheet's CSS to yours, and gives you its variables and mixins under a name. Unlike `@import`, it keeps the two files' names apart.

```less title="theme.less"
@primary: #3366ff;
@spacing: {
  compact: 4px;
  normal: 8px;
}
.pad(@size) { padding: @size; }

.theme-base { color: @primary; }
```

```less title="app.less"
@compose "./theme.less";

.button {
  color: @theme.primary;
  margin: @theme.spacing.normal;
  @theme.pad(3px);
}
```

```css
.theme-base {
  color: #3366ff;
}
.button {
  color: #3366ff;
  margin: 8px;
  padding: 3px;
}
```

Inside `@{…}`, leave out the first `@`: `"@{theme.primary}"`, `.card-@{theme.primary}`.

A call on the name runs a mixin of the file. End it with `;`: a call that runs into the next line is an error. As with `@import`, a plain class or id rule is a mixin too, and an id can hold more of them:

| In `theme.less` | The call |
|---|---|
| `.pad(@size) { … }` or `#pad(@size) { … }` | `@theme.pad(3px);` |
| `.card { … }` | `@theme.card();` |
| `#grid { .row() { … } }` | `@theme.grid.row();` |

If the file has both `.pad` and `#pad`, the call runs `.pad`.

Put `!important` after the call to mark everything it writes: `@theme.pad(3px) !important;`.

`@-compose` is another spelling of the same thing. A file with `@compose` is in [modern mode](./modern-mode), but the file it loads keeps its own mode.

## Choosing the name

The name comes from the file name. Pick your own with `as`:

```less
@compose "./theme.less" as brand;
.button { color: @brand.primary; }
```

`as *` drops the name, so the members are used directly:

```less
@compose "./layout.less" as *;
.card { gap: @card-gap; .row(); #grid.cell(); }
```

Prefer a name. With `as *`, it is hard to see where a variable came from.

## What each file can see

- **You see the members of the file and of the sheets it `@import`s.** If `theme.less` loads `colors.less` with `@compose` instead, you cannot reach the members of `colors.less` through `@theme`. Compose it yourself if you need them.
- **The file cannot see yours.** It never reads a variable from the stylesheet that loads it. Pass values in with `with` or `set`.
- **`:extend` does cross files.** Your stylesheet can extend a selector from the loaded one.

## Changing its variables

Every top-level variable in a stylesheet is a default you can replace.

`with` changes them for this one use:

```less
@compose "./theme.less" with {
  @primary: rebeccapurple;
}
```

```css
.theme-base {
  color: rebeccapurple;
}
```

A value can be a map, too:

```less
@compose "./theme.less" with {
  @spacing: {
    compact: 2px;
    normal: 4px;
  }
}
```

`set` changes them for the whole compilation, so every plain `@compose` of the same file after it gets the same values:

```less
@compose "./theme.less" set { @primary: red; }
@compose "./theme.less" as theme2;     // @theme2.primary is red too
```

A name comes before either one: `@compose "./theme.less" as brand with { … }`.

The file's CSS is written once, however many times it is composed. The exception is `with`: each `with` writes its own copy, because its values can differ.

## Rules and limits

- **Write it at the top level** of a stylesheet. Inside a rule, a mixin or an at-rule block, it is an error.
- **`set` comes first, and once.** It is an error after a plain `@compose` of the same file, and so is a second `set` with different values.
- **A name in `with` or `set` that the file does not declare is ignored**, without a message. Check the spelling if a value has no effect.
- **Two modules can't share a name.** `buttons/index.less` and `cards/index.less` would both be `@index`, which is an error: name one with `as`.
- **It is not for functions or data.** Use [`@use`](./use) for those.

## `@compose` or `@import`?

Use `@compose` for new code. [`@import`](./imports) still works, but everything it loads shares one set of names, and those names carry on through every further import.
