---
title: "Less.js Options"
slug: "/usage/less-options"
audiences:
  - less
origin: less
---
## Cross-Platform Options

Less 5 also reads `styles.config.*` files: every one in the folder of the file it compiles and the folders above it, up to the package root (the first folder up with a `package.json`), merged, the nearest winning setting by setting. An option passed to `less.render()` or `lessc` is a Less option, so it sits in the config's `language.less` block: it wins over the same option there and over a `compile` mode (including the `strict` preset), and the config files apply to the options the call leaves unset.

The mode options (`math`, `unitMode`, `strictUnits`, …) are worked out for each file the compile reads, so an imported file compiles the same way whichever file imports it:

- Each file uses the `styles.config.*` files in its own folder and above it, merged; an imported file in another folder uses the ones above it, not the entry's. No config is loaded for a file in an installed package (under `node_modules`).
- The options passed to `less.render()` or `lessc` are merged over those configs, option by option.
- On the result, a file's settings are its language's defaults (or the options the Less plugin was built with), under the `compile` block, under the block for its language. So `language.less` applies only to `.less` files and wins over `compile`; an option passed to `less.render()` or `lessc` reaches `.less` files only, and an imported `.jess` or `.scss` file keeps its own settings. With nothing set, a `.less` file uses `unitMode: 'preserve'`, while a `.jess` file imported by it keeps `.jess`'s default, where `$(1px + 3em)` is an error.
- Math follows the file it is written in: a variable declared in a `.jess` file and read in a `.less` file, or a mixin and its guard defined in one folder and called from another, keep the settings of the file that declares them. A file also keeps its own language's built-in functions, so `percentage()` works in a `.less` file imported by a `.jess` file.
- A deprecated spelling (`strictUnits`, `math`, `strictMath`) counts where it is written: `strictUnits` in a `language.less` block wins over a `unitMode` in the same config's `compile` block. Each one warns, once, wherever it is set.

The mode options (`math`, `unitMode`, `moduleMode`) accept only the values listed for them. Any other value is an error, not a fallback to another mode.

