---
title: "Migrating to v5"
slug: "/usage/migrating-to-v5"
audiences:
  - less
origin: less
---

What changes when you move from Less 4 to Less 5, and what to do about it.

## The big changes

Most Less 4 files compile in Less 5 as they are. These are the changes you are most likely
to notice. Each links to the details below.

| | Less 4 | Less 5 | To keep the old result |
|---|---|---|---|
| [Nested rules](#css-nesting-support) | Flattened: `.a .b { … }` | Written as CSS nesting: `.a { .b { … } }` | `collapseNesting: 'concat'` |
| [The browser](#browser-usage-status) | `less.js` compiles in the page | Compiled before you publish. The page changes values with `set()` | A development build, not for production |
| [A variable in a custom property](#custom-properties) | `--x: @c` gives `--x: red` | `--x: @c`, with a warning | Write `--x: @{c}` |
| [A variable as a whole media query](#at-rule-variables-require-interpolation) | `@media @phone { … }` | An error | Write `@media @{phone} { … }` |
| [Math on different units](#values-and-math) | `1px + 1em` gives `2px` | `calc(1px + 1em)`, with a warning | `unitMode: 'loose'` |
| A media query inside a media query | Joined with `and` | Nested, which browsers read the same way | |
| [Inline JavaScript](#deprecated-but-still-working) | Built in, off by default | Needs `@jesscss/plugin-js`, and is deprecated | `javascriptEnabled: true`, with that package |
| [`@plugin` and JavaScript files](#safer-javascript-execution-model) | Run in Node.js, and can read your files | Run in a sandbox, and need `@jesscss/plugin-js` | |
| [Files imported from a URL](#remote-imports-are-opt-in) | Downloaded when you compile | Left for the browser, unless you allow the site | `--allow-remote-imports`, with `@jesscss/plugin-remote-import` |
| `less.render()` with a callback | Can call it before `render()` returns | Always calls it later | |
| Node.js | 18 or later | 20.19, 22.12 or later | |

### Try it on your project

1. Install it beside your other tools: `npm install --save-dev less@alpha`. With Vite or
   webpack, [npm needs one more setting](./bundlers).
2. Check each file you compile: `npx lessc --lint styles.less`. It writes nothing, and lists
   what stops the file from compiling and what it can tell has changed. See
   [Linting](./linting).
3. To compare with your Less 4 CSS, use the two options that keep Less 4's output:

   ```bash
   npx lessc --collapse-nesting=concat --unit-mode=loose styles.less styles.css
   ```

4. If the page uses `less.js`, [move it to a build](./using-less-in-the-browser#move-a-page-from-less-4).

## Browser usage status

Less 5 does not compile in the browser in production. Compile at build time, and use [`@expose`](./using-less-in-the-browser) for the values the page changes while it runs. It replaces `less.modifyVars()`:

```js
// Less 4: loads the compiler, and recompiles every stylesheet
less.modifyVars({ '@brand': '#08f' });

// Less 5: sets custom properties
import { set } from './theme.less';
set({ brand: '#08f' });
```

`modifyVars` is also exported, as [another name for `set`](./using-less-in-the-browser#modifyvars) that takes `'@brand'`.

A [development build](./using-less-in-the-browser#development-build) that compiles in the page is still included.

## Changes in 5.x

### New Jess engine

Less 5 runs on the Jess engine, which is designed to match CSS behavior more accurately while keeping Less semantics where expected.

### Legacy and modern mode

Existing files keep every Less function without importing it. A file that uses one of Less 5's module at-rules ([`@use`](../features/use), [`@compose`](../features/compose) or [`@expose`](../features/expose)) switches to modern mode, where Less functions are imported and called as `@less.darken()`. See [Legacy and Modern Mode](../features/modern-mode).

### CSS nesting support

Nesting behavior is now first-class in the engine.

Important default: Less 5.x keeps nested structure by default (`collapseNesting: false`), so the output is native CSS nesting. Less 4.x always flattened nested rules; set `collapseNesting` to `'native'` or `'compact'` to flatten.

Default behavior example (`collapseNesting: false`):

```less
.card {
  padding: 1rem;

  .title {
    font-weight: 600;
  }

  @media (min-width: 48rem) {
    padding: 1.25rem;
  }
}
```

Compiles to:

<!-- v5-example -->
```css
.card {
  padding: 1rem;
  .title {
    font-weight: 600;
  }
  @media (min-width: 48rem) {
    padding: 1.25rem;
  }
}
```

With `collapseNesting: 'native'`, the same source flattens to the shape Less 4.x wrote:

<!-- v5-example {"collapseNesting": "native"} -->
```css
.card {
  padding: 1rem;
}
.card .title {
  font-weight: 600;
}
@media (min-width: 48rem) {
  .card {
    padding: 1.25rem;
  }
}
```

`collapseNesting` takes `false` (the default), `'native'`, `'compact'` or `'concat'`. `true` still works as a deprecated spelling of `'native'`.

If a stylesheet you can't edit depends on how Less 4.x joined selectors, use `'concat'`. It joins them as text, one selector per parent, and never writes `:is()`:

```less
.dot, #b .small {
  .title { height: 1px; }
}
.select .box {
  .disabled& { color: gray; }
}
```

<!-- v5-example {"collapseNesting": "concat"} -->
```css
/* Less 5.x, 'concat': the same as Less 4.x */
.dot .title,
#b .small .title { height: 1px; }
.disabled.select .box { color: gray; }
```

These selectors can match other elements, or weigh less, than the nesting you wrote means in CSS. In the other modes, Less warns when it finds a `.disabled&` that `'concat'` would join differently.

Nested `@media` rules are never merged, in any mode: `@media screen { @media (min-width: 40em) { … } }` stays two nested `@media` rules, which CSS allows. Less 4.x merged them into `@media screen and (min-width: 40em)`.

### Flattened selector lists use `:is()`

When you flatten, a nested rule under a selector list is written the way a browser reads native nesting, not as Less 4.x's comma-separated cascade. The parent list is factored into one `:is()`:

```less
.a, #b {
  .c { color: red; }
}
```

<!-- v5-example {"collapseNesting": "native"} -->
```css
/* Less 4.x */
.a .c, #b .c { color: red; }

/* Less 5.x, 'native' and 'compact' */
:is(.a, #b) .c { color: red; }
```

An `:is()` scores as its most specific argument, so `.a .c` now has the specificity of `#b .c`, exactly as it does under native CSS nesting. Where every parent has the same specificity, nothing changes.

`'native'` also folds a nested child list into `:is()` where the fold changes neither specificity nor which elements match: `.t { th, .x, td, thead th { … } }` gives `.t :is(th, td), .t .x, .t thead th`. `'compact'` folds every descendant child list (`.t :is(th, .x, td, thead th)`), scoring each branch at the group's highest specificity.

No flatten style folds a child branch with a pseudo-element into `:is()`. A parent that ends in a pseudo-element and would have something written after it, such as `&:hover`, gets a rule of its own, with the declarations repeated. A browser that rejects that selector then drops only that rule, and the other parents keep matching:

```less
.a::before, .b, .c {
  &:hover { color: red; }
}
```

<!-- v5-example {"collapseNesting": "native"} -->
```css
/* Less 4.x: one list. A browser that rejects .a::before:hover drops all of it, .b:hover included. */
.a::before:hover, .b:hover, .c:hover { color: red; }

/* Less 5.x: the pseudo-element parent is written on its own. */
.a::before:hover { color: red; }
:is(.b, .c):hover { color: red; }
```

An extend does the same, in nested output too: `.a .c:hover { color: red; } .p::before:extend(.c all) {}` gives `.a .c:hover` and `.a .p::before:hover` a rule each, where Less 4.x wrote them as one list.

See [Selector Compaction](../advanced/selector-compaction) for every rule.

### At-rule variables require interpolation

Less 4.x deprecated bare variables in at-rule preludes, names, and identifiers.
Less 5.x removes that syntax so at-rules remain unambiguous as CSS evolves.
Wrap the variable reference in `@{...}` instead:

```less
@breakpoint: (min-width: 48rem);
@animation-name: fade-in;

// Removed in 5.x:
// @media @breakpoint { ... }
// @keyframes @animation-name { ... }

// Less 5.x:
@media @{breakpoint} {
  .card {
    animation: @animation-name 180ms ease-out;
  }
}

@keyframes @{animation-name} {
  from { opacity: 0; }
  to { opacity: 1; }
}
```

This change applies anywhere a variable supplies at-rule syntax, including
`@media`, `@supports`, `@container`, `@layer`, and `@keyframes`. Variables used
inside ordinary declaration values keep the familiar `@name` spelling.

### Less-style parent suffix selectors (`&-1`)

Less 5.x also supports Less-style parent suffix composition such as `&-1`. This is a Less feature (not native CSS nesting syntax), and it remains useful for utility/variant naming.

Example:

```less
.col {
  &-1 {
    width: 8.333%;
  }
  &-2 {
    width: 16.666%;
  }
}
```

Compiles to:

<!-- v5-example -->
```css
.col-1 {
  width: 8.333%;
}
.col-2 {
  width: 16.666%;
}
```

This holds in the default nested output too, and for every name built on the parent (`&__el`, `&--mod`, `&-suffix`): CSS nesting has no name concatenation, and a browser would read a nested `&__el` as `&` followed by an element named `__el`. Such a rule is written flattened where it stands, so the rest of its parent's block keeps its order around it:

```less
.btn {
  color: black;
  &--primary {
    color: white;
  }
  border: 0;
}
```

```css
.btn {
  color: black;
}
.btn--primary {
  color: white;
}
.btn {
  border: 0;
}
```

### Extend groups its additions with `:is()`

An `all` extend that matches part of a selector adds the extender inside an `:is()` at that spot, instead of repeating the rest of the selector the way Less 4.x did. This happens in every output mode, nested included. An extender is grouped only with alternatives of the same specificity, so each selector keeps the specificity it had in Less 4.x:

```less
.a .c { color: red; }
.d:extend(.c all) {}
#e:extend(.c all) {}
```

<!-- v5-example -->
```css
/* Less 4.x */
.a .c, .a .d, .a #e { color: red; }

/* Less 5.x */
.a :is(.c, .d),
.a #e {
  color: red;
}
```

An extender that has a space or a combinator stays one unit after the selector it joins: with `.p .q:extend(.c all)`, `.a > .c` adds `.a > :is(.p .q)`, which matches a `.p .q` directly inside `.a`, wherever its `.p` is. Less 4.x wrote `.a > .p .q`.

An extend now also matches an `:nth-*()` target written with different spacing: `.b:extend(.x:nth-child(2n+1))` extends `.x:nth-child(2n + 1)`, which Less 4.x left alone.

See [Extend and `:is()` Wrapping](../advanced/extend-is-wrapping) for the full rules.

Syntax note: per-selector `all` in multi-target extends is deprecated in favor of a single `!all` flag on the extend call to reduce ambiguity.

```less
// Deprecated:
&:extend(.a all,
.b all);

// Preferred:
&:extend(.a,
.b !all);
```

A larger example:

```less
.sidebar {
  .box {
    margin: 10px 0;
  }
}

.sidebar2 {
  &:extend(.sidebar !all);
}

.type1 {
  .sidebar3 {
    &:extend(.sidebar !all);
  }
}
```

Less 5.x writes, in every output mode:

<!-- v5-example -->
```css
:is(.sidebar, .sidebar2) .box,
.type1 .sidebar3 .box {
  margin: 10px 0;
}
```

`.type1 .sidebar3` stays out of the `:is()` because its specificity differs from `.sidebar`'s. Less 4.x wrote `.sidebar .box, .sidebar2 .box, .type1 .sidebar3 .box`.

Migration tip: keep a focused fixture around `extend` + nested/media selectors and diff CSS output before rollout.

### Variable resolution now follows source-order evaluation

Less 4.x had a few eager-resolution edge cases where a later mixin call could appear to retroactively change an earlier declaration in the same ruleset. Less 5.x does not preserve that behavior.

Declarations now resolve in source order against the scope that exists when the declaration is evaluated. A later mixin call can still leak variables into the current scope where Less semantics require it, but it does not rewrite an earlier declaration that has already been evaluated.

Example:

```less
@mix: blue;

.mixin() {
  @mix: #989;
}

.tiny-scope {
  color: @mix;
  .mixin();
}
```

Less 5.x compiles this to:

<!-- v5-example -->
```css
.tiny-scope {
  color: blue;
}
```

This is a breaking change from older Less behavior, but it matches a more predictable evaluation model: later side effects do not retroactively change earlier sibling declarations.

**A variable is read where it is defined.** Below, `@var` is defined at the root, so its `@a` is the root's. Less 4.x read the `@a` next to the use, and wrote `9%`:

```less
@a: 100%;
@var: @a;

.lazy-eval {
  @a: 9%;
  width: @var;
}
```

<!-- v5-example -->
```css
.lazy-eval {
  width: 100%;
}
```

To get `9%`, change `@var` where you use it, or pass `@a` to a mixin.

### Values and math

Most values compile exactly as before. These are the changes you can see in the output. For comparisons and guards, see the evaluation table in [Migrating Less 4.x → 5.x](../guides/migrating-less-4-to-5#evaluation-differences-comparison-truthiness-arguments).

**A slash between values is spaced.** A `/` that does not divide is written with a space on each side, like the other separators: `font: bold 12px/1.5 sans-serif` gives `font: bold 12px / 1.5 sans-serif`, and `16/9` gives `16 / 9`. The spaces mean nothing to CSS. See [Value & Separator Formatting](../advanced/value-formatting).

**Parentheses around a value that nothing computes are kept.** `c: (10vh)` stays `c: (10vh)`, and `var(--a, (10px))` keeps its parentheses; Less 4.x wrote `10vh` and `var(--a, 10px)`. Parentheses around a calculation that is resolved still disappear, as in Less 4.x: `(2px + 3px)` is `5px`, and with `@a: 10vh`, `width: (@a)` is `width: 10vh`. A variable that names a list keeps them: with `@l: 1px 2px`, `(@l)` stays `(1px 2px)`.

**Parentheses around text are kept.** An escaped string (`~"…"`, `e()`, `escape()`) is text, not a computed value, so it prints as written, the parentheses written around it included, through a variable or a mixin argument too: `(e("foo"))` is `(foo)`, and with `@t: (e("1px + 2px"))`, `calc(2 * @t)` is `calc(2 * (1px + 2px))`, where Less 4.x wrote `calc(2 * 1px + 2px)`, which means something else. Only an interpolation or a function reading the text gets it without them: `@a: (~"x"); .x-@{a}` is `.x-x`.

**Numbers you write are kept as written.** `0.50em`, `1.0px` and `1.23456789123px` stay as they are; Less 4.x wrote `0.5em`, `1px` and `1.23456789px`. A computed number is no longer rounded to 8 decimal places: `(1 / 3)` is `0.33333333333` and `(10px / 3)` is `3.3333333333px`, where Less 4.x wrote `0.33333333` and `3.33333333px`.

**Mixing a transparent color gives a different color.** `mix()`, `tint()` and `shade()` now weigh each color by how opaque it is, as CSS `color-mix()`, gradients and transitions do: `mix(rgba(100, 0, 0, 1), rgba(0, 100, 0, 0.5))` is `rgba(67, 33, 0, 0.75)`, where Less 4.x wrote `rgba(75, 25, 0, 0.75)`. Two opaque colors mix as before.

**Repeated declarations are kept.** `a: 1; a: 1;` is written twice, with `compress` too; Less 4.x dropped an identical repeat.

**`!important` is written after a space.** `c!important` is `c !important`.

**Two different units are kept as `calc()`.** A unitless number added to or subtracted from a dimension takes its unit, as in Less 4.x (`4 + 3px` is `7px`, `1.5 - 1rem` is `0.5rem`), whatever `unitMode` is set. Two units that do not convert are no longer guessed at:

<!-- v5-example-table {"template": ".a { v: $$; }"} -->
| expression | Less 4.x | Less 5.x (default) |
| --- | --- | --- |
| `1px + 1em` | `2px` | `calc(1px + 1em)` |
| `100% - 10px` | `90%` | `calc(100% - 10px)` |
| `@x * 2` with `@x: 1px + 1em` | `4px` | `calc((1px + 1em) * 2)` |

Each kept operation reports an `eval/unexpressible-unit` warning. So does multiplying or dividing two units into one CSS doesn't have: `(1px * 2px)` is `2px`, as in Less 4.x, and the warning tells you to remove one unit. `unitMode: 'strict'` makes it an error, and `unitMode: 'loose'` gives the Less 4.x answer. See [Unit Mode](./less-options#unit-mode).

**Math functions keep math they cannot compute.** `min(100% - 30px)` stays `min(100% - 30px)` (Less 4.x wrote `70%`), with the same warning. In `min()` and `max()`, a unitless argument compares as if it had the other arguments' unit and takes that unit when it wins: `max(4, 3px)` is `4px` (Less 4.x wrote `4`). Arguments in two different units cannot be compared, so the call is written out as you wrote it: `min(6em, 5, 4ex)` stays as written, where Less 4.x reduced it to `min(5, 4ex)`.

**A built-in call that fails is written out as-is.** A Less built-in called with more arguments than it takes, or with arguments it cannot compute, is written out instead of guessing: `percentage(0.5, 1)` stays as written (Less 4.x dropped the extra argument and wrote `50%`), and `sqrt(-4)` stays as written (Less 4.x stopped with an error). Set `functionMode: 'error'` to make every failed call an error.

**`round()` rounds a tie away from zero, as in Less 4.x** (`round(2.5)` is `3`, `round(-2.5)` is `-3`).

**An escaped string is never read back as a number, color or keyword.** `~"…"` and `e()` produce text, and stay text wherever they are used:

```less
@x: 0.5;
.a {
  b: percentage(@x);        // 50%
  c: percentage(~"@{x}");   // percentage(0.5): written out, not computed
}
```

Less 4.x stopped with an error on `percentage(~"@{x}")`. To compute with a value, pass the value itself (`percentage(@x)`). A guard follows the same rule: `when (~"true")` no longer matches.

### Custom properties

**Breaking change.** A custom property's value is CSS text, written as you wrote it. Less adds only `@{…}` interpolation: a bare variable, an escape, a function call and math are all written as they are. In Less 4.x, `--x: @c` was replaced with the variable's value; in Less 5.x it is written `--x: @c`. Write `--x: @{c}` to insert the value:

<!-- v5-example-table {"template": ".a { $$ }"} -->
| | Less 4.x | Less 5.x |
| --- | --- | --- |
| `--x: @c;` with `@c: red` | `--x: red;` | `--x: @c;` |
| `--x: @{c};` with `@c: red` | `--x: red;` | `--x: red;` |
| `--y: calc(@c + 1px);` with `@c: red` | `--y: calc(red + 1px);` | `--y: calc(@c + 1px);` |
| `--y: ~"red";` | `--y: red;` | `--y: ~"red";` |
| `--z: percentage(0.5);` | `--z: 50%;` | `--z: percentage(0.5);` |
| `a: var(--x, e("red"));` | `a: var(--x, red);` | `a: var(--x, red);` |
| `a: var(--x, (1px + 2px));` | `a: var(--x, 3px);` | `a: var(--x, 3px);` |

The value in a `style()` query (`@container style(--x: @{c})`) is read the same way, and so is a `var()` written inside a custom property (`--y: var(--x, @c)` is written as is). Because the variable is never looked up, an undefined one is not an error: `--x: @nope` is written as is, where Less 4.x stopped with `variable @nope is undefined`. To compute the value, compute it in a variable and interpolate the variable: `@p: percentage(0.5); .a { --z: @{p}; }` gives `--z: 50%`.

In an ordinary declaration, `var()` is a CSS function, so its fallback is an argument and is evaluated like any CSS function's arguments: a Less variable in it is replaced (`color: var(--x, @c)` gives `color: var(--x, red)`), and so are escapes, function calls and math, as the last two rows of the table show. The arguments of `rgb()`, `rgba()`, `hsl()` and `hsla()` are evaluated too, and the call stays a CSS call: `rgb(@a * 2, 0, 0)` with `@a: 10` gives `rgb(20, 0, 0)`. A fallback may hold any balanced CSS: `var(--x, {a: b})`, `var(--x, (a; b))` and `var(--x, foo({a, b}))` are written as they are, with the Less variables, calls and math in them evaluated. Punctuation no CSS value takes, outside a `{…}` or `[…]`, is an error (`var(--x, a:b)`).

CSS has no `//` comment, so `//` inside a custom property is part of the value:

```less
.a {
  --x: // note
    red;
}
```

Less 5.x keeps both lines of the value, `// note` and `red`; Less 4.x removed the `// note`. The same holds in a `var()` fallback. Because the text after `//` is value text, a quote in it opens a string, and a string cannot run past the end of the line, so this is a parse error:

```less
.a {
  --x: // don't
    red;
}
```

Use `/* … */` for a comment in a custom property.

Block comments in a custom property's value are kept (`--y: /* c */ blue` is written as is; Less 4.x dropped the comment), and the whitespace around the value is trimmed.

### `urlArgs` on a quoted CSS `@import`

`urlArgs: 'v=1'` writes `@import "a.css"` as `@import "a.css?v=1"`, as it does `@import url(a.css)`. Less 4.x added it only to the `url()` form.

### Escaped `url()` bodies are left as written

An escaped string inside `url()` — `url(~"img/b.png")`, or a variable holding one — is text you wrote exactly, so `rootpath`, `rewriteUrls` and `urlArgs` all leave it alone:

| `url(~"b.png")` with | Less 4.x | Less 5.x |
| --- | --- | --- |
| `rootpath: 'r/'` | `url(r/b.png)` | `url(b.png)` |
| `urlArgs: 'v=1'` | `url(b.png?v=1)` | `url(b.png)` |

Rewriting the body could write a broken URL: for `url(~"'b.png'")`, Less 4.x wrote `url(r/'b.png')`. Use a quoted string (`url("b.png")`, or `url("@{base}/b.png")`) when you want the options to apply. Since a cache-busting `urlArgs` is easy to lose this way, each escaped `url()` it skips reports an `eval/url-option-skipped` warning naming the URL.

### Selectors

- **A top-level selector cannot start with a combinator.** `> .container { … }` outside any rule is an error, since it has nothing to be a child of. Inside a rule (`.navbar { > .container { … } }`) it works as before. Bootstrap's Less port 2.5.1 has one such rule in `_navbar.less`; wrap it in `.navbar { … }`.
- **Slashed combinators are invalid selectors.** `/deep/`, `/shadow/` and any other `/word/` between selectors are not CSS, and `.a /deep/ .b { … }` is a parse error. Less 4.x passed them through. A `/word/` inside a declaration value (`src: local(Foo/Bar/Baz)`) is unaffected.
- **Attribute selectors keep their spelling.** `a[href="y"i]` stays tight; Less 4.x inserted a space before the flag.
- **`An+B` arguments are written without spaces.** `:nth-child(2n + 1)` is `:nth-child(2n+1)` and `:nth-child( odd )` is `:nth-child(odd)`; Less 4.x kept your spacing.

### Imports

Each sheet is still imported once, with these differences from Less 4.x:

- `@import (reference) "t.less"; @import "t.less";` renders the sheet. You asked to see it; Less 4.x dropped the second import and rendered nothing.
- `@import (multiple) "t.less"; @import "t.less";` renders the sheet twice. A `(multiple)` import does not count toward import-once; Less 4.x rendered it once.
- A `(multiple)` import of a file that is still being imported around it (a file that imports itself with `(multiple)`) is an `import/cycle` error, where Less 4.x never finished.
- A root `@import "t.less"` that comes after the same sheet was imported inside a ruleset or an at-rule block (`.wrap { @import "t.less"; }` or `@media print { @import "t.less"; }`) still renders the sheet at the root. Less 4.x skipped the root import.

### Ant Design, NG-ZORRO and Semantic UI

These libraries compile with Less 5's defaults, but some of their components rely on how Less 4.x joined selectors or divided units. Without these options, Ant Design 4 and NG-ZORRO lose their right-to-left layouts, Ant Design 4's disabled selects look enabled, and Semantic UI's dropdown arrows move to the corner.

| Library | Add |
| --- | --- |
| Ant Design 3 and 4, NG-ZORRO | `collapseNesting: 'concat'`, `unitMode: 'loose'` |
| Semantic UI | `unitMode: 'loose'` |

```js
await less.render(source, {
  filename,
  math: 'always',
  javascriptEnabled: true, // Ant Design and NG-ZORRO
  collapseNesting: 'concat',
  unitMode: 'loose'
});
```

`javascriptEnabled` needs the `@jesscss/plugin-js` package. See [Inline JavaScript](../advanced/inline-javascript.md).

Two differences remain, and both come from the libraries' source. `--x: @var` is written as is, so Ant Design 4 and NG-ZORRO tooltips and popovers have no arrow, and `--antd-wave-shadow-color` (Ant Design 3 too) isn't a color. Declarations stay where they were written, so a borderless number input keeps its border.

### Options can also come from a `styles.config`

In Less 4.x the options passed to `less.render()` or `lessc` were the whole configuration. Less 5 also reads a `styles.config.*` file, and works the options out for each file it compiles, imported files included:

- A file uses every `styles.config.*` in its own folder and the folders above it, up to its package root (the first folder up with a `package.json`), merged, the nearest winning setting by setting: a subfolder's config only needs the settings that differ. An imported file in another folder uses the configs above it. No config is loaded for a file under `node_modules`.
- An option you pass to `less.render()` or `lessc` wins over the same option in that config; the config supplies the options you leave unset. With no config file, the options you pass are the whole configuration, as in Less 4.x.
- A file's settings are its language's defaults, under the config's `compile` block, under the block for its language (`language.less` for a `.less` file). The options you pass are `language.less` options, so they reach `.less` files only: an imported `.jess` or `.scss` file keeps its own defaults and settings.

See [Less.js Options](./less-options#cross-platform-options).

### Safer JavaScript execution model

One surprising behavior for some teams is that legacy Less workflows could execute JavaScript (including via `.js` imports). That became a real security concern in setups where front-end input was passed directly into a Less compiler.

In 5.x, executable JavaScript has a stronger opt-in model: local/package JS and legacy file-based `@plugin` execution require `@jesscss/plugin-js` and run on Deno, which is secure by default. JSON imports are data-only and do not need that runtime. Deno-backed scripts cannot read outside the configured script sandbox root, cannot access Node `process` or environment variables by default, and cannot use the network unless plugin-js policy explicitly allows it.

The sandbox root is the directory of the `styles.config.*` above the entry file, or the entry file's own directory when there is none (the current working directory for a source with no file path), so a `@plugin` script outside your project is refused, except an installed package the stylesheet names, whose own directory is readable wherever package resolution found it. Set `compile.jsReadRoot` in a `styles.config.*` to an absolute path to choose another root. See [Pre-Loaded Plugins](./plugins#less-5x-script-runtime-policy).

To turn off executable scripts entirely, use `disableScriptModules`. This also
disables file-based `@plugin`. The old `disablePluginRule` option is still
recognized for Less compatibility, but it is deprecated and maps to the same
runtime switch.

A file-based `@plugin` script may `require()` its own sibling CommonJS files
(`./file`, `../file`) inside that sandbox root; Node built-ins and npm packages
are not available to it. Plugins that register functions keep working, and so do
plugins in the `plugins` option that add a [file manager](./plugins#file-managers)
or [change the finished CSS](./plugins#plugins-that-change-the-css), such as
`less-plugin-autoprefix`. A plugin that adds a visitor
or pre-processor is refused with a `plugin/unsupported-feature` error.
See [Plugins](../features/plugins).

Example migration path:

```less
// 4.x-era pattern (legacy):
@columns: `Math.max(12, 8) `;
```

Prefer explicit Less expressions/functions where possible:

```less
@columns: max(12, 8);
```

If your project still requires JS evaluation, move that usage behind the optional plugin/runtime policy path and validate behavior in CI before enabling broadly.

### Remote imports are opt-in

Less 4.x downloaded any `@import "https://…"` while compiling. In 5.x nothing is downloaded by default: a URL import stays in the output as a plain CSS `@import`, and one that can never be plain CSS — `(reference)`, `(less)` or `(inline)` — is an error. If you import Less from a CDN, list its host with `@jesscss/plugin-remote-import` — see [Remote Imports](./less-options.md#remote-imports).

### Moving sources to `.jess`

If you convert Less files to `.jess`, note that `.jess` math is strict about units by default: `$(1px + 3em)`, `$(1px * 2px)` and `$(1 / 2px)` are `eval/invalid-unit-arithmetic` errors, where `.less` keeps them as `calc()` with a warning. A unitless number still takes the other operand's unit (`$(1 + 2px)` is `3px`). Write `calc(1px + 3em)` when the browser should resolve it, or set `unitMode: 'preserve'`.

## Deprecations and removals to plan for

These are the migration-impact items that frequently break older workflows:

### Deprecated, but still working

Each of these prints a warning and will be removed in a future version:

- **Variable names that start with a digit** (`@14px: 1rem;`). Start the name with a
  letter, `-` or `_`.
- **A combinator at the end of a selector** (`table > { thead { … } }`). Move it to the
  nested rules: `table { > thead { … } }`. Less 5 keeps the combinator, where Less 4
  dropped it from the output.
- **Inline JavaScript** in backticks. It needs `javascriptEnabled: true` and the
  `@jesscss/plugin-js` package, and it can no longer reach files, environment variables
  or the network. See [Inline JavaScript](../advanced/inline-javascript.md).

### Names that are now an error

These names aren't valid in CSS, so Less 5 stops at them and says so:

- **A mixin or variable named with just a dash** (`.-() { }`, `@-: 1px;`).
- **A mixin, class or id that starts with a number** (`.1() { }`, `.-1() { }`). Write
  `.mixin-1() { }`, for example. Variables that start with a digit still work, with the
  warning above.

### Moving away from inline JavaScript

Use a plain Less expression, or a JavaScript module loaded with `@use` and called through
its namespace.

Example:

```less
// legacy
@assetVersion: ` "2026-03" `;

// preferred
@assetVersion: "2026-03";
```

For reusable JavaScript logic, export a function from a module and call it
through the explicit module binding:

```less
@use "./asset.js";

.build {
  version: @asset.version();
}
```

See [Writing functions in JavaScript](../features/javascript-functions.mdx) for what a function receives and returns. It is not what a `@plugin` function gets: a size has `number` instead of `value`, and you make one with `dimension()`.

### Math mode changes

- Legacy `strictMath` workflows should move to the `math` option. `strictMath` is still accepted: `true` means `math: 'parens'`, and setting it logs a deprecation warning.
- `strict-legacy` was removed in Less 4.0; it is still accepted and means `parens`.
- `math: 'always'` (Less 3.x's eager math) still works; `parens-division` is the default.
- Under `math: 'always'`, the slash before the alpha in a CSS colour function (`rgb()`, `rgba()`, `hsl()`, `hsla()`, `hwb()`, `lab()`, `lch()`, `oklab()`, `oklch()`, `color()`) is a separator, never a division: `rgb(0 128 255 / 50%)` stays `rgb(0 128 255 / 50%)`, where Less 4.x divided it (`#008005`). Wrap a division in parens to keep it: `hwb(1 2% (6% / 2))` is `hwb(1 2% 3%)`. So is the slash before the line height in `font`: `font: 14px/1.5 Arial` stays `font: 14px / 1.5 Arial`. Only a slash written in the `font` declaration is one: a variable or a mixin argument is computed before `font` reads it, so `@f: 14px/1.5 Arial; font: @f` still divides. Write those as text, `@f: ~"14px/1.5" Arial`, or use `parens-division`.
- The `./` division operator is removed: `2px ./ 2` is a parse error. Write `(2px / 2)`.
- **Breaking change** under `math: 'parens'` (and `strict`): parentheses around a function call do not reach its arguments. `(foo(1 + 2))` stays `(foo(1 + 2))`, where Less 4.x computed it (`foo(3)`). Put the parentheses inside the call to compute the argument: `(foo((1 + 2)))` is `(foo(3))`. Under `parens-division` (the default) and `always`, nothing changes.
- **Breaking change:** a comparison always computes the math on both sides, in a guard and in `if()` alike, whatever the `math` option is. Nothing else can be meant there. `when (10px/2 = 5px)` now matches, and so does `when (1 + 2 = 3)` under `math: 'parens'`; Less 4.x compared the text and never matched, so **a guard that never matched before can start adding CSS**. Two slash values are still compared as written: with `@font: 12px/1.5`, `when (@font = 12px/1.5)` matches and `when (@font = 16px/2)` does not, and `2/4 = 1/2` is false. Put one side in parentheses to compare the results: `(2/4) = 1/2`.
- Under `parens-division` (the default), a `/` divides inside parentheses, and outside them a slash list stays as written (`font: 12px/1.5`, `grid-area: 1 / 2`, `@f: 12px/1.5; font: @f`). A slash list is converted to its quotient only where its use is unambiguous: as the whole argument of a function parameter that takes a number, written in place or stored (`percentage(16/17)` is `94.11764706%`, `unit(80/16, rem)` is `5rem`), and as one operand of math, which a variable always is (`@d: 10px/2; @d * 2` is `10px`; `@h: 1/2; percentage(@h + 1)` is `150%`). A function that takes a number computes all the math in its argument, in every math mode: `percentage(1/2 + 1)` is `150%`. Only the division waits for parentheses. The math on each side of the slash is calculated: `12px / 1 + 1` is `12px / 2`, and `font: @s*1.2/1.5 Arial` with `@s: 12px` is `font: 14.4px / 1.5 Arial`. A slash list is not converted by a function that accepts any value (`length(16/17)` is `2`), directly in a CSS function such as `calc()` or `clamp()`, or where it is written out as a value.

```less
@f: 12px/1.5;
@d: 10px/2;
@h: 1/2;
.a {
  font: @f;
  width: @d * 2;
  top: percentage(16/17);
  left: unit(80/16, rem);
  right: percentage(@d);
  bottom: percentage(@h + 1);
  z-index: length(16/17);
  height: calc(10px/2);
  font-size: 12px / 1 + 1;
  margin: percentage(1/2 + 1);
}
```

<!-- v5-example -->
```css
.a {
  font: 12px / 1.5;
  width: 10px;
  top: 94.11764706%;
  left: 5rem;
  right: 500%;
  bottom: 150%;
  z-index: 2;
  height: calc(10px / 2);
  font-size: 12px / 2;
  margin: 150%;
}
```

Example:

```bash
# old
lessc --math=always styles.less styles.css

# preferred
lessc --math=parens-division styles.less styles.css
```

### Legacy mixin call syntax

Both of these still compile as they did in Less 4.x, but are deprecated:

- Calling mixins without parentheses.
- Whitespace between a mixin name and call parentheses.

Example:

```less
// old
.rounded;
.rounded ();

// preferred
.rounded();
```

### Deprecated CLI/option paths

- `relativeUrls` is a deprecated spelling of `rewriteUrls`: `relativeUrls: true` means `rewriteUrls: 'all'` and logs a deprecation warning, and an explicit `rewriteUrls` wins. `lessc` no longer accepts `--relative-urls`; use `--rewrite-urls=all`.
- `ieCompat` is accepted and ignored, with a `deprecation/ie-compat-option` warning when it is `true`, and `lessc` no longer accepts `--ie-compat`. `data-uri()` always inlines the file.
- `dumpLineNumbers` / `--line-numbers` is deprecated and has no effect: no line-number comments or debug media queries are emitted, and setting it reports a `deprecation/dump-line-numbers-option` warning. Use source maps.
- `insecure` is ignored, and `lessc` no longer accepts `--insecure`: remote imports are https-only and always verify the certificate.
- `strictImports` / `--strict-imports` is removed: it is still accepted, has no effect, and reports a `deprecation/strict-imports-option` warning. Every `@import` is processed where it is written, including one inside a selector block, which Less 4 silently dropped under this option.
- Error and warning positions count lines from the file as you wrote it. Less 4.x counted the text that `banner` and `globalVars` add in front of it.
- Built-in `compress` is **not** deprecated in 5.x — use it instead of `less-plugin-clean-css`, which is no longer maintained (see [Compressed Output](../advanced/compressed-output)).

Example:

```bash
# Less 4.x; Less 5 does not accept --relative-urls
lessc --relative-urls --line-numbers=all src/styles.less dist/styles.css

# Less 5
lessc --rewrite-urls=all --source-map src/styles.less dist/styles.css
```

### Options for the page

`errorReporting`, `async`, `poll` and the other options that Less 4 read in the page work in
the [development build](./using-less-in-the-browser#development-build) only. A production page
has no compiler to set up.

## Migration checklist

1. Upgrade on a feature branch and run your full Less compile + snapshot diff suite.
2. Resolve parser/runtime deprecation warnings first, then look at every `eval/unexpressible-unit` warning: each marks math whose units don't work out.
3. Search custom properties (`--name: …`) and `style()` queries for a bare `@variable`: Less 5.x writes it as is (and warns in a custom property), so write `@{variable}` where you want its value.
4. Re-test nesting and `extend` output in selector-heavy code.
5. Verify plugin behavior, especially if JS execution was used previously.
6. Reconfirm source-map and minification outputs in CI.
7. Roll out gradually with a rollback-ready lockfile.

## Recommended follow-up docs

- [Browser Usage](./using-less-in-the-browser)
- [Less.js Options](./less-options)
- [Advanced Reference](./advanced-reference)
- [Tooling](./tooling)
