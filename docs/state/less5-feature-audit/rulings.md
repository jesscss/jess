# `.less` audit: owner rulings and specs

Built packages: Jess 2.0.0-alpha.38, Less 5.0.0-beta.1. Ledger = `docs/architecture/core/DESIGN-DECISIONS.md`. Specs are under `docs/architecture/core/`, user docs under `packages/docs/`. Inputs and scripts: `rig/rulings/`.

| Feature | Where the intent is recorded | What I ran | Status | Notes |
|---|---|---|---|---|
| **R6: modules, configuration, scripts, plugins** | | | | |
| `@compose` namespace from file name; `@t.name`, `@t[@name]` | A8 (`DESIGN-DECISIONS.md:446`); `spec/R6 (`DESIGN-DECISIONS.md:278`)-plugins-compat-modules.md` Part D; `docs-content/docs/less/features/compose.md` | `@compose "./theme"; .a{color:@theme[@primary];b:@theme.primary}` | WORKS |  |
| `@compose … as name`, `as *` | A8 (`DESIGN-DECISIONS.md:446`); `features/compose.md` | both forms, quoted with and without extension | WORKS |  |
| Mixin call `@t.lift(3px);`, named args, `;` args, ruleset arg | A8 (`DESIGN-DECISIONS.md:446`) "one recursive lookup/call chain" | `@theme.elevate(); @t.lift(@y: 9px); @t.m({x:1})` | WORKS |  |
| Plain class rule used as a mixin through `@compose` | `features/compose.md`: "gives you its variables and mixins"; A8 (`DESIGN-DECISIONS.md:446`) | `t.less: .btn{a:1}`, main: `@compose "./t"; .a{@t.btn();}`; also `as *` with `.btn();` | PARTIAL | Error `resolve/name-not-found` ("btn" is undefined in "@t"). Works with `@import (reference)`. Only `.btn()` with parentheses is a member. No ruling narrows it. |
| `!important` on a namespaced mixin call | A8 (`DESIGN-DECISIONS.md:446`); M6 (`DESIGN-DECISIONS.md:133`) | `.a{ @t.lift() !important; }` | PARTIAL | Parse error; `.lift() !important` without a namespace works. |
| Namespaced mixins inside a module (`#ns.m()`) | A8 (`DESIGN-DECISIONS.md:446`) "any lookup/call chain" | `@n.#ns.m();` error, `@n#ns.m();` and `@n[#ns].m();` written into the CSS as `@n #ns.m();` | PARTIAL | Only reachable with `as *`. Two spellings produce invalid CSS with no message. |
| Using a module mixin as a function: `@t.mk()[@w]`, `@r: @t.mk()` | A8 (`DESIGN-DECISIONS.md:446`): "no member functions in Less `@compose`" | `@compose "./n"; .a{w:@n.mk()[@w]}` | QUESTION | Errors as the ruling says, but without a namespace `.mk()[@w]` works, so a mixin loses its lookup use when composed. Did the ruling mean that? |
| `@theme > .elevate();` | `spec/R6 (`DESIGN-DECISIONS.md:278`)-plugins-compat-modules.md` :598 area; "not built" | `@t > .elevate();` in a rule | QUESTION | Written out as `@t > .elevate();` (invalid CSS, no message). Is this a Less spelling, or should it be an error? |
| Members in strings, `url()`, selectors: `@{t[@gap]}` | P56 (`DESIGN-DECISIONS.md:423`) "yes, A is fine" | `"x @{t[@gap]}"` | WORKS | `@{t[gap]}` without `@` is an error for a variable, as ruled. |
| Dot member in interpolation: `"@{t.gap}"`, `url("@{t.gap}.png")` | P56 (`DESIGN-DECISIONS.md:423`); A8 (`DESIGN-DECISIONS.md:446`) (`@t.gap` is the documented read) | `.a{w:"x @{t.gap}";u:url("@{t.gap}.png")}` and `@media (min-width:@{t.gap})` | WRONG | Printed as the literal text `@{t.gap}` with no message. In a selector it is a parse error. `@{t[@gap]}` works. |
| Member in maths, functions, guards, `@media` value | A8 (`DESIGN-DECISIONS.md:446`) | `@t.gap * 2`, `@less.darken(@t.primary,10%)`, `when (@t.gap = 4px)`, `(min-width:@t.gap)` | WORKS |  |
| Map and nested-map members | `features/compose.md` | `@t.map[a]`, `@t.map[@b]`, `@t[@map][a]` | WORKS |  |
| Isolation both ways, not transitive | A2 (`DESIGN-DECISIONS.md:440`); `spec/R6 (`DESIGN-DECISIONS.md:278`)-plugins-compat-modules.md` Part D | composer variable read in module; `@mid` module reading `@theme` | WORKS |  |
| `with { @x: v }` for one import edge | A14 (`DESIGN-DECISIONS.md:452`); `spec/R6 (`DESIGN-DECISIONS.md:278`)-plugins-compat-modules.md` E.2 | single and several values, expressions, `selector()`, other edge unaffected | WORKS |  |
| `with` / `set` holding a map or detached ruleset | A14 (`DESIGN-DECISIONS.md:452`) "a configured value overwrites the module's outer-scope binding"; `spec/R6 (`DESIGN-DECISIONS.md:278`)-plugins-compat-modules.md` E.5 "sets the outer-scope binding for any configured name" | `@compose "./t" with { @gap: 9px; @sizes: { s: 7px; }; };` | WRONG | The whole block is dropped silently: `@gap` too keeps its default. `@sizes: @s` (a variable holding a map) breaks the member instead. The `@import` override of a map works. |
| `set`: persists; late or conflicting `set` rejected | A14 (`DESIGN-DECISIONS.md:452`); `spec/R6 (`DESIGN-DECISIONS.md:278`)-plugins-compat-modules.md` E-d | three files | WORKS |  |
| Unknown name in `with` ignored; no `!default` | `spec/R6 (`DESIGN-DECISIONS.md:278`)-plugins-compat-modules.md` E-c "RULED: NO" | `with { @nope: blue; }` | WORKS |  |
| Two composed files with the same derived name | `features/compose.md` | `@compose "./a/theme"; @compose "./b/theme"; .a{c:@theme.x}` | QUESTION | The second silently wins. Error, warning or last-wins? Not in the record. |
| `@compose` only at top level; import + compose of one file | J6 (`DESIGN-DECISIONS.md:82`); A15 (`DESIGN-DECISIONS.md:453`) | nested in a rule and `@media`; `@import` then `@compose` | WORKS |  |
| `@compose` and extend; diamond | J5 (`DESIGN-DECISIONS.md:81`); X14 (`DESIGN-DECISIONS.md:164`) | composer extends module; module never extends composer; diamond writes once | WORKS |  |
| `(reference)` on `@compose` | A2 (`DESIGN-DECISIONS.md:440`) calls `@compose` the replacement for `@import` | `@compose (reference) "./theme" as t;` | QUESTION | Parse error. There is no way to load a library for its variables without printing its CSS. |
| Same feature: a `.css` file through `@compose` | A21 (`DESIGN-DECISIONS.md:459`): "`@compose "x.css"` … read it as CSS" | `@compose "./x.css";` with `less` | MISSING | "No plugin found for extension .css". The `jess` package does it; the `less` package does not include the CSS plugin. |
| Load `.scss` / `.jess` from `.less` | A21 (`DESIGN-DECISIONS.md:459`) "from any importer" | `@import "d.scss"`, `@import "d.jess"` with `less` | QUESTION | Same missing-plugin error; works with `jess`. Should `less` ship them, or say to install them? |
| `@use "#less"`, `@-use`, position-independent, long package name | A1 (`DESIGN-DECISIONS.md:439`); `features/use.md` | `@less.percentage(.5)` before and after the `@use` | WORKS |  |
| `@use … as`, named imports, a list | `spec/R6 (`DESIGN-DECISIONS.md:278`)-plugins-compat-modules.md` D.5 "Less — no `as` at all"; `V5 (`DESIGN-DECISIONS.md:184`)-STATUS.md` | `@use "#less" as l;` | REMOVED | Not in Less by design. Parse error; the message does not say so. |
| `@use "./tokens.json"` as a map | `features/use.md`; `spec/R6 (`DESIGN-DECISIONS.md:278`)-plugins-compat-modules.md` | `@tokens.brand`, nested, list index, `each()`, numbers in maths | WORKS |  |
| JSON colours and lengths in functions and maths | V3 (`DESIGN-DECISIONS.md:182`) and V22 (`DESIGN-DECISIONS.md:201`) cover escaped strings only; `features/use.md` states a limit | `@less.darken(@tokens.brand,10%)`, `(@tokens.size.sm * 2)`, `@less.color(@tokens.brand)` | QUESTION | All errors. Only `@less.color("@{tokens[brand]}")` works. The usual reason to load a tokens file. The limit has no owner quote. |
| `@use "./x.js"` (values, functions, objects) | A19 (`DESIGN-DECISIONS.md:457`); `features/use.md` | `@x.gap`, `@x.dbl(10px)`, `(@x.num * 2)`, `@x.obj[a]` | WORKS | Needs `@jesscss/plugin-js` and Deno, both present. |
| Configuring a script module: `@use "./x.js" with { … }` | `spec/R6 (`DESIGN-DECISIONS.md:278`)-plugins-compat-modules.md` E.5 table, JS loader row: "provider-defined" | `@use "./x.js" with { @a: 1 };` | QUESTION | Accepted and ignored with no message. Not decided what it does. |
| npm package imports | A12 (`DESIGN-DECISIONS.md:449`); `V5 (`DESIGN-DECISIONS.md:184`)-STATUS.md` | `@import "pk/t.less"`, `"pk/t"`, `"@s/q/x"`, `@compose "pk/t.less"` | WORKS | A bare package name (`"pk"`) and `~pk/…` are not found. |
| `@plugin` function plugins, options, `@-plugin` | A9 (`DESIGN-DECISIONS.md:447`); A12 (`DESIGN-DECISIONS.md:449`)(a) | `functions.add`, `install()`, `registerPlugin`, `@plugin (a=1)` | WORKS | One deprecation warning. |
| `plugins: [ … ]` with function plugins | A12 (`DESIGN-DECISIONS.md:449`) | `f.add(...)` | WORKS |  |
| Visitors, pre/post-processors, file managers | A12 (`DESIGN-DECISIONS.md:449`) "Visitors: never" and "DELIBERATE NON-GOAL" | each hook through `plugins` and `@plugin` | REMOVED | Each gives a diagnostic naming the replacement. |
| Less in Vite without a Jess plugin (`import "./a.less"`) | `docs-content/docs/less/tools/frameworks-using-less.md:22` and `tools/third-party-compilers.md:20` list Vite's own Less options; A12 (`DESIGN-DECISIONS.md:449`) removed `less.FileManager` without considering bundlers | Vite 6.4.6 with `less` 5, no plugin, plain `.a{}` | MISSING | Every `.less` file fails: "[less] Class extends value undefined is not a constructor or null". Vite's own Less support subclasses `less.FileManager`. The webpack `less-loader`, which the docs list, is not tested here. |
| Plugin returning a detached ruleset | J7 (`DESIGN-DECISIONS.md:83`) (orchestrator ruling under owner delegation, no owner quote) | `@r: dr(); @r();` | REMOVED | Error, as ruled. |
| Remote `@import`, off by default | A13 (`DESIGN-DECISIONS.md:451`) | CSS URL kept; `(less)`/`(reference)` URL error | WORKS |  |
| Remote `@import`, opt-in | A13 (`DESIGN-DECISIONS.md:451`); `REMOTE-IMPORTS-NETWORK-POLICY.md` §6; `docs-content/docs/less/usage/less-options.md:354` | `styles.config` with the plugin: works up to DNS. `less.render({plugins:[remote(...)]})`, `lessc --allow-remote-imports=…` | PARTIAL | Config file works. The plugin passed in `plugins` is ignored, and the error then says to install it. The documented flag and `allowRemoteImports` option do not exist in this build. |
| `@import` discouraged: warn and point to `@compose` | A2 (`DESIGN-DECISIONS.md:440`) "DISCOURAGED (warn → `@compose`)" | `@import "t";` | MISSING | No warning. A6 calls the emission "unstarted feature work". |
| **R8: browser runtime** | | | | |
| `@expose brand, gap;`, `@-expose`, before or after the declaration | A20 (`DESIGN-DECISIONS.md:458`), A4 (`DESIGN-DECISIONS.md:442`) "Every value that uses this variable or relies on it" | values, derived variables, detached rulesets, keyframes, merge, mixin arguments, map values, compress, collapse | WORKS |  |
| Unread exposed variable | A4 (`DESIGN-DECISIONS.md:442`) "Never used is a no-op" | `@expose brand;` unread | WORKS |  |
| Expose through `@import`, `@compose`, `with`; `(reference)` silent | A20 (`DESIGN-DECISIONS.md:458`) | five file setups | WORKS |  |
| Exposed maths with a unitless side: `(@gap + 1)` | A4 (`DESIGN-DECISIONS.md:442`) "Every value that uses this variable"; `features/expose.md:110` narrows it | `@gap:4px; @expose gap; .a{w:(@gap + 1)}` | WRONG | `calc(var(--gap, 4px) + 1)`, which browsers drop. The same line without `@expose` gives `5px`. No warning. |
| Expose with ambient functions: `darken(@brand,10%)` in the same file | P36 (`DESIGN-DECISIONS.md:403`) (functions are not ambient when a modern at-rule is present) | `@expose brand; .a{color:darken(@brand,10%)}` | QUESTION | As ruled, but `darken(var(--brand, #c00), 10%)` is invalid CSS and nothing warns. Adding `@expose` to a working file breaks its colours silently. Should it warn? |
| Expose a map | R8 (`DESIGN-DECISIONS.md:281`) "root-level VARIABLES"; A4 (`DESIGN-DECISIONS.md:442`) | `@m:{a:1px}; @expose m; .a{w:@m[a]}` | QUESTION | Fails with `"a" is undefined in "@m"`, which is untrue. Refuse at the `@expose`, or expose each entry? |
| Error diagnostics: undeclared, nested, name clash, two owners, `@expose @brand: red` | A20 (`DESIGN-DECISIONS.md:458`) | each | WORKS | `@expose @brand;` advises `@{brand}`; the fix is `brand`. |
| Selector, guard, `@media`, loop over an exposed variable | A4 (`DESIGN-DECISIONS.md:442`) "a read a `var()` cannot replace is an error" | each | WORKS | `eval/expose-not-a-value`. |
| Percentages held as a ratio | A4 (`DESIGN-DECISIONS.md:442`) "it can be represented by a float" | `@a:50%` | WORKS |  |
| Colour and number functions with a CSS form | A4 (`DESIGN-DECISIONS.md:442`) "Yes, absolutely, if we can express a calculation CSS-natively" | 18 functions | WORKS |  |
| Functions without a CSS form: generated property plus JS | A4 (`DESIGN-DECISIONS.md:442`); `spec/R8 (`DESIGN-DECISIONS.md:281`)-browser-runtime.md` slice 3 | `lightness`, `hue`, `luma`, `multiply`, `argb`; ran `set()` in jsdom | WORKS |  |
| Colour maths `@c + #111` | V39 (`DESIGN-DECISIONS.md:218`) "Write relative colour (Recommended)" | `(@c + #111)`, `(@c * 2)` | WORKS |  |
| `vars()`, `set(values, element)`, `?inline`, CSS asset, unit check, hex rule | `spec/R8 (`DESIGN-DECISIONS.md:281`)-browser-runtime.md` slices 3 and 4 | Vite 6.4 build run in jsdom; Rollup build | WORKS |  |
| `.module.less` class map and named exports | `spec/R8 (`DESIGN-DECISIONS.md:281`)-browser-runtime.md` slice 5 "like other ones do" | `card.module.less` in Vite | WORKS | Plain Rollup does not scope class names. |
| Editing an imported `.less` file in the Vite dev server | `spec/R8 (`DESIGN-DECISIONS.md:281`)-browser-runtime.md`:501 "ponytail: imports of a stylesheet are not watched (`loadedUrls` is empty)" | changed `_tokens.less` while `theme.less` imports it | MISSING | No update and the old CSS keeps being served until the importing file is edited. Rollup's watch list also has only the entry. |
| Size of the runtime | `spec/R8 (`DESIGN-DECISIONS.md:281`)-browser-runtime.md`:470-500 | minified Vite builds | PARTIAL | Value or form: 426 B. `lightness(@brand)`: 3.1 KB. `lightness(darken(@brand,10%))`: 416 KB. Recorded, no owner decision found. |
| `$brand.value` handle per variable | `spec/R8 (`DESIGN-DECISIONS.md:281`)-browser-runtime.md` :564 "proposal" | not run | QUESTION | Proposal only. |
| One variable of two kinds (`10%` then `5px`) | `spec/R8 (`DESIGN-DECISIONS.md:281`)-browser-runtime.md` :541 | not run through `set()` | QUESTION | Open in the spec. |
| Reassigned exposed variable | A22 (`DESIGN-DECISIONS.md:460`) | `@a:1px; … @a:2px;` | WORKS | Warns. |
| Dev-only browser build, `modifyVars`, warning | O24 (`DESIGN-DECISIONS.md:249`) | jsdom: `<style>`, `render`, `modifyVars`, `globalVars` | WORKS |  |
| `@use "#less"`, `@compose`, `@import` in the dev browser build | `V5 (`DESIGN-DECISIONS.md:184`)-STATUS.md` lists only `@import`; `usage/using-less-in-the-browser.md:43` | `<style type="text/less">@use "#less"; …` | PARTIAL | "module resolution is unsupported". `@expose` works there but its functions cannot be imported, so modern mode is unusable. |
| **API, options, configuration** | | | | |
| Relative `filename` with imports | `usage/programmatic-usage.md` (set `filename`) | `less.render('@import "_tokens";…',{filename:"src/a.less"})` | PARTIAL | Every import fails: "Could not resolve "_tokens" from "src"". Absolute `filename`, a bare file name, and `lessc` work. |
| `result.imports` | `usage/programmatic-usage.md:15` | `(await less.render(...)).imports` with an import | MISSING | Always `undefined`. Loaders and watchers use it to rebuild. |
| Deprecated options warn: `strictMath`, `relativeUrls`, `ieCompat`, `strictImports`, `dumpLineNumbers`, `insecure` | J8 (`DESIGN-DECISIONS.md:84`); J22 (`DESIGN-DECISIONS.md:118`); J23 (`DESIGN-DECISIONS.md:119`); A18 (`DESIGN-DECISIONS.md:456`); O11 (`DESIGN-DECISIONS.md:236`) | each through `less.render`, `lessc`, and `styles.config` | PARTIAL | `less.render` drops all of them with no warning; `strictMath: true` and `relativeUrls: true` have no effect. In a config, `strictMath` works, four warn, `relativeUrls` does nothing. `lessc` rejects `--strict-math`, `--line-numbers`. |
| `styles.config` URL options in `language.less` | C19 (`DESIGN-DECISIONS.md:485`); O13 (`DESIGN-DECISIONS.md:238`); O19 (`DESIGN-DECISIONS.md:244`) | `{language:{less:{rewriteUrls:"all",rootpath:"q/"}}}` | PARTIAL | Ignored by `less` and `lessc`; the `jess` command honours them. |
| `styles.config` `compile.mathMode` | C19 (`DESIGN-DECISIONS.md:485`) order `compile.*` < `language.L.*` | `{compile:{mathMode:"always"}}` | PARTIAL | Ignored: `less/lib/options.js` always sends its own default. `language.less.mathMode` and `compile.unitMode` work. |
| `styles.config` merge, nearest wins, imports use their own | O13 (`DESIGN-DECISIONS.md:238`); O19 (`DESIGN-DECISIONS.md:244`); O20 (`DESIGN-DECISIONS.md:245`) | config above a subfolder; option over config | WORKS |  |
| `allowCallerScope` | R16 (`DESIGN-DECISIONS.md:289`); R19 (`DESIGN-DECISIONS.md:292`) | legacy on, modern off, config on/off | WORKS | Not passed by `less.render`, as documented. |
| `allowLeakyScope: false` and `strict` | R16 (`DESIGN-DECISIONS.md:289`) "`strict` sets each to its strict value"; R9 (`DESIGN-DECISIONS.md:280`) | `.m(){@z:1} .y{.m();v:@z}` under both | PARTIAL | `strict` turns on strict units and hides caller variables, but `allowLeakyScope: false` changes nothing: no evaluation code reads it. |
| Invalid option values are errors | `usage/less-options.md:20` | `math: "foo"`, `rewriteUrls: "foo"` | PARTIAL | Accepted silently; `unitMode` and `moduleMode` do error. |
| Short flags `-m`, `-rp`, `-ru`, `-sm`; `--lint` | `usage/less-options.md` | each | PARTIAL | "unknown flags are not supported". Only `-su`, `-x`, `-I` exist. The docs table lists them. |
| `functionMode`, `unresolvedBuiltins` | V7 (`DESIGN-DECISIONS.md:186`); V38 (`DESIGN-DECISIONS.md:217`) | config: works. `less.render({functionMode:"error"})` | PARTIAL | Ignored by `less.render`, no flag. |
| `globalVars`, `modifyVars`, `banner`, error positions | O16 (`DESIGN-DECISIONS.md:241`); O24 (`DESIGN-DECISIONS.md:249`) | all three | WORKS |  |
| Source maps | O12 (`DESIGN-DECISIONS.md:237`); J9 (`DESIGN-DECISIONS.md:85`) | inline, file, sources, annotation | WORKS |  |
| `compress` | O3 (`DESIGN-DECISIONS.md:228`) | hex, spaces, comments, exposed values | WORKS |  |
| `processImports: false`, `paths` | A18 (`DESIGN-DECISIONS.md:456`) | run | WORKS | A string `paths` is not accepted. |
| `javascriptEnabled`, backticks | A3 (`DESIGN-DECISIONS.md:441`) | both | REMOVED | Removed; diagnostic points to `@use`. |
| **Functions as CSS** | | | | |
| Colour functions over `var()` | V38 (`DESIGN-DECISIONS.md:217`) "printed the CSS function as-is if it couldn't" | darken, fade, mix, tint, spin, greyscale, contrast, legacy and modern | WORKS |  |
| Maths over `var()` | V38 (`DESIGN-DECISIONS.md:217`) | `var(--a) * 2`, percentage, round, ceil, mod, unit | WORKS |  |
| `contrast()` over an unknown | V40 (`DESIGN-DECISIONS.md:219`) "Exact form (Recommended)" | two forms | WORKS |  |
| Blend functions and channel readers over plain `var()` | `CSS-NATIVE-BUILTINS.md` :71 "none — no CSS form" | `multiply(var(--b),#eee)` | WORKS | Legacy writes the call out (browsers drop it), modern errors. `unresolvedBuiltins` can warn. |
| A known CSS maths call as a function argument in modern mode | V38 (`DESIGN-DECISIONS.md:217`) "resolved when values were known"; `CSS-NATIVE-BUILTINS.md` known gaps | `@use "#less"; @a:min(1px,2px); .a{b:@less.ceil(@a)}` | PARTIAL | `eval/invalid-function`. |
| Space-separated `@less.hsl(120 50% 50%)`, `@less.rgb(1 0 0)`, `@less.hsl(var(--hsl))` | `CSS-NATIVE-BUILTINS.md` known gaps | each | PARTIAL | Errors. Plain `hsl(…)` as an argument works. |
| `fade(#333, ~"var(--a)")` | `CSS-NATIVE-BUILTINS.md` known gaps | run | PARTIAL | Written as `fade(#333, var(--a))`, invalid. Unescaped works. |
| Filter functions vs colour functions | V38 (`DESIGN-DECISIONS.md:217`) | `filter: contrast(2) saturate(1.5)` | WORKS |  |
| NaN and infinity never printed; rounding; arity; clamp | V7 (`DESIGN-DECISIONS.md:186`); V8 (`DESIGN-DECISIONS.md:187`); V9 (`DESIGN-DECISIONS.md:188`); V14 (`DESIGN-DECISIONS.md:193`) | each | WORKS |  |
| `unitMode` preserve, strict, loose | V18 (`DESIGN-DECISIONS.md:197`) | each | WORKS |  |
| Vendor-prefixed `calc()` | V18 (`DESIGN-DECISIONS.md:197`); V31 (`DESIGN-DECISIONS.md:210`) | `width:-webkit-calc(100% - 10px)` | PARTIAL | Becomes `-webkit-calc(calc(100% - 10px))` and warns "Unit has no CSS spelling". Plain `calc()` is fine. |
| `math` modes; `@x * 2 / 3` kept as written | P1 (`DESIGN-DECISIONS.md:368`); P34 (`DESIGN-DECISIONS.md:401`); P35 (`DESIGN-DECISIONS.md:402`) "it should be as-written if they have parens-division" | always, parens-division, parens; `width: @x * 2 / 3` | QUESTION | The modes work. By default `@x * 2 / 3` prints `4px * 2 / 3`, which is invalid. That is the ruling, but nothing warns. Should it? |
| Literals, colours, precision, slashes | V1 (`DESIGN-DECISIONS.md:180`); V2 (`DESIGN-DECISIONS.md:181`); V4 (`DESIGN-DECISIONS.md:183`); V5 (`DESIGN-DECISIONS.md:184`); V12 (`DESIGN-DECISIONS.md:191`); V13 (`DESIGN-DECISIONS.md:192`); G33 (`DESIGN-DECISIONS.md:426`) | each | WORKS |  |
| Escaped strings, `%()`, `string-format` | V3 (`DESIGN-DECISIONS.md:182`); V22 (`DESIGN-DECISIONS.md:201`); V23 (`DESIGN-DECISIONS.md:202`); V26 (`DESIGN-DECISIONS.md:205`); A5 (`DESIGN-DECISIONS.md:443`) | each | WORKS |  |
| Keyword or string maths is an error | V36 (`DESIGN-DECISIONS.md:215`) "for .less, all of those are errors" | `@w:auto; @w + 10px` | WORKS |  |
| Paren handling in calls, guards, conditions | V34 (`DESIGN-DECISIONS.md:213`); V35 (`DESIGN-DECISIONS.md:214`); J16 (`DESIGN-DECISIONS.md:112`); J20 (`DESIGN-DECISIONS.md:116`); P42 (`DESIGN-DECISIONS.md:409`) | four maths modes | WORKS |  |
| **Interpolation and values** | | | | |
| Dashed name built in a value: `--@{p}-color` | P56 (`DESIGN-DECISIONS.md:423`) and G36 (`DESIGN-DECISIONS.md:429`): value names take `@{…}`; P2 (`DESIGN-DECISIONS.md:369`) | `transition-property: --@{p}-color`, `--x-@{p}`, `foo(--@{p})` | WRONG | A space is inserted: `-- ant-color`, `--x- ant`. `x-@{p}` works. |
| `var(--@{prefix}-color)` | P56 (`DESIGN-DECISIONS.md:423`); P45 (`DESIGN-DECISIONS.md:412`) "let's really staple that principle down" (well-formed shapes parse) | `.a{color:var(--@{p}-color)}` | MISSING | Parse error. `~"var(--@{p}-color)"` works; declaring `--@{p}-color` works. |
| `@{…}` in names, selectors, properties, urls, preludes; `@@name` | P21 (`DESIGN-DECISIONS.md:386`); P56 (`DESIGN-DECISIONS.md:423`); N14 (`DESIGN-DECISIONS.md:359`) | each | WORKS |  |
| Selector list in an escaped string, flattened output | X7 (`DESIGN-DECISIONS.md:157`) (known gap: "held as its composed text"); `features/variables.md:78` | `@s: ~".a, .b"; @{s}{.c{x:1}}` with `collapseNesting: "native"` | WRONG | `.a, .b .c`: `.a` is styled instead of `.a .c`. `selector(.a, .b)` is right, nested output is right. |
| `selector()` capture | P49 (`DESIGN-DECISIONS.md:416`) "Yes let's do it" | use as selector, `length()`, `each()`, extend, lists | WORKS |  |
| Capture stored in a variable, passed to a mixin | P49 (`DESIGN-DECISIONS.md:416`) | `.m(@t){n:length(@t)} .r{.m(@l)}` | PARTIAL | `n: 1`; passing `selector(.x,.y)` directly gives 2. |
| Bracketed values `[a b]`, `[]`, `[--x]` | P26 (`DESIGN-DECISIONS.md:393`) (open) | each, and in grid tracks | WORKS | The row is stale: only `[a @{x}]` fails. |
| Negative list index `@l[-1]` | `spec/R4 (`DESIGN-DECISIONS.md:276`)` :710 "negative index … needs owner confirmation" | `@l:1 2 3; .a{b:@l[-1]}` | QUESTION | Error. `@l[1]` works. |
| Bare `@var` in an at-rule prelude | P7 (`DESIGN-DECISIONS.md:374`) | `@media @tablet and (…)` | REMOVED | Removed; use `@{tablet}`. The error says so. |
| Media and container queries, range values, no merging | O2 (`DESIGN-DECISIONS.md:227`); J18 (`DESIGN-DECISIONS.md:114`); N17 (`DESIGN-DECISIONS.md:362`) | `(width > @bp)`, nested media | WORKS |  |
| CSS `if()` in a value | P38 (`DESIGN-DECISIONS.md:405`) | `if(style(--x: 1): a; else: b)` | WORKS |  |
| Well-formed shapes that stop the parse | P45 (`DESIGN-DECISIONS.md:412`) | `d:a*`, `.a when (a==b)` | PARTIAL | Still parse errors. |
| Legacy IE filters | V11 (`DESIGN-DECISIONS.md:190`) "just remove the tests, man"; P47 (`DESIGN-DECISIONS.md:414`) "yep, same thing, should error" | `filter:alpha(opacity=50)`, `progid:…` | QUESTION | `progid:` errors as ruled. `alpha(opacity=50)` prints `alpha(false)` with no message. V11 says Less reads it as an ordinary call, P47 says it should error. |
| Invalid punctuation, leading slash, slashed combinators | P48 (`DESIGN-DECISIONS.md:415`); P33 (`DESIGN-DECISIONS.md:400`); G37 (`DESIGN-DECISIONS.md:430`) | each | WORKS | Each is an error, as ruled. |
| Custom properties | P2 (`DESIGN-DECISIONS.md:369`); F12 (`DESIGN-DECISIONS.md:266`); F13 (`DESIGN-DECISIONS.md:267`) | braces, comments, `//`, empty | WORKS |  |
| **Extend and nesting** | | | | |
| Exact, `all`, `!all`, across imports, `(reference)`, in mixins, loops, detached rulesets | X2 (`DESIGN-DECISIONS.md:152`); X3 (`DESIGN-DECISIONS.md:153`); X9 (`DESIGN-DECISIONS.md:159`); X10 (`DESIGN-DECISIONS.md:160`); X13 (`DESIGN-DECISIONS.md:163`); X19 (`DESIGN-DECISIONS.md:169`); X20 (`DESIGN-DECISIONS.md:170`); X21 (`DESIGN-DECISIONS.md:171`); X22 (`DESIGN-DECISIONS.md:172`); X24 (`DESIGN-DECISIONS.md:174`); J15 (`DESIGN-DECISIONS.md:91`) | about 30 inputs | WORKS |  |
| Extend a class glued to an interpolated one | X7 (`DESIGN-DECISIONS.md:157`) known gap | `.btn-@{n}.active{x:1} .my:extend(.btn-primary all){}` | WRONG | The `.active` rule is not extended, silently. Nested `&.active` works. |
| Extend part of an interpolated whole selector | X7 (`DESIGN-DECISIONS.md:157`) known gap | `@s:~".a .b"; @{s}{…} .x:extend(.b all){}` | WRONG | Not extended, silently. |
| Extended rule with nested children | `EXTEND-SEMANTICS.md` known gap | `.b.k{a:1;.p{m:1}} #x:extend(.b all){}` | PARTIAL | Nested output raises the specificity of `.p`; flat output splits. |
| Extend of a mixin-placed rule holding `@media` | J21 (`DESIGN-DECISIONS.md:117`) (open gap) | the recorded input | WORKS | Gap closed; the row is stale. |
| `&` forms and suffixes | J13 (`DESIGN-DECISIONS.md:89`) "these all flatten" | `.active&`, `&-x`, `&__el`, `&1`, lists | WORKS |  |
| Nested default, `native`, `compact` | O1 (`DESIGN-DECISIONS.md:226`); O10 (`DESIGN-DECISIONS.md:235`); O17 (`DESIGN-DECISIONS.md:242`); J12 (`DESIGN-DECISIONS.md:88`) | each | WORKS |  |
| Parentless `&` | O9 (`DESIGN-DECISIONS.md:234`); P30 (`DESIGN-DECISIONS.md:397`); O23 (`DESIGN-DECISIONS.md:248`) | `.a &`, `&-x`, `:not(&)` | PARTIAL | Warns as ruled. `.a:not(&)` prints `.a:not()`, invalid (O23). |
| Root `> .a` | P29 (`DESIGN-DECISIONS.md:396`) | run | REMOVED | Parse error, as ruled. |
| Empty blocks, attribute spacing, comments | O6 (`DESIGN-DECISIONS.md:231`); O7 (`DESIGN-DECISIONS.md:232`); G25 (`DESIGN-DECISIONS.md:331`); G26 (`DESIGN-DECISIONS.md:332`); G28 (`DESIGN-DECISIONS.md:334`); G32 (`DESIGN-DECISIONS.md:425`); G38 (`DESIGN-DECISIONS.md:335`) | each | WORKS |  |
| **Imports and scope** | | | | |
| Order of CSS `@import`s | N9 (`DESIGN-DECISIONS.md:354`) (open): "in lexical import order" | `@import url("https://fonts.googleapis.com/css2?family=X"); @import url("theme.css");` | WRONG | Reversed: `theme.css` is written first. Happens when an import with no file extension comes before one ending in `.css`. |
| Import options, media query on import | A7 (`DESIGN-DECISIONS.md:444`); A10 (`DESIGN-DECISIONS.md:448`); A17 (`DESIGN-DECISIONS.md:455`) | `reference`, `optional`, `multiple`, `inline`, `css`, `less`, pairs | WORKS |  |
| `@import (optional, inline)` of a missing file | `features/imports.md:54`: "continue compiling when file is not found" | `@import (optional, inline) "nope.css";` | PARTIAL | `import/not-found`. `(optional, reference)` works. |
| `@import "t" layer(x)` / `supports(…)` on a Less file | A10 (`DESIGN-DECISIONS.md:448`) "deferral is OWNER-ACCEPTED (2026-09-02)" | each | MISSING | Error with a workaround. Accepted deferral, still not built. |
| Variables of `@import "lib" screen;` | N13 (`DESIGN-DECISIONS.md:357`) (open) | `@import "t" screen; .a{b:@v}` | QUESTION | `@v` is undefined outside the media block. |
| URL options on CSS `@import` targets | N8 (`DESIGN-DECISIONS.md:353`) (open) | `rootpath`, `urlArgs`, `rewriteUrls` | QUESTION | `rootpath` applies to both spellings, `urlArgs` only to `url()`. Not ruled. |
| Lazy variables, last wins, self-reference, recursion limit, merge | R1 (`DESIGN-DECISIONS.md:273`); R2 (`DESIGN-DECISIONS.md:274`); R3 (`DESIGN-DECISIONS.md:275`); R4 (`DESIGN-DECISIONS.md:276`); R8 (`DESIGN-DECISIONS.md:281`); R14 (`DESIGN-DECISIONS.md:287`); R20 (`DESIGN-DECISIONS.md:293`); M1 (`DESIGN-DECISIONS.md:128`); M2 (`DESIGN-DECISIONS.md:129`); M7 (`DESIGN-DECISIONS.md:134`) | each | WORKS |  |
| Inline `if()` branches, `each()`, `range()`, guards | J2 (`DESIGN-DECISIONS.md:78`); J3 (`DESIGN-DECISIONS.md:79`); J4 (`DESIGN-DECISIONS.md:80`) | each | WORKS |  |
| `@d()` followed by a line with no semicolon | P52 (`DESIGN-DECISIONS.md:419`) (open) | `.x{@d() e:f}` | QUESTION | Written out as `@d () e:f;` with no message. |