Some defaults are not fixed values: they depend on what the file contains. Today these are [`moduleMode: 'auto'`](#module-mode) and an unset [`allowCallerScope`](#caller-scope), each decided per file by whether it uses `@use`, `@compose` or `@expose`.

### Include Paths

| | |
|---|---|
| `lessc --include-path=PATH1;PATH2` | `{ paths: ['PATH1', 'PATH2'] }` |

If the file in an `@import` rule does not exist at that exact location, Less will look for it at the location(s) passed to this option. You might use this for instance to specify a path to a library which you want to be referenced simply and relatively in the Less files.

### Rootpath

| | |
|---|---|
| `lessc -rp=resources/`<br>`lessc --rootpath=resources/` | `{ rootpath: 'resources/' }` |


Allows you to add a path to every generated import and url in your css. This does not affect Less import statements that are processed, just ones that are left in the output css.

For instance, if all the images the css use are in a folder called resources, you can use this option to add this on to the URL's and then have the name of that folder configurable.

An escaped string inside `url()` (`url(~"@{base}/x.png")`, or a variable holding one) is text you wrote verbatim, so `rootpath`, `rewriteUrls` and `urlArgs` all leave it as written. Less 4 rewrote it, which could write a broken URL: under `rootpath: 'r/'`, `url(~"'b.png'")` became `url(r/'b.png')`. Use a quoted string (`url("@{base}/x.png")`) when you want the options to apply. With `urlArgs` set, each escaped `url()` body that does not get the argument reports an `eval/url-option-skipped` warning naming the URL, since Less 4 added it there.

### Rewrite URLs

| | |
|---|---|
| `lessc -ru=off`<br>`lessc --rewrite-urls=off` | `{ rewriteUrls: 'off' }` |
| `lessc -ru=all`<br>`lessc --rewrite-urls=all` | `{ rewriteUrls: 'all' }` |
| `lessc -ru=local`<br>`lessc --rewrite-urls=local` | `{ rewriteUrls: 'local' }` |

By default URLs are kept as-is (`off`), so if you import a file in a sub-directory that references an image, exactly the same URL will be output in the css. This option allows you to rewrite URLs in imported files so that the URL is always relative to the base file that has been passed to Less. E.g.

```css
/* main.less */
@import "./global/fonts.less";
```

```css
/* global/fonts.less */
@font-face {
  font-family: 'MyFont';
  src: url('myfont/myfont.woff2') format('woff2');
}
```

With nothing set or with `rewriteUrls:  'off'`, compiling `main.less` will output:

```css
/* main.less */
/* global/fonts.less */
@font-face {
  font-family: 'MyFont';
  src: url('myfont/myfont.woff2') format('woff2');
}
```

With `rewriteUrls: 'all'`, it will output:

```css
/* main.less */
/* global/fonts.less */
@font-face {
  font-family: 'MyFont';
  src: url('./global/myfont/myfont.woff2') format('woff2');
}
```

With `rewriteUrls: 'local'`, it will only rewrite URLs that are explicitly relative (those starting with a `.`):

```css
url('./myfont/myfont.woff2') /* becomes */ url('./global/myfont/myfont.woff2')
url('myfont/myfont.woff2') /* stays */ url('myfont/myfont.woff2')
```

This can be useful in case you're combining Less with [CSS Modules](https://github.com/css-modules/css-modules) which use similar resolving semantics like Node.js.

You may also want to consider using the data-uri function instead of this option, which will embed images into the css.

### Math

_Released v3.7.0_

| | |
|---|---|
| `lessc -m=[option]`<br>`lessc --math=[option]` | `{ math: '[option]' }` |

Less has re-built math options to offer an in-between feature between the previous `strictMath` setting, which required parentheses all the time, and the default, which performed math in all situations.

In order to cause fewer conflicts with CSS, which now liberally uses the `/` symbol between values, there is now a math mode that _only_ requires parentheses for division. (This is now the default in Less 4.) "Strict math" has also been tweaked to operate more intuitively.

The four options available for `math` are:

- `always`  (3.x default) - Less does math eagerly
- `parens-division` **(4.0 default)** - No division is performed outside of parens using `/` operator. (Less 4 also let the `./` operator force a division outside parens; Less 5 removed it, and `2px ./ 2` is a parse error.)
- `parens` | `strict` - Parens required for all math expressions.
- `strict-legacy` (removed in 4.0) - Still accepted, and means `parens`, as in Less 4.

The option decides the places where CSS leaves it unclear whether you meant math, such as `font: 12px/1.5`. Where only math makes sense, Less computes it in every mode: on both sides of a comparison (`when (@i + 1 < 5)`, `if(1 + 2 = 3, a, b)`), and in an argument that takes a number (`percentage(16/9)`, `round(10px / 3)`).

**always**
Example:
```less
.math {
  a: 1 + 1;
  b: 2px / 2;
  c: (2px / 2);
}
```
Outputs:
<!-- v5-example {"math": "always"} -->
```css
.math {
  a: 2;
  b: 1px;
  c: 1px;
}
```

**parens-division**

Example:
```less
.math {
  a: 1 + 1;
  b: 2px / 2;
  c: (2px / 2);
}
```
Outputs:
```css
.math {
  a: 2;
  b: 2px / 2;
  c: 1px;
}
```

A `/` divides inside parentheses. Outside them, a slash list stays as written: `font: 12px/1.5` and `grid-area: 1 / 2` are left alone, and so is a stored slash written out, as in `@f: 12px/1.5; font: @f`.

A slash list is converted to its quotient only where its use is unambiguous:

- as the whole argument of a function parameter that takes a number, whether written in place or stored: `percentage(16/17)` gives `94.11764706%`, `unit(80/16, rem)` gives `5rem`, and with `@d: 10px/2`, `percentage(@d)` gives `500%`;
- as one side of a comparison with a number, or with `<` and `>`: `when (10px/2 = 5px)` matches;
- as one operand of math, which a variable always is: with `@d: 10px/2`, `width: @d * 2` gives `10px`, and with `@h: 1/2`, `percentage(@h + 1)` gives `150%`.

It is not converted:

- when it is compared with another slash list: `2/4 = 1/2` is false, and `12px/1.5 = 12px/1.5` is true;
- by a function that accepts any value: `length(16/17)` is `2`;
- as a direct argument to a CSS function such as `calc()` or `clamp()`: `calc(10px/2)` stays `calc(10px / 2)`;
- where it is written out as a value. Only the division waits for parentheses: the math on each side of the slash is calculated, so `12px / 1 + 1` gives `12px / 2`, and `font: @size * 1.2/1.5 Arial` with `@size: 12px` gives `font: 14.4px / 1.5 Arial`.

**strict**
```less
.math {
  a: 1 + 1;
  b: 2px / 2;
  c: (2px / 2) + (3px / 1);
}
```
Output:
<!-- v5-example {"math": "parens"} -->
```css
.math {
  a: 1 + 1;
  b: 2px / 2;
  c: 1px + 3px;
}
```

#### Strict Math (Deprecated)

| | |
|---|---|
| `lessc -sm=on`<br>`lessc --strict-math=on` | `{ strictMath: true }` |

_This has been replaced by the [`math`](#math) option._ Less 5 still accepts it as an alias: `on` / `true` is `math: 'parens'`, and `off` / `false` leaves the default (`parens-division`). As in Less 4.x, `lessc` also takes `t`, `y`, `yes`, `f`, `n` and `no`, in any case. An explicit `math` wins. When `strictMath` decides the math mode, that is, when no `math` is set, a deprecation warning names the mapping.



#### Relative URLs (deprecated)

| | |
|---|---|
| `lessc --rewrite-urls=all` | `{ relativeUrls: true }` |

_Has been replaced by `rewriteUrls: "all"`._ Less 5 accepts `relativeUrls` in options and in a `styles.config` as a deprecated spelling of `rewriteUrls`: `true` means `rewriteUrls: "all"`, `false` leaves the default, and an explicit `rewriteUrls` wins. Setting it logs a deprecation warning. `lessc` does not accept `--relative-urls`: use `--rewrite-urls=all`, or its short form `-ru=all`.


### Nested Output

| | |
|---|---|
| `lessc --collapse-nesting=MODE` | `{ collapseNesting: MODE }` |

How nested rules are written. Without this option (`false`), Less writes them nested, as CSS that browsers read themselves. A `MODE` writes them without nesting:

- `native` — for browsers without CSS nesting. The selectors match and weigh the same as the nested rules. `lessc --collapse-nesting` on its own means this mode.
- `compact` — as `native`, and groups more selectors in `:is()`. The output is smaller, and some selectors weigh more.
- `concat` — joins the selectors as text, as Less 4 did. Use it for a stylesheet that depends on the Less 4 selectors.

```less
.a, #b {
  .c { color: red; }
}
```

With `native`:

<!-- v5-example {"collapseNesting": "native"} -->
```css
:is(.a, #b) .c {
  color: red;
}
```

With `concat`:

<!-- v5-example {"collapseNesting": "concat"} -->
```css
.a .c,
#b .c {
  color: red;
}
```

See [CSS nesting support](./migrating-to-v5.md#css-nesting-support) for what each mode changes coming from Less 4, and [Selector Compaction](../advanced/selector-compaction.md) for every rule.

### Unit Mode

| | |
|---|---|
| `lessc --unit-mode=MODE` | `{ unitMode: MODE }` |

`MODE` is one of `preserve` (the default), `strict`, or `loose`, and controls how unit conversions are handled in math operations.

Without strict units, Less attempts to guess at the output unit when it does maths. For instance

```less
.class {
  property: 1px * 2px;
}
```

In this case, things are clearly not right - a length multiplied by a length gives an area, but css does not support specifying areas. So we assume that the user meant for one of the values to be a value, not a unit of length and we output `2px`.

- `loose` — this guessing behavior (the Less 1.x–4.x default). Dividing a unit by itself keeps it: `(1em / 2em)` is `0.5em`, where the other modes give `0.5`. Semantic UI needs this for its dropdown arrows.
- `strict` — assume this is a bug in the calculation and throw an error.
- `preserve` (the default) — `strict` without the error: where `strict` would stop, it writes output and gives an `eval/unexpressible-unit` warning. Adding or subtracting units that don't convert is left to the browser (`1px + 3em` → `calc(1px + 3em)`). Multiplying or dividing into a unit CSS doesn't have is written as the number, as in the example above, because a browser drops `calc(1px * 2px)`; anything `strict` computes, `preserve` computes identically.

A unitless number added to or subtracted from a dimension takes the dimension's unit in every mode, as in Less 4 and Sass: `4 + 3px` is `7px` and `1.5 - 1rem` is `0.5rem`, under `strict` too. `strict` keeps its Less 4 meaning — an error only where two different real units meet (`1px + 1em`).

Math `preserve` keeps stays one `calc()`. The parts of the expression that do compute are computed, and the kept expression keeps its grouping, whether you wrote the parentheses or it reached an operator through a variable or a mixin argument (`@x * 2` with `@x: 1px + 1em` is `calc((1px + 1em) * 2)`); an outer pair of parentheses you wrote becomes the `calc()`'s own. Inside a math function the kept math is its arithmetic, never a nested `calc()`, however it gets there — a variable, a group around it, a mixin argument (`calc(@x * 2)` and `calc((@x) * 2)` are `calc((1px + 1em) * 2)`, `max(@x, 1px)` is `max(1px + 1em, 1px)`) — and it warns there too; math you write inside the `calc()` is yours and stays silent. A guard, an `if()` or a function that reads kept math gets no number from it: the comparison is not true and the call is written out as-is, each with the warning. A unitless `min()`/`max()` argument compares as carrying the other arguments' unit, and takes that unit when it wins (`max(4, 3px)` is `4px`, as `4 + 3px` is `7px`); only two different real units are not comparable.

#### Strict Units (deprecated)

| | |
|---|---|
| `lessc -su=on`<br>`lessc --strict-units=on` | `{ strictUnits: true }` |

_Deprecated alias for `unitMode`: `on` / `true` sets `unitMode: 'strict'`; `off` / `false` means "not strict", i.e. the default `preserve` (the Less 4.x fold is only selected by an explicit `unitMode: 'loose'`). `lessc` takes the same on/off spellings as `--strict-math`. When `strictUnits` decides the unit mode, that is, when no `unitMode` is set, a deprecation warning names the mapping during compile._

### Module Mode

| | |
|---|---|
| `lessc --module-mode=MODE` | `{ moduleMode: MODE }` |

`MODE` is `auto` (the default) or `modern`, and decides whether the Less built-in functions are available in a `.less` file without importing them.

- `auto` — decided per file. A file that uses `@use`, `@compose` or `@expose` is in modern mode. Any other file is in legacy mode, and a call to a Less built-in such as `min()` or `darken()` computes as it did in Less 4.
- `modern` — every `.less` file is in modern mode.

In modern mode a Less built-in must be imported, for example `@use "#less";` and then `@less.darken(red, 10%)`. A call that is not imported is treated like an unknown CSS function: it keeps its name and call shape, and its arguments are evaluated like any other value, so `padding: min(-5px, 1px)` stays `min(-5px, 1px)`. See [Legacy and Modern Mode](../features/modern-mode).

### Caller Scope

| | |
|---|---|
| `styles.config` (`compile` or `language.less`), Jess compile options, Less plugin options | `{ allowCallerScope: true }` |

There is no `lessc` flag for it, and `less.render()` does not pass it on.

Whether a mixin, detached ruleset or variable call can read a variable, or call a mixin, from the place it is called. It looks in its own definition first, and only reaches the caller when that cannot answer: for a variable, when the definition has no binding of that name; for a mixin call, when no mixin there can be called with those arguments:

```less
.m() { v: @x; }
.y { @x: 1; .m(); }   // v: 1 when allowCallerScope is on
```

The default is `undefined`, not `true` or `false`. Left unset, it is decided per file, by the file that defines the mixin, the same way as [Module Mode](#module-mode):

- a file without `@use`, `@compose` or `@expose` (legacy mode) reads from the caller;
- a file with any of them, or any file under `moduleMode: 'modern'`, does not, and `@x` above is an error.

Setting it to `true` or `false` replaces that choice for every file the setting reaches: a `compile` setting reaches files of every language, `language.less` reaches `.less` files only, and a `styles.config` reaches only the files in its folder and below. The `strict` preset sets it to `false`. Left unset, `.scss` and `.jess` files never read from the caller.

### Leaky Scope

| | |
|---|---|
| `styles.config` (`compile` or `language.less`), Jess compile options, Less plugin options | `{ allowLeakyScope: false }` |

There is no `lessc` flag for it.

Whether a mixin call gives the place it is called from the variables and mixins the mixin declares, and a detached ruleset call the mixins it declares:

```less
.m() { @z: 1; }
.y { .m(); v: @z; }   // v: 1 by default; an error when allowLeakyScope is false
```

The default in `.less` files is `true`, and the `strict` preset sets it to `false`. In `.scss` and `.jess` files it is off unless set to `true`. The file that defines the mixin or detached ruleset decides, and a setting reaches files as [Caller Scope](#caller-scope) does. To read one value from a mixin, use a [property / variable accessor](../features/detached-rulesets.md#property--variable-accessors), such as `.m()[@z]`, which works either way.

`leakyScope` is a deprecated spelling of the same option.

#### IE8 Compatibility (Deprecated)

| | |
|---|---|
| `lessc --ie-compat` | `{ ieCompat: true }` |

Less 5 accepts `ieCompat` and ignores it, reporting a `deprecation/ie-compat-option` warning when it is set to `true`; `lessc` no longer accepts `--ie-compat`. In Less 4 it was false by default and only made `data-uri()` fall back to `url()` for a file too large for IE8; `data-uri()` now always inlines the file.

#### Enable Inline JavaScript (Deprecated)

| | |
|---|---|
| `lessc --js` | `{ javascriptEnabled: true }` |

False by default. Runs [inline JavaScript](../advanced/inline-javascript.md) in `.less` files, with no access to files, environment variables or the network. It needs the `@jesscss/plugin-js` package. Inline JavaScript is deprecated and will be removed in a future version; write a function in a JavaScript file and load it with `@use`.

#### Turn Off Scripts

| | |
|---|---|
| `lessc --disable-script-modules` | `{ disableScriptModules: true }` |

Less never runs a script: [`@plugin`](../features/plugins), a JavaScript file in [`@use`](../features/use#javascript-modules) and inline JavaScript are errors. Your own setup still runs: plugins you pass in the `plugins` option, and `styles.config` files, including one beside a stylesheet you import. A config inside an installed package never runs. Less 4's `--disable-plugin-rule` and `disablePluginRule` do the same, and are deprecated.

#### Global Variables

| | |
|---|---|
| `lessc --global-var="color1=red"` | `{ globalVars: { color1: 'red' } }` |

This option defines a variable that can be referenced by the file. Effectively the declaration is put at the top of your base Less file, meaning it can be used but it also can be overridden if this variable is defined in the file.

#### Modify Variables

| | |
|---|---|
| `lessc --modify-var="color1=red"` | `{ modifyVars: { color1: 'red' } }` |

As opposed to the global variable option, this puts the declaration at the end of your base file, meaning it will override anything defined in your Less file.

#### URL Arguments

| | |
|---|---|
| `lessc --url-args="cache726357"` | `{ urlArgs: 'cache726357' }` |

This option allows you to specify an argument to go on to every URL, including a CSS `@import`, however it is written: `@import "a.css"` and `@import url(a.css)` both get it (Less 4 left out the first). This may be used for cache-busting, for instance. An escaped `url(~"…")` body is left as written, so it gets no argument (Less 4 appended one): in `url(~"'e.png'")` it would land after the closing quote, `url('e.png'?v=1)`, which is not a valid URL.

#### Line Numbers (Deprecated)

| | |
|---|---|
| `lessc --line-numbers=comments`<br>`lessc --line-numbers=mediaquery`<br>`lessc --line-numbers=all` | `{ dumpLineNumbers: 'comments' }` |

In Less 4.x this generated inline source-mapping, the only option before browsers supported source maps. Less 5 accepts the option but ignores it: no line-number comments or debug media queries are emitted, and setting it reports a `deprecation/dump-line-numbers-option` warning. Use [source maps](#source-map-options) instead.

#### Pre-Loaded Plugin

See: [Pre-Loaded Plugins](./plugins)


#### Lint

| | |
|---|---|
| `lessc --lint -l` | `{ lint: true }` |

Compiles the files named and checks them for mistakes, without writing any CSS. See [Linting](./linting).


#### Compress

| | |
|---|---|
| `lessc --compress -x` | `{ compress: true }` |

Emits minified CSS. In 5.x, compressed output is a supported feature rather than a deprecated one: it applies every safe fold that Less 4.x `compress` and dart-sass `compressed` apply, and never a transform that could change what the CSS means. You don't need a minifying plugin. See [Compressed Output](../advanced/compressed-output) for exactly what it changes.


#### Remote Imports

| | |
|---|---|
| `lessc --allow-remote-imports=cdn.example.com` | `{ allowRemoteImports: ['cdn.example.com'] }` |
| | `styles.config.*`: `compile: { plugins: [remoteImportPlugin({ allow: ['cdn.example.com'] })] }` |

Less 4.x downloaded every `@import` of an `http(s)://` URL. Less 5 downloads nothing by default: a URL import is left in the output as a plain CSS `@import`. A URL import that can never be plain CSS — `(reference)`, `(less)`, `(inline)`, `@compose` — is a compile error instead. To import Less from hosts you trust, install `@jesscss/plugin-remote-import` and add it to `compile.plugins` in a `styles.config.*` file beside (or above) your entry file. That config file is read by every Less 5 entry point that compiles a file: `lessc`, `less.render()` with a `filename`, and the `jess` CLI. `lessc` and the `jess` CLI also take the hosts directly: `--allow-remote-imports cdn.example.com,fonts.example.com` (comma-separated, and the flag may repeat), as does `less.render()` with `allowRemoteImports`; the flag and the option need the plugin installed next to `less` or `jess`.

```js
// styles.config.mjs
import { remoteImportPlugin } from '@jesscss/plugin-remote-import';

export default {
  compile: {
    plugins: [
      remoteImportPlugin({
        allow: ['cdn.example.com'], // required: exact host names
        maxBytes: 512 * 1024,       // optional: the default, in bytes
        timeout: 5000               // optional: the default, in milliseconds
      })
    ]
  }
};
```

With the plugin configured:

- Only `https://` URLs on an `allow` host are downloaded. Hosts are matched exactly by name — no wildcards, no ports, and no IP addresses. A host that resolves to a private, loopback or link-local address is refused.
- A URL Less treats as CSS — one written with a `.css` file name, such as `@import "@{cdn}/theme.css"`, or one marked `(css)` — is never downloaded, on an allowed host or not. A URL spelled entirely by a variable (`@import "@{url}"`) is judged by how it is written, not its value, so it follows the rules below.
- A URL on an allowed host is downloaded exactly as written, with or without a file extension. One without an extension is parsed in the language of the file that imports it.
- A URL without a file extension that isn't downloaded — on another host, an IP address, or plain `http://` — stays in the output as a plain CSS `@import`, so a Google Fonts stylesheet such as `@import url("https://fonts.googleapis.com/css?family=Open+Sans");` keeps working.
- Any other URL import that isn't downloaded — one with a file extension, such as `.less`, or an `(inline)`, `(reference)` or `(less)` import, which can never stay CSS — is a compile error. `(optional)` does not hide that error.
- An import that stays CSS keeps its media query: `@import url("https://fonts.googleapis.com/css?family=Open+Sans") screen;` comes out as written. An import that is downloaded is wrapped in `@media screen { … }`, as a local one is.
- `(optional)` skips a URL the server answers with 404 or 410, as it skips a missing local file.
- `@import (inline)` of an allowed URL downloads it and inlines it like a local file.
- Every path inside a downloaded file — in `@import`, `@import (inline)`, `data-uri()`, `@use` or `@plugin` — is resolved against the file's URL, so `@import "vars.less"` in `https://cdn.example.com/theme/main.less` loads `https://cdn.example.com/theme/vars.less`. A downloaded file can't read a file from your disk.
- `rewriteUrls` and `rootpath` work inside a downloaded file as they do inside a local import. When `rewriteUrls` rewrites a relative `url()`, it points it at the downloaded file's location: `url(img/a.png)` in `https://cdn.example.com/theme/main.less` becomes `url(https://cdn.example.com/theme/img/a.png)`.
- `data-uri()` and `image-size()` never download: a URL in `data-uri()` keeps its `url()` fallback. `@use` and `@plugin` load from local files only, so a URL there is an error, with or without the plugin.
- Redirects are followed only within the same origin, at most five times.
- A response larger than `maxBytes`, or an import that takes longer than `timeout` (redirects and body included), is an error.
- Downloads are not pinned to a lockfile or an integrity hash: a host that changes a file changes your build.

Under [Deno](https://deno.com/), also run with `--allow-net` set to the same hosts (for example `deno run --allow-net=cdn.example.com …`). Deno then refuses a connection to any other host even if the plugin's own check were wrong. The plugin refuses to start under Deno with unrestricted network access (`--allow-net` with no host list, or `-A`), because then nothing at runtime backs the allow list. Node has no per-host network permission, so on Node the plugin's check is the only one.

#### Allow Imports from Insecure HTTPS Hosts

| | |
|---|---|
| `lessc --insecure` | `{ insecure: true }` |

Less 5 ignores `insecure`, and `lessc` no longer accepts `--insecure`. [Remote imports](#remote-imports) are https-only and always verify the server's certificate.


## Source Map Options

Most of these options are not applicable to using Less.js in the browser, as you should generate a source map with your pre-compiled Less files.

#### Generate a Source Map

| | |
|---|---|
| `lessc --source-map` | `{ sourceMap: {} }` |

Tells less to generate a sourcemap.

The CSS ends with a `/*# sourceMappingURL=… */` annotation. Without a [Source Map URL](#source-map-url), the URL is the map's file name: `sourceMapFilename`, else `sourceMapOutputFilename` with `.map` appended, else the input file's name with `.css.map` (`main.less` → `main.css.map`). With none of those known, as for `less.render()` without a `filename`, no annotation is written. Empty output gets neither a map nor an annotation.

#### Source Map Output Filename

| | |
|---|---|
| `lessc --source-map=file.map` | `{ sourceMap: { sourceMapFilename: 'file.map' } }` |

#### Source Map Rootpath

| | |
|---|---|
| `lessc --source-map-rootpath=dev-files/` | `{ sourceMap: { sourceMapRootpath: 'dev-files/' } }` |

Specifies a rootpath that should be prepended to each of the less file paths inside the sourcemap and also to the path to the map file specified in your output css.

Because the basepath defaults to the directory of the input less file, the rootpath defaults to the path from the sourcemap output file to the base directory of the input less file.

Use this option if for instance you have a css file generated in the root on your web server but have your source less/css/map files in a different folder. So for the option above you might have

```bash
output.css
dev-files/output.map
dev-files/main.less
```

#### Source Map Basepath

| | |
|---|---|
| `lessc --source-map-basepath=less-files/` | `{ sourceMap: { sourceMapBasepath: 'less-files/' } }` |

This is the opposite of the rootpath option, it specifies a path which should be removed from the output paths. For instance if you are compiling a file in the less-files directory but the source files will be available on your web server in the root or current directory, you can specify this to remove the additional `less-files` part of the path.

It defaults to the path to the input less file, and a relative path is read from the working directory. A source outside that folder is written as a relative path from it (`../shared/colors.less`). The base path is also removed from the front of the `sourceMappingURL` written into the CSS, so a map URL under the basepath becomes relative to it.

#### Include Less Source in the Source Map

| | |
|---|---|
| `lessc --source-map-include-source` | `{ sourceMap: { outputSourceFiles: true } }` |

This option specifies that we should include all of the Less files in to the sourcemap. This means that you only need your map file to get to your original source.

This can be used in conjunction with the map inline option so that you do not need to have any additional external files at all.

#### Source Map Map Inline

| | |
|---|---|
| `lessc --source-map-inline` | `{ sourceMap: { sourceMapFileInline: true } }` |

This option specifies that the map file should be inline in the output CSS. This is not recommended for production, but for development it allows the compiler to produce a single output file which in browsers that support it, use the compiled css but show you the non-compiled less source.

#### Source Map URL

| | |
|---|---|
| `lessc --source-map-url=../my-map.json` | `{ sourceMap: { sourceMapURL: '../my-map.json' } }` |

Allows you to override the URL in the css that points at the map file. This is for cases when the rootpath and basepath options are not producing exactly what you need.
