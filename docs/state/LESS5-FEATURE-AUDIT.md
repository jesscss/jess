# Less 5 feature audit

What `.less` is meant to do in 5.0, and whether it does. The bar is in
[`AGENTS.md`](../../AGENTS.md): Less 5 is a beta when every intended feature
works, and a missing or partial one blocks it. This file is the list that bar is
read against.

**Measured 2026-12-24** on Jess 2.0.0-alpha.38 and the unreleased Less
5.0.0-beta.1, installed from packed packages. The rows behind this
page are in [`less5-feature-audit/`](less5-feature-audit/):

| Table | Covers |
|---|---|
| [`language.md`](less5-feature-audit/language.md) | the user docs, and every function in legacy files, modern files, with `var()` and with `@expose` |
| [`surface.md`](less5-feature-audit/surface.md) | options, `lessc`, the API, plugins, source maps, both browser builds |
| [`rulings.md`](less5-feature-audit/rulings.md) | the decisions ledger and the specs |
| [`known-gaps.md`](less5-feature-audit/known-gaps.md) | open issues, skipped tests, "not supported" errors, to-dos |

437 rows: 243 work, 27 are deliberate removals, 167 need a fix or an answer. The
tables overlap, so the work below is shorter than that. Each row gives its input;
a row that was not run says so. References such as `rig/…` name the test project
the rows ran in, which is not in the repository.

**Keeping it true:** a change that closes a row ticks it here, with its pull
request, in the same change. A row is ticked only when a test runs its input.
**R** marks a row the maintainers reproduced separately from the audit.

## Blocks the beta: ordinary Less

Wrong CSS with no error comes first.

### Values and functions

- [x] **R** Maths and functions inside `rgb()`, `rgba()`, `hsl()`, `hsla()`: `rgba(red(@c), green(@c), blue(@c), .5)`, `rgb((@r - 10), 0, 0)`
- [x] **R** Maths, functions and escapes in a `var()` fallback: `var(--x, fade(@c, 50%))`
- [x] **R** A name built in a value: `--@{p}-color` prints `-- ant-color`; `var(--@{p}-color)` is a parse error
- [x] **R** `-webkit-calc()` gets a second `calc()` inside it
- [x] **R** `isdefined(@map[nope])` is true
- [x] **R** `@less.hsl(120 50% 50%)` and other space-separated colours are an error
- [x] `@less.ceil(@a)` is an error when `@a` is a CSS maths call such as `min(1px, 2px)`
- [x] `100% - 10px` is right but warns "Unit has no CSS spelling", with a blank source line
- [x] A JavaScript function's result cannot build a name, a map key or an import path, or decide a block `@less.if()`; a list or map node a function returns cannot be read for a part. A returned array is a list; an object is a value when it is a node (owner 2026-12-25). Open and rare: an `async` function's result read for a part or in a name is an error
- [x] `@less.each(…)` with no `;` before a rule, over `#ns.m()`, and `@less.if((true), @l...)` are errors

### Mixins, scope and extend

- [x] **R** `.m() !important` misses declarations inside a nested `@media` or `@supports`
- [x] **R** `#ns.m()` cannot read a caller's variable in a legacy file; `.m()` can
- [x] **R** A mixin's variables reach the caller through one mixin but not through two
- [x] **R** Chained `:extend(… all)` loses a selector in nested output (Bootstrap 4 `.navbar`)
- [x] **R** `:extend(.btn-primary all)` misses `.btn-@{n}.active`
- [x] Flattened output loses an extender inside a mixin's `@media`; so does a `(reference)` import
- [x] **R** `@s: ~".a, .b"; @{s} { .c {} }` flattens to `.a, .b .c`: as ruled, escaped text is printed as written (ledger O8); `@s: selector(.a, .b)` is a selector list
- [x] **R** `@d()` with no `;` is written into the CSS
- [x] `&()`, `&('')` and `&(-1)` were documented and never worked: taken out of the docs (owner 2026-12-26, "yes take both out of Less")

### Modules and imports

