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

To read one value a mixin sets, put its name in brackets after the call: `width: @theme.pad(3px)[padding];`, or `[@name]` for a variable. This works as it does [without a module](./mixins-as-functions).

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

The file's CSS is written once, however many times you compose it. There is one more copy for each different set of `with` values, and, as with `@import`, for each different [condition](#options-and-conditions).

You can `@import` a file in one place and `@compose` it in another, so a project can move over one file at a time. Whichever comes first writes the CSS.

## Options and conditions

`@compose` takes the same [options](./imports) and conditions as `@import`:

```less
@compose (reference) "./theme.less";              // its members, without its CSS
@compose (optional) "./local-overrides.less";     // no error if there is no such file
@compose "./print.less" print;                    // its CSS inside @media print
@compose "./reset.less" layer(reset);             // its CSS inside @layer reset
```

`(reference)` is the one to reach for when you only want a file's variables and mixins.

End the line with `;`, as you do with `@import`: only a `with` or `set` block can do without one.

Conditions come last, after a name, and in the order CSS gives them: `layer`, `supports()`, then a media query. One `@compose` cannot have both conditions and `with` or `set`. To use both, set the values without writing the CSS, then write it:

```less
@compose (reference) "./theme.less" set { @primary: red; }
@compose "./theme.less" as printed print;
```

## Rules and limits

- **Write it at the top level** of a stylesheet. Inside a rule, a mixin or an at-rule block, it is an error.
- **`set` comes first, and once.** It is an error after a plain `@compose` or an `@import` of the same file, and so is a second `set` with different values.
- **A name in `with` or `set` that the file does not declare is ignored**, without a message. Check the spelling if a value has no effect.
- **Two modules can't share a name.** `buttons/index.less` and `cards/index.less` would both be `@index`, which is an error: name one with `as`.
- **It is not for functions or data.** Use [`@use`](./use) for those.

## `@compose` or `@import`?

Use `@compose` for new code. It can replace an `@import` at the top level of a file: it takes the same options and writes the same CSS. What changes is the names. Everything `@import` loads shares one set of names, which carries on through every further import and can be overridden by any of them. A composed file keeps its names to itself, and cannot read yours.

Three things differ:

- `@compose` must be at the top level. [`@import`](./imports) can be inside a rule.
- `@compose "x.css"` reads the file. `@import "x.css"` leaves the import in your CSS.
- `@compose` never leaves a URL for the browser to load. Use `@compose (css)` or `@import` for that.