Counts: WORKS 64, PARTIAL 23, QUESTION 17, WRONG 8, MISSING 7, REMOVED 6

## Skipped ledger rows

- Process, naming, tests, internals: E1–E8, M3, M4, X12, X23, V16, V19, V20, O4, O5, O15, G1–G24, G27, G28a, G29, G30, N1–N7, N19, P3–P6, P9, P10, P12–P20, P22, P23, P25, P28, P31, P32, P39, P41, P44, P54, P55, C1–C9, C11–C15, C18, C21, D1, D2, Z1–Z3.
- Only `.jess` or `.scss`: J10, J17, J19, J25, J26, X4, X11, V24, V25, V28, V30, V33, O21, O22, R5–R7, R11–R13, R15, R17, G31, G35, P43, P50, P53.
- `OWNER-REQUIREMENTS.md` OR-1 to OR-6: grammar construction, no `.less` feature.

## Covered

- Ledger: every other row read; the rows cited above run. Rows with a `.less` effect but no line of their own (J1, J11, J24, X1, X5, X6, X8, X17, V15, V17, V21, V27, V29, V32, V37, O8, O11, O18, F1–F11, G34, G39–G41, N10–N12, N18, P8, P11, P24, P27, P37, P40, P46, P51, A11, C10, C16, C17, C20) are inside the grouped rows or gave the ruled result, except the parts listed below.
- R6 Parts A to E, R8 slices 1 to 5 and its open items, the capability tables of `CSS-NATIVE-BUILTINS.md`, the remote-import policy, the known gaps of `EXTEND-SEMANTICS.md`, the open items of R4, R5 and R7.

## Not covered

- No real download was made: remote imports ran up to DNS, not a fetched file, redirects, size or time limits.
- No real browser: runtime results come from jsdom, CSS validity from reading the values.
- webpack `less-loader`; Vite versions other than 6.4; Deno sandbox limits (A19 parts 2, 3 and 5).
- R2, R3, R4, R5 and R7 were read by headings and open items, not every line; `DESIGN-DECISIONS-NOTES.md` was searched, not read whole.
- F4, F7, F8, G34, G41, N18 and O8 were read, not run on their own; O20 was not run with a config inside `node_modules`.