- [x] **R** `@compose … with { @sizes: { … }; }`: a map drops the whole block silently (a variable that holds a map works)
- [x] **R** A plain class (`@t.btn()`) and `#ns` mixins through a named `@compose`
- [x] **R** `@t.lift() !important` through a named `@compose`
- [x] **R** `@compose … as *` where a mixin uses its own `@less.` functions
- [x] **R** `@import url(@u)` (jesscss/jess#755)
- [x] **R** `@import (inline, optional)` of a missing file
- [x] **R** `@compose "x.css"` in `less`, which has no CSS plugin: a file no plugin supports is read as Less (jesscss/jess#782)
- [x] **R** A CSS `@import` with no file extension that comes before a `.css` one is written after it; a `@layer` statement before an import is too
- [x] `@compose` takes the options and conditions of `@import` (owner 2026-12-27: "@compose is supposed to be a drop-in replacement")
- [x] `@t.mk()[@w]`, `@q: @t.mk(); @q();` and `@less.each(@t.mk(), …)`: a mixin's result through a named `@compose`
- [x] An `@{…}` in `:lang()`, `:nth-*()`, `:host()` or an unknown pseudo-class inside `:not()` and the like was an error, and in `:global(:is(…))` it was dropped
- [x] `@import` does not warn towards `@compose`: intended for Less 5 (owner 2026-12-27; ledger A2)
- [x] One file imported in one place and composed in another was an error if the `@import` came first (owner 2026-12-27; ledger J6)
- [x] A library that uses `@plugin` cannot import a file outside its folder, and the error says the file does not exist (the sandbox reads only its folders, as ruled; the error now names them)
- [x] **R** `"@{t.gap}"` in a string prints as written
- [x] A byte order mark in an imported file breaks its first selector (jesscss/jess#755)
- [x] Two composed files with the same derived name: the second won silently; it is an error that says to name one with `as`
- [x] `@t > .m();` was written into the CSS; it is an error that gives `@t.m()`

### `@expose`

- [x] **R** `if()` and `boolean()` on an exposed variable (jesscss/jess#756)
- [x] **R** Generated names clash between stylesheets (jesscss/jess#756)
- [x] **R** `--x: @{brand}`, `"text @{name}"`, `url("@{img}")`, `@{n}px`
- [x] **R** `(@gap + 1)` prints an invalid `calc()`; the same line gives `5px` when `@gap` is not exposed
- [x] **R** `@font-face` and `@property` print a `var()` that browsers ignore; they must be an error
- [x] **R** Functions over a list, and maths in the condition of an `if()`
- [x] **R** The author's own JavaScript functions: part of the page's script, run again by `set()`
- [x] **R** Maths on two exposed colours: the page computes it (ledger V39 still says an error)
- [x] `lightness(darken(@brand, 10%))` ships 416 KB of script (now 16 KB)

### Using it

- [ ] **R** `less.render` with a relative `filename` finds no imports
- [ ] **R** `result.imports` is undefined, which breaks `rollup-plugin-postcss` and `svelte-preprocess`
- [x] **R** Error messages do not name what is undefined
- [ ] **R** `strictMath` is ignored
- [ ] `relativeUrls`, `allowRemoteImports`, `functionMode` and invalid `math` values are ignored
- [x] A missing semicolon is reported at the start of the outermost rule (jesscss/jess#755)
- [ ] Documented `lessc` flags are rejected: `-m=`, `-rp=`, `-ru=`, `-sm=on`, `--strict-math`, `--line-numbers`, `--lint`, `--allow-remote-imports`, `--plugin`, `-M`
- [ ] Relative `--include-path` resolves from the source file, not the working directory
- [ ] Source maps written to another folder name the wrong source
- [x] A source outside the source map base folder, or a relative base path, leaks full paths
- [x] `urlArgs` on a quoted CSS `@import` (owner 2026-12-28, "yes do urlArgs on both"; ledger N8)
- [ ] The `@expose` setter script from `less.render`, asked for with an option (owner 2026-12-28)
- [x] `urlArgs` breaks `url(#id)`; a CDN `rootpath` loses its host on `../` (jesscss/jess#755)
- [ ] `styles.config` beats an explicit option; `compile.mathMode` and the URL settings are ignored
- [x] **R** `allowLeakyScope: false` does nothing
- [ ] No TypeScript types for `less`
- [x] No TypeScript types for `import { set } from './theme.less'` (jesscss/jess#758)
- [x] Vite and Rollup plugins: editing an imported file does nothing
- [x] Vite and Rollup plugins: editing the entry reloads the whole page; two sheets with one base name overwrite each other; source maps are not written, or name a file that does not exist (jesscss/jess#758)
- [ ] Plugins: neither `@plugin` nor `render({ plugins })` has the built-in functions in `functionRegistry.get` during `install()`, `tree.X.prototype.type` or `Color.toHSL`; a remote-import plugin in `plugins` is ignored
- [ ] `dumpLineNumbers`, `ieCompat`, `insecure` and `strictImports` are dropped with no warning
- [ ] `lessc`: an output file with another extension is ignored; no input exits 0; `NO_COLOR` is ignored
- [ ] Development browser build: `@use "#less"` fails, and so does an inline source map

### Silent results that need a message

- [ ] `@x * 2 / 3` prints `4px * 2 / 3`, as ruled, with nothing to say it is invalid CSS
- [ ] `@expose` or `@use` in a file turns off ambient functions, so `darken(@brand, 10%)` is written into the CSS and `when (lightness(@c) > 50%)` never matches

### Decided 2026-12-24

The owner approved these for the beta
([notes](../architecture/core/DESIGN-DECISIONS-NOTES.md#less-5-beta-scope-a10-a12-n13)).

- [x] **R** Vite's built-in Less support and webpack `less-loader`, through the part of `less.FileManager` they use
- [x] `@import "x.less" layer(x)` and `supports(…)`
- [x] **R** Colours and sizes from a JSON file work in functions and maths
- [x] Variables and mixins of `@import "lib" screen` are visible outside the media query
- [ ] `@import` inside a page's `<style>` in the development browser build
- [x] Vue `<style lang="less">` through the Vite plugin (jesscss/jess#758)
- [x] Vite aliases (`@/x.less`) and `~pkg/x.less` in `@import`, through the Vite plugin (jesscss/jess#788)

## Needs an owner decision

| Question | Proposed answer |
|---|---|
| A guard on a selector list: `.a, .b when (@m)` | Support it |
| `@use` of a CommonJS file that exports functions | Support it |
| The `@expose` setter script from `lessc` | After 5.0 |
| `less.parse`, unknown option names, `$brand.value`, one variable of two kinds | After 5.0 |

Answered since: `@l[-1]` is not added to Less (owner 2026-12-27, "in Less? no", "if we don't have it today"); reading a part of an exposed map is an error that says why;
`.scss` and `.jess` files are read as Less by the `less` package, which has no
plugin for them; `length(1px 2px, 3px 4px)` is 2; `default()` in a namespace's
guard is an error, and its example is out of the docs.

## Recorded, does not block

Rare or unlikely input, or an error whose wording could be better. Each has a row
in the tables.

- **Extend:** part of a selector held in one variable (`@s: ~".a .b"; @{s} {…}` by `:extend(.b all)`), attribute quotes and class order, one item of a written `:is()` list, a list held in a variable, selector weight in nested output, self-extends and circular chains.
- **Selectors and at-rules:** `@scope` in flattened output, a declaration after a nested `&` in a flattened `@media`, `.a:not(&)`, `@foo (@{x})`.
- **`$prop`:** nested and flattened output differ when a nested rule reads it before an `@import` in the same rule and the property is set again after that, and in an at-rule whose `if()` picks a ruleset that sets it.
- **Values:** a string with an escaped line break, two identical `content: "+"` declarations, division inside a guard comparison, `{…}` around a function argument, `fade(#333, ~"var(--a)")`, `@less.e("a: b")` as a statement, `@less.if()` with maths inside `and`, `d: a*`, and other declarations that are not CSS.
- **Mixins:** `.m(url(@{b}.png))[@r]`, an `if()` that picks a ruleset and is then read with `[c]`, a captured selector list passed through a variable, the message for `b: .m()`.
- **Vite plugin:** editing a file that a `@use`d JavaScript module itself imports needs a restart of the dev server, as its README says.
- **Other:** `@use "./x.js" with { … }` (the `with { … }` reads as an empty rule), comments in odd places, `image-width()` of a missing file, the message for a missing entry file, `lessc --ie-compat` and `--insecure`, npm 12 and the Deno install script (not run).

`alpha(opacity=50)` prints `alpha(false)` as ruled (ledger V11): Less reads it as any other call.

## Not covered

Angular, webpack beyond the loader failure, a real browser (jsdom only),
Windows, `less` with the published remote-import plugin, and the Deno sandbox's
limits.
