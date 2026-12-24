# Less 5 feature audit

What `.less` is meant to do in 5.0, and whether it does. The bar is in
[`AGENTS.md`](../../AGENTS.md): Less 5 is a beta when every intended feature
works, and a missing or partial one blocks it. This file is the list that bar is
read against.

**Measured 2026-12-24** on Jess 2.0.0-alpha.38 and the unreleased Less
5.0.0-beta.1, installed from packed packages. The rows and inputs behind this
page are in [`less5-feature-audit/`](less5-feature-audit/):

| Table | Covers |
|---|---|
| [`language.md`](less5-feature-audit/language.md) | the user docs, and every function in legacy files, modern files, with `var()` and with `@expose` |
| [`surface.md`](less5-feature-audit/surface.md) | options, `lessc`, the API, plugins, source maps, both browser builds |
| [`rulings.md`](less5-feature-audit/rulings.md) | the decisions ledger and the specs |
| [`known-gaps.md`](less5-feature-audit/known-gaps.md) | open issues, skipped tests, "not supported" errors, to-dos |

437 rows: 243 work, 27 are deliberate removals, 167 need a fix or an answer. The
tables overlap, so the work below is shorter than that.

**Keeping it true:** a change that closes a row ticks it here, with its pull
request, in the same change. A row is ticked only when a test runs its input.
**R** marks a row the maintainers reproduced separately from the audit.

## Blocks the beta: ordinary Less

Wrong CSS with no error comes first.

### Values and functions

- [ ] **R** Maths and functions inside `rgb()`, `rgba()`, `hsl()`, `hsla()`: `rgba(red(@c), green(@c), blue(@c), .5)`, `rgb((@r - 10), 0, 0)`
- [ ] **R** Maths, functions and escapes in a `var()` fallback: `var(--x, fade(@c, 50%))`
- [ ] **R** A name built in a value: `--@{p}-color` prints `-- ant-color`; `var(--@{p}-color)` is a parse error
- [ ] **R** `$prop` gives a different value in nested and flattened output
- [ ] **R** `-webkit-calc()` gets a second `calc()` inside it
- [ ] **R** `isdefined(@map[nope])` is true
- [ ] **R** `@less.hsl(120 50% 50%)` and other space-separated colours are an error
- [ ] `@less.ceil(@a)` is an error when `@a` is a CSS maths call such as `min(1px, 2px)`

### Mixins, scope and extend

- [ ] **R** `.m() !important` misses declarations inside a nested `@media` or `@supports`
- [ ] **R** `#ns.m()` cannot read a caller's variable in a legacy file; `.m()` can
- [ ] **R** A mixin's variables reach the caller through one mixin but not through two
- [ ] **R** Chained `:extend(… all)` loses a selector in nested output (Bootstrap 4 `.navbar`)
- [ ] **R** `:extend(.btn-primary all)` misses `.btn-@{n}.active`
- [ ] **R** `@s: ~".a, .b"; @{s} { .c {} }` flattens to `.a, .b .c`
- [ ] **R** `@d()` with no `;` is written into the CSS

### Modules and imports

- [ ] **R** `@compose … with { @sizes: { … }; }`: a map drops the whole block silently
- [ ] **R** A plain class (`@t.btn()`), `#ns` mixins, and `@t.lift() !important` through a named `@compose`
- [ ] **R** `@compose … as *` where a mixin uses its own `@less.` functions
- [ ] **R** `@import url(@u)`
- [ ] **R** `@import (inline, optional)` of a missing file; other extensions read as Less; `@compose "x.css"`
- [ ] **R** CSS `@import`s are written in reverse order
- [ ] **R** `"@{t.gap}"` in a string prints as written
- [ ] A byte order mark in an imported file breaks its first selector

### `@expose`

- [ ] **R** `if()` and `boolean()` on an exposed variable
- [ ] **R** Generated names clash between stylesheets
- [ ] **R** `--x: @{brand}`, `"text @{name}"`, `url("@{img}")`, `@{n}px`
- [ ] **R** `(@gap + 1)` prints an invalid `calc()`; the same line gives `5px` when `@gap` is not exposed
- [ ] **R** `@font-face` and `@property` print a `var()` that browsers ignore; they must be an error
- [ ] **R** The author's own JavaScript functions, functions over a list, maths on two exposed colours
- [ ] `lightness(darken(@brand, 10%))` ships 416 KB of script

### Using it

- [ ] **R** `less.render` with a relative `filename` finds no imports
- [ ] **R** `result.imports` is undefined, which breaks `rollup-plugin-postcss` and `svelte-preprocess`
- [ ] **R** Error messages do not name what is undefined
- [ ] **R** `strictMath` is ignored
- [ ] `relativeUrls`, `allowRemoteImports`, `functionMode` and invalid `math` values are ignored
- [ ] A missing semicolon is reported at the start of the outermost rule
- [ ] Documented `lessc` flags are rejected: `-m=`, `-rp=`, `-ru=`, `-sm=on`, `--strict-math`, `--line-numbers`, `--lint`, `--allow-remote-imports`, `--plugin`, `-M`
- [ ] Relative `--include-path` resolves from the source file, not the working directory
- [ ] Source maps written to another folder name the wrong source; a relative base path leaks full paths
- [ ] `urlArgs` breaks `url(#id)`; a CDN `rootpath` loses its host on `../`
- [ ] `styles.config` beats an explicit option; `compile.mathMode` and the URL settings are ignored
- [ ] **R** `allowLeakyScope: false` does nothing
- [ ] No TypeScript types for `less`, nor for `import { set } from './theme.less'`
- [ ] Vite and Rollup plugins: editing an imported file does nothing; two sheets with one base name overwrite each other; the CSS source map is named but not written
- [ ] Development browser build: `@use "#less"` fails

## Needs an owner decision

| Question | Proposed answer |
|---|---|
| **R** Vite's built-in Less support and webpack `less-loader` fail: both need `less.FileManager`, which the ledger (A12) made a non-goal | Bring back the part they use |
| `@import "x.less" layer(x)` / `supports(…)`: deferral accepted in September | Build it: it is documented CSS syntax on a feature people use |
| **R** Colours and sizes from a JSON file are text, so `darken(@tokens.brand, 10%)` is an error | Read them as the colour or size they spell |
| Variables and mixins of `@import "lib" screen` are not visible outside | Make them visible; only the rules are conditional |
| `@import` inside a page's `<style>` in the development browser build | Support it: it is a development tool |
| Vue `<style lang="less">` | Support it with the Vite plugin |
| **R** `alpha(opacity=50)` prints `alpha(false)`; two ledger rows disagree | Error, as the later row says |

## Recorded, does not block

Rare or unlikely input. Each has a row in the tables: `&()` and `&(<)`,
`:extend()` attribute quotes and class order, a string with an escaped line
break, `@scope` in flattened output, `(default())` on an id, two identical
`content: "+"` declarations, comments in odd places, division inside a guard
comparison, `{…}` around a function argument.

## Not covered

Angular, webpack beyond the loader failure, a real browser (jsdom only),
Windows, a real remote download, and the Deno sandbox's limits.
