# Features and functions of `.less` in Less 5

Built packages in `rig` (Jess 2.0.0-alpha.38, Less 5.0.0-beta.1). All cases are in `rig/language/` (`c1.txt`…`c15.txt`, run with `node m.mjs cN.txt [imp]`; doc examples with `docs.mjs`, inline pairs with `ex2.mjs`, functions with `fn4.mjs`).

Paths: `F/` = `packages/docs/docs-content/docs/less/features/`, `U/` = `…/docs/less/usage/`, `M` = `…/docs/shared/02-Language/14-modules-and-imports.mdx`, `C` = `…/15-selector-capture.mdx`, `DD` = `docs/architecture/core/DESIGN-DECISIONS.md`, `DDN` = `DESIGN-DECISIONS-NOTES.md`.

## 1. Not working, most likely to be hit first

| Feature | Where the intent is recorded | What I ran | Status | Notes |
|---|---|---|---|---|
| L1. Functions and math inside `rgb()`/`rgba()`/`hsl()`/`hsla()` with 3+ arguments | Owner 2026-10-09: "every CSS function should be evaluating args" (`packages/jess/test/less/css-function-arguments.test.ts:2`; DDN:137); `less/functions/color-definition.md` own example | `rgba(red(@c), green(@c), blue(@c), .5)`; `rgba(0,0,0,(@o / 2))` in a shadow; `hsl(hue(@old), 45%, 90%)`; modern `rgba(@less.red(@c), …)` | WRONG | Prints `rgba(red(#123456), green(#123456), blue(#123456), .5)`, `rgba(0, 0, 0, (.5 / 2))`, and in modern files literally `rgba(@less.red(@c), …)`. No error or warning. Plain variables work; `hwb()`, `lab()`, `color-mix()`, `calc()` arguments evaluate. Pinned as `it.fails` in that test: ruled, never built. DD F5 (l.259) covers only un-operated calls. |
| L2. `var()` fallback: function, math, escape (legacy file) | Owner 2026-10-09: "why is var() special??" (same test:3, DDN:137); `U/migrating-to-v5.md:398` | `var(--x, darken(red, 10%))`, `var(--x, (1px + 2px))`, `var(--x, ~"a b")` | WRONG | All printed as written, silently. Plain variables substitute. Modern `var(--x, @less.darken(@c, 10%))` works. The page says "not implemented in this alpha yet". |
| L3. `$prop` read from a nested rule | `F/variables.md:279`; owner 2026-09-03: "EVALUATION / lookup should have ZERO to do with nesting settings" (DD:198 V19) | `.block{color:red; .inner{background-color:$color} color:blue}` (page example) | WORKS | `blue` in both outputs: a nested body in a `.less` file writes its parts once it is read. An at-rule body's own declarations are read too. |
| L4. `.mixin() !important` with an at-rule in the mixin | `F/mixins.md:170`: "mark all properties inherited by it as `!important`" | `.m(){b:c; @media print{f:g} @supports(a:b){j:k} &:hover{x:y}} .a{.m() !important}` | WORKS | Every declaration in the at-rule gets `!important`, except where CSS takes none: descriptors, keyframes, at-rules nothing here knows. |
| L5. Namespaced mixin reads a caller variable (legacy file) | `F/scope.md:35`; owner 2026-11-30: "in legacy mode it does two passes" (DD:292 R19) | `#ns { .m() { v: @x } } .y { @x: 1; #ns.m(); }` | WORKS | The two passes of a bare mixin: definition chain, then the caller, in a legacy file or with `allowCallerScope: true`. |
| L6. A mixin's variables reaching the caller through a second mixin | `F/scope.md:70`, `F/detached-rulesets.md:219` example | `.i(){@q:x} .m(){.i();} .use{.m(); v:@q}` | WORKS | Through any number of mixins, as R9 says: a lexical binding wins, and `allowLeakyScope: false` turns it off. |
| L7. Strings from `@use "x.json"` in functions and math | `F/use.md:62` documents it as a limit; no owner ruling found | `@less.darken(@tok.brand, 10%)`, `@less.color(@tok.brand)`, `(@tok.s * 2)` with `{"brand":"#c00","s":"10px"}` | QUESTION | All errors, `@less.color()` included, so a token file's colours and sizes can only be printed. This is the main reason to load tokens. JSON numbers, lists, nested keys, `each()` and media queries work. |
| L8. A plain class rule as a mixin through `@compose` | `F/compose.md:8` "its variables and mixins"; DD:446 A8; any class rule is a mixin in Less (`F/mixins.md`) | `.cls{e:f}` in the file; `@ns.cls();`, or `as *` then `.cls();` | MISSING | "undefined". Works through `@import`. Only `.name()` mixins are members. |
| L9. `#id()` mixins and namespaces through a named `@compose` | same | `#mx(){…}` `#lib{.in(){…}}`; `@ns.mx();` `@ns.lib.in();` | MISSING | "undefined". `as *` works for both. |
| L10. `@compose "mod.less" as *` where the module's mixin uses its own `@less.` | `docs/design/CSS-NATIVE-BUILTINS.md:476` (listed as a gap); `F/modern-mode.md` | `.mm(){q:@less.lighten(red,10%)}` in a file with `@use "#less"`; `.a{.mm();}` | PARTIAL | `"@less" is undefined`. `@mod.mm();` and `@import` work. |
| L11. `&()`, `&('')`, `&(-1)`, and root placement `&(<)` | `F/parent-selectors.md:66-90`, `U/migrating-to-v5.md:225-227`; owner 2026-11-05: "we did &(^) for one level up and &(<) for root" (DD:387 P10) | each form | MISSING | All are parse errors; `&-1` works. The page documents `&('')` for root, the owner chose `&(<)`: neither exists. |
| L12. `:extend()` and attribute quotes | `F/extend.md:165` section; DD:156 X6 "attribute-quote type is NOT" significant | `[title="x"]{} .n:extend([title='x']){}` and `[title=x]`, with and without `all` | WRONG | No match, silent. |
| L13. `:extend()` and pseudo-class order | `F/extend.md:165` section; DD:156 X6 "pseudo-class order … significant" | `.link:hover:visited{} .n:extend(.link:visited:hover){}` | WRONG | Matches; it should not. Same for `.a.b` and `.b.a`. |
| L14. `@import (inline, optional)` of a missing file | `F/imports.md` `optional` | `@import (inline, optional) "nope.css";` | WORKS | The import is skipped, as with `(optional)` alone, `reference` and `less`. |
| L15. `@import "foo.php"` / `"t.txt"` | `F/imports.md:25` "any other extension it will be treated as Less"; `M:79`; DD:459 A21 "parsed by its own extension" does not name them | `@import "t.txt";` | MISSING | "No plugin found for extension". `(less)` works. |
| L16. `@compose "x.css"` | DD:459 A21: "`@compose "x.css"` … read it as CSS" (owner-settled 2026-11-17) | `@compose "./c.css";` | MISSING | "No plugin found for extension .css": the `less` package ships no CSS plugin. |
| L17. `strictMath: true` | DD:84 J8: "A truthy value means mathMode `parens`"; `F/strictmath.md` | `{"strictMath":true}` on `b: 1 + 1` | WRONG | Prints `2`. `math:"parens"`/`"strict"` print `1 + 1`. |
| L18. `lessc --strict-math=on` / `-sm=on` | DD:84 J8 names both flags | as shown | MISSING | "is not supported". `--strict-units=on` / `-su=on` work. |
| L19. `isdefined(@map[nope])` | `less/functions/logical-functions.md`, `F/maps.md` | map without that key | WORKS | `false` for a key that is not there, `true` for one that is; `@less.isdefined()` too. |
| L20. Dotted member inside `@{…}` | DD:423 P56 rules on `[…]` lookups only | `"@{data.s}"`, `~"@{theme.x}"`, `.x-@{data.n}` | QUESTION | In a string the text `@{data.s}` is printed, no error; in a selector it is a parse error. `"@{data[s]}"`, `"@{theme[@x]}"` work. `F/use.md` and `F/compose.md` teach the dot form. |
| L21. String with an escaped line break | DD V1 (un-operated values are written as authored) | `content: "line \⏎two"` | WRONG | The second line is indented by 4 spaces, inside the string, so the string's text changes. |
| L22. `@scope` inside a rule, collapsed output | `U` nesting option; DD:226 O1 | `.a { @scope (.q) { :scope { j: k } } }` with `collapseNesting:true` | WRONG | Writes `@scope (.q) { .a :scope { … } }`, which matches a different element; in native nesting `&` inside `@scope` is the scope root. `(& > .x)` in the prelude is also left as `&`. Default output is right. |
| L23. `#ns when (default())` | `F/mixins.md:160-168`: such a namespace is legal and "never evaluated" | the page's nested example; `#sp_1 when (default()) { .m() {…} }` | MISSING | "default() is only allowed in parametric mixin guards", so the page's own example fails. No ruling found. |
| L24. A guard on a selector list | `F/css-guards.md` silent; `F/mixin-guards.md` silent | `.e, .f when (@m) { x: y }` | QUESTION | Clear error telling you to split. No ruling found. |
| L25. Error text | `F/detached-rulesets.md:198` shows `The variable "@one" was not declared.` | undefined variable; `.m(1, 2)` for a one-argument mixin | PARTIAL | `e.message` and `lessc` say only "Name not found"; the name is in `e.jessErrors[0].reason`. A mixin called with the wrong number of arguments is reported as "`.m()` is undefined". |

## 2. Removed or changed by ruling

| Feature | Where the ruling is | What I ran | Status | Notes |
|---|---|---|---|---|
| Bare `@media @phone` | DD:374 P7 "Bare `@var` in an at-rule PRELUDE = HARD ERROR in v5" | `@media @phone {}` with an escaped string | REMOVED | Good error with the `@{phone}` fix. `@media @{phone}` works with an escaped string, string, or plain query. `(min-width: @m)` works. |
| Backtick JavaScript | DD:441 A3 "REMOVED entirely in v5 (not opt-in)" | `` ~`1+1` `` | REMOVED | Clear error pointing at `@use`. |
| `@v: .bucket; @{v} {}` | Owner 2026-10-29: "No, it's a mixin reference." (DDN:375) | `F/extend.md:313,332,350` examples | REMOVED | "A mixin is not a value". Page stale. `~".bucket"`, `selector(.bucket)` work; the hint names neither. |
| Escaped list used as a selector and nested into | Owner 2026-10-09: "in Less, we promise ~\"\" as a 'dump whatever you want as-is'" (DD:233 O8) | `@h: ~"h1, h2"; .post { @{h} {…} }` collapsed; `.z @{h} {}` | REMOVED | Collapsed gives `.post h1, h2 {…}`: `h2` escapes `.post`. Accepted by ruling, but a common 4.x idiom, and `F/variables.md:76` should send people to `selector(h1, h2)`, which works. |
| Merged `@media` queries | DD:227 O2 "v5 does NOT merge `@media`" | `F/nested.md:12`, `F/detached-rulesets.md:79`, `F/extend.md:431` | REMOVED | Output correct; all three pages still show merged queries. |
| `layer()`/`supports()` on a compile-time `@import` | DD:448 A10, "OWNER-ACCEPTED (2026-09-02)" | `@import "theme" layer(base);` | REMOVED | Clear error. A media query on the import works; `(css)` keeps all three. |
| `:extend` across `@media` as documented | EXTEND-SEMANTICS §8 (l.746) | `F/extend.md:366-430` | REMOVED | Reaches nested media as ruled; page stale. |
| Plugin visitors, `tree.AtRule`, statement-returning functions | DD A12, J7; owner 2026-10-04 "minimal" plugin API | `pluginManager.addVisitor()`, `tree.AtRule`, a function returning a ruleset | REMOVED | Clear errors, for a plugin loaded either way (`packages/jess/test/less/plugin-values.test.ts`). |

## 3. Working

| Feature | Where the intent is recorded | What I ran | Status | Notes |
|---|---|---|---|---|
| Variables: values, scope, override, `@@name`, self-reference error | `F/variables.md:10,181,208` | page examples; `@a: @b; @b: @a`; variables in `@media` | WORKS | `variables.md:208` lazy example prints `100%`, page says `9%`; definition-scope rules (DD:273 R1) make the page stale. |
| Default/overridden library variables | `F/variables.md:326` | import then redefine | WORKS | |
| `$prop` in the same rule | `F/variables.md:279` | `color: red; b: $color; color: blue` | WORKS |  |
| Interpolation: selector, id, class part, attribute, `:nth-child()` | `F/variables.md:51` | nested, collapsed | WORKS | |
| Interpolation: property names, custom property names | `F/variables.md:159` | `@{p}`, `x-@{p}-y`, `--@{p}` | WORKS | |
| Interpolation: strings, escaped strings, URLs, import paths | `F/variables.md:103,116` | quoted and bare `url()`, `~'…'`, `@import "@{t}/x"` | WORKS | |
| Interpolation: at-rule names and preludes | `F/variables.md:134` | `@media`, `@supports`, `@layer`, `@container`, `@keyframes`, unknown at-rule | WORKS | |
| `@{map[key]}` lookups | DD:423 P56, owner 2026-11-25 "yes, A is fine" | string, selector, property, `@media` | WORKS | |
| Custom properties kept as written, `@{x}` substituted | `U/migrating-to-v5.md` | `--a: @c`, `--b: @{c}` | WORKS | |
| Selector capture `selector()` | `C`; DD:416 P49 | every page example; list used in and glued to a selector | WORKS | |
| Maps: lookup, nested, `[@k]`, `[@@k]`, `[$@k]`, `[]`, missing-key error | `F/maps.md` | page examples; legacy and modern | WORKS |  |
| Mixins: with/without parens, `.a;`, `.b > .c`, selectors in mixins | `F/mixins.md:52,81` | legacy, modern | WORKS | |
| Namespaces and guarded namespaces | `F/mixins.md:106,146` | all call spellings; guard true/false | WORKS | L23 apart. |
| Mixin `!important` on plain and nested rules | `F/mixins.md:170` | | WORKS |  |
| Parametric mixins: defaults, named, `;` and `,`, `~(…)`, rest, spread, `@arguments`, patterns, overloads | `F/mixins.md:202-300`, `F/mixins-parametric.md` | page examples and combinations | WORKS | |
| Mixins as functions, `[]`, overriding, aliasing, variable calls | `F/mixins.md:305-400`, `F/mixins-as-functions.md`, `F/mixins-aliasing.md` | `.m()[@r]`, `@a: .m()`, `@a: #ns.m; @a()` | WORKS | |
| Mixin guards, `default()`, type checks, unit comparison | `F/mixin-guards.md` | `and`, `or`, `,`, `not`, `=<`, `1in > 90px` | WORKS | Modern files need `@less.lightness()`; unprefixed silently never matches, as documented. |
| Recursion and loops | `F/mixin-loops.md` | counters, lists, grid | WORKS | |
| CSS guards, `& when` | `F/css-guards.md` | page examples with the variable defined; nested | WORKS | Prints `& { … }`, valid. L24 apart. |
| Scope: lazy, definition scope, un-namespaced caller scope, one-level leak | `F/scope.md` | page examples; imported mixin | WORKS | `scope.md:125` prints the same three properties in a different order. |
| Detached rulesets: call, arguments, `@media`, scoping, accessors, `isruleset` | `F/detached-rulesets.md` | page examples | WORKS |  |
| Operations: units, colours, precedence, `-@x`, spacing | `F/overview.md` | 24 forms | WORKS | `2cm * 3mm`, `1px + 1em` print `calc()` with a warning (DD:197 V18); overview page shows 4.x results. |
| `calc()` and CSS math functions | `F/overview.md` | variables, nested math, `clamp`, `round`, `min` mixed units | WORKS | |
| `math` modes | `F/strictmath.md` | `always`, `parens-division`, `parens`, `strict` | WORKS | L17, L18 apart. |
| Escaping `~""`, `e()` | `F/overview.md` | | WORKS | |
| Nesting and `&`: `&-x`, `.y &`, `& + &`, `&.x`, leading combinators | `F/nested.md`, `F/parent-selectors.md` | nested, collapsed, from mixins | WORKS | Pages show expanded lists; engine writes `:is()` (DD:153 X3). |
| `:extend()`: exact, `all`, `!all`, in body, nested, chained, `nth`, from mixins, interpolated, imported | `F/extend.md` | page examples | WORKS | L12, L13 apart. Duplicates removed where page `:515` says they are not (DD X8 is OPEN). |
| Merge `+:` and `+_:` | `F/merge.md`; owner 2026-07-17 (DD:129 M2) | mixins, `!important`, mixed with a plain declaration | WORKS | |
| `@import`: no option, `less`, `css`, `inline`, `reference`, `once`, `multiple`, `optional` | `F/imports.md` | each, plus media query, in a rule, interpolated, `url()`, cycles | WORKS | L14, L15 apart. |
| `@-import` | `M:51` | `.less`, `.css` target, `(css)`, with media | WORKS | |
| `@compose`: name, `as`, `as *`, `with`, `set`, members, errors | `F/compose.md` | page examples; every stated rule | WORKS | L8, L9, L10, L16 apart. |
| `@use "#less"`, `.js`, `.ts`, `.json` | `F/use.md` | values, functions, lists, nested keys, `each()` | WORKS | L7, L20 apart. `@use "./theme.less"` is refused, with the unhelpful "Invalid or unexpected token". |
| Modern mode, per file and by `styles.config.js` | `F/modern-mode.md` | mixed files; mixins, guards, detached rulesets, namespaces | WORKS | |
| `@expose` / `@-expose` | `F/expose.md` | page examples; mixins, imports, `(reference)`, `@compose`, every stated error | WORKS | Known gaps not re-reported. |
| `@plugin`: functions, scope, null functions, options, in imports, with `@use` | `F/plugins.md` | page examples; all value types | WORKS | Deprecation warning each time. Pages show 4.x `pi` digits. |
| `each()` over lists, maps, ranges, mixins, JSON | `less/functions/list-functions.md` | legacy; `@less.each` | WORKS | |
| Comments, all positions | `F/comments.md` | in selectors, values, arguments, strings, URLs, `/*! */` | WORKS | Comments in a prelude or beside a colon are dropped. |
| At-rule passthrough | DD v5 permissive unknown at-rules | `@font-face`, `@page` with margins, `@counter-style`, `@font-feature-values`, `@view-transition`, `@position-try`, `@custom-media`, `@tailwind`, `@apply`, `@theme`, `@utility`, `@variant` | WORKS | |
| `@layer` | CSS | list, block, anonymous, nested, collapsed, variable | WORKS | |
| `@container` | CSS | size, named, `style()`, variables, math, collapsed | WORKS | |
| `@supports` | CSS | `not`, `and`, `selector()`, variable | WORKS | |
| `@property` | CSS | with a variable initial value | WORKS | |
| `@scope` | CSS | root, `to`, nested | WORKS | Collapsed: L22. |
| `@starting-style` | CSS | nested, in `@media`, top level, collapsed | WORKS | |
| `@media` ranges, ratios | CSS | variables, math, `calc()` | WORKS | |
| `@keyframes` | CSS | interpolated name, math, percentages, vendor prefix, nested | WORKS | |
| Relative colour, `color-mix()`, `light-dark()`, `oklch()`, `color()` | CSS | with variables and Less functions inside | WORKS | |
| CSS `if()` | CSS | `media()`, `style()`, `supports()`, variables, `@less.` inside | WORKS | |
| Modern selectors: `:has`, `:is`, `:where`, `::part`, `:host`, `::slotted`, `of S`, escapes | CSS | | WORKS | `2n + 1` is written `2n+1`. |
| Grid lines and areas, `font` slash, `aspect-ratio`, data URLs, `unicode-range` | DD:191 V12 | | WORKS | |

## 4. Functions

Each was run ambient in a legacy file, as `@less.name()`, over `var(--x)`, and over an exposed variable. The list the engine exports and the list the docs describe match, except: `string-format` (the `@less.` name of `%`) is only on the modern-mode page, and `style()` is recognised (written through) but undescribed. `if`, `boolean`, `each`, `isruleset`, `isdefined` are built into the engine rather than exported, and also work as `@less.x`; `default()` exists only in guards.

| Feature | Where the intent is recorded | What I ran | Status | Notes |
|---|---|---|---|---|
| `hue()` | less/functions/color-channel.md:8 | `hue(#336699)`: ambient `210`; `@less.` `210`; `var(--x)` `hue(var(--x))`; exposed `var(--v-hue, 210)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `saturation()` | less/functions/color-channel.md:21 | `saturation(#336699)`: ambient `50%`; `@less.` `50%`; `var(--x)` `saturation(var(--x))`; exposed `var(--v-saturation, 50%)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `lightness()` | less/functions/color-channel.md:34 | `lightness(#336699)`: ambient `40%`; `@less.` `40%`; `var(--x)` `lightness(var(--x))`; exposed `var(--v-lightness, 40%)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `hsvhue()` | less/functions/color-channel.md:47 | `hsvhue(#336699)`: ambient `210`; `@less.` `210`; `var(--x)` `hsvhue(var(--x))`; exposed `var(--v-hsvhue, 210)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `hsvsaturation()` | less/functions/color-channel.md:60 | `hsvsaturation(#336699)`: ambient `66.66666667%`; `@less.` `66.66666667%`; `var(--x)` `hsvsaturation(var(--x))`; exposed `var(--v-hsvsaturation, 66.66666667%)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `hsvvalue()` | less/functions/color-channel.md:73 | `hsvvalue(#336699)`: ambient `60%`; `@less.` `60%`; `var(--x)` `hsvvalue(var(--x))`; exposed `var(--v-hsvvalue, 60%)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `red()` | less/functions/color-channel.md:86 | `red(#336699)`: ambient `51`; `@less.` `51`; `var(--x)` `red(var(--x))`; exposed `var(--v-red, 51)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `green()` | less/functions/color-channel.md:99 | `green(#336699)`: ambient `102`; `@less.` `102`; `var(--x)` `green(var(--x))`; exposed `var(--v-green, 102)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `blue()` | less/functions/color-channel.md:112 | `blue(#336699)`: ambient `153`; `@less.` `153`; `var(--x)` `blue(var(--x))`; exposed `var(--v-blue, 153)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `alpha()` | less/functions/color-channel.md:125 | `alpha(#336699)`: ambient `1`; `@less.` `1`; `var(--x)` `alpha(var(--x))`; exposed `var(--v-alpha, 1)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `luma()` | less/functions/color-channel.md:138 | `luma(#336699)`: ambient `12.506457433%`; `@less.` `12.506457433%`; `var(--x)` `luma(var(--x))`; exposed `var(--v-luma, 12.506457433%)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `luminance()` | less/functions/color-channel.md:155 | `luminance(#336699)`: ambient `37.192%`; `@less.` `37.192%`; `var(--x)` `luminance(var(--x))`; exposed `var(--v-luminance, 37.192%)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `rgb()` | less/functions/color-definition.md:8 | `rgb(10, 20, 30)`: ambient `rgb(10, 20, 30)`; `@less.` `rgb(10, 20, 30)`; `var(--x)` `rgb(var(--x), 20, 30)`; exposed `rgb(var(--v, 10), 20, 30)` | PARTIAL | Plain arguments are right; a function or math inside 3+ arguments is printed unevaluated (row L1). |
| `rgba()` | less/functions/color-definition.md:26 | `rgba(10, 20, 30, .5)`: ambient `rgba(10, 20, 30, .5)`; `@less.` `rgba(10, 20, 30, 0.5)`; `var(--x)` `rgba(var(--x), 20, 30, .5)`; exposed `rgba(var(--v, 10), 20, 30, 0.5)` | PARTIAL | Plain arguments are right; a function or math inside 3+ arguments is printed unevaluated (row L1). |
| `argb()` | less/functions/color-definition.md:44 | `argb(#336699)`: ambient `#ff336699`; `@less.` `#ff336699`; `var(--x)` `argb(var(--x))`; exposed `var(--v-argb, #ff336699)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `hsl()` | less/functions/color-definition.md:59 | `hsl(90, 100%, 50%)`: ambient `hsl(90, 100%, 50%)`; `@less.` `hsl(90, 100%, 50%)`; `var(--x)` `hsl(var(--x), 100%, 50%)`; exposed `hsl(var(--v, 90), 100%, 50%)` | PARTIAL | Plain arguments are right; a function or math inside 3+ arguments is printed unevaluated (row L1). |
| `hsla()` | less/functions/color-definition.md:80 | `hsla(90, 100%, 50%, .5)`: ambient `hsla(90, 100%, 50%, .5)`; `@less.` `hsla(90, 100%, 50%, 0.5)`; `var(--x)` `hsla(var(--x), 100%, 50%, .5)`; exposed `hsla(var(--v, 90), 100%, 50%, 0.5)` | PARTIAL | Plain arguments are right; a function or math inside 3+ arguments is printed unevaluated (row L1). |
| `hsv()` | less/functions/color-definition.md:97 | `hsv(90, 100%, 50%)`: ambient `#408000`; `@less.` `#408000`; `var(--x)` `hwb(var(--x) 0% 50%)`; exposed `hwb(var(--v, 90) 0% 50%)` | WORKS |  |
| `hsva()` | less/functions/color-definition.md:115 | `hsva(90, 100%, 50%, .5)`: ambient `rgba(64, 128, 0, 0.5)`; `@less.` `rgba(64, 128, 0, 0.5)`; `var(--x)` `hwb(var(--x) 0% 50% / 0.5)`; exposed `hwb(var(--v, 90) 0% 50% / 0.5)` | WORKS |  |
| `saturate()` | less/functions/color-operations.md:10 | `saturate(#336699, 10%)`: ambient `#2966a3`; `@less.` `#2966a3`; `var(--x)` `hsl(from var(--x) h clamp(0, s + 10, 100) l)`; exposed `hsl(from var(--v, #336699) h clamp(0, s + 10, 100) l)` | WORKS |  |
| `desaturate()` | less/functions/color-operations.md:28 | `desaturate(#336699, 10%)`: ambient `#3d668f`; `@less.` `#3d668f`; `var(--x)` `hsl(from var(--x) h clamp(0, s - 10, 100) l)`; exposed `hsl(from var(--v, #336699) h clamp(0, s - 10, 100) l)` | WORKS |  |
| `lighten()` | less/functions/color-operations.md:46 | `lighten(#336699, 10%)`: ambient `#407fbf`; `@less.` `#407fbf`; `var(--x)` `hsl(from var(--x) h s clamp(0, l + 10, 100))`; exposed `hsl(from var(--v, #336699) h s clamp(0, l + 10, 100))` | WORKS |  |
| `darken()` | less/functions/color-operations.md:64 | `darken(#336699, 10%)`: ambient `#264c73`; `@less.` `#264c73`; `var(--x)` `hsl(from var(--x) h s clamp(0, l - 10, 100))`; exposed `hsl(from var(--v, #336699) h s clamp(0, l - 10, 100))` | WORKS |  |
| `fadein()` | less/functions/color-operations.md:82 | `fadein(#336699, 10%)`: ambient `#336699`; `@less.` `#336699`; `var(--x)` `rgb(from var(--x) r g b / calc(alpha + 0.1))`; exposed `rgb(from var(--v, #336699) r g b / calc(alpha + 0.1))` | WORKS |  |
| `fadeout()` | less/functions/color-operations.md:101 | `fadeout(#336699, 10%)`: ambient `rgba(51, 102, 153, 0.9)`; `@less.` `rgba(51, 102, 153, 0.9)`; `var(--x)` `rgb(from var(--x) r g b / calc(alpha - 0.1))`; exposed `rgb(from var(--v, #336699) r g b / calc(alpha - 0.1))` | WORKS |  |
| `fade()` | less/functions/color-operations.md:118 | `fade(#336699, 50%)`: ambient `rgba(51, 102, 153, 0.5)`; `@less.` `rgba(51, 102, 153, 0.5)`; `var(--x)` `rgb(from var(--x) r g b / 0.5)`; exposed `rgb(from var(--v, #336699) r g b / 0.5)` | WORKS |  |
| `spin()` | less/functions/color-operations.md:134 | `spin(#336699, 30)`: ambient `#333399`; `@less.` `#333399`; `var(--x)` `hsl(from var(--x) calc(h + 30) s l)`; exposed `hsl(from var(--v, #336699) calc(h + 30) s l)` | WORKS |  |
| `mix()` | less/functions/color-operations.md:177 | `mix(#336699, red, 25%)`: ambient `#cc1a26`; `@less.` `#cc1a26`; `var(--x)` `color-mix(in srgb, var(--x) 25%, red)`; exposed `color-mix(in srgb, var(--v, #336699) 25%, red)` | WORKS |  |
| `tint()` | less/functions/color-operations.md:205 | `tint(#336699, 50%)`: ambient `#99b3cc`; `@less.` `#99b3cc`; `var(--x)` `color-mix(in srgb, white 50%, var(--x))`; exposed `color-mix(in srgb, white 50%, var(--v, #336699))` | WORKS |  |
| `shade()` | less/functions/color-operations.md:232 | `shade(#336699, 50%)`: ambient `#1a334d`; `@less.` `#1a334d`; `var(--x)` `color-mix(in srgb, black 50%, var(--x))`; exposed `color-mix(in srgb, black 50%, var(--v, #336699))` | WORKS |  |
| `greyscale()` | less/functions/color-operations.md:259 | `greyscale(#336699)`: ambient `#666666`; `@less.` `#666666`; `var(--x)` `hsl(from var(--x) h 0 l)`; exposed `hsl(from var(--v, #336699) h 0 l)` | WORKS |  |
| `contrast()` | less/functions/color-operations.md:290 | `contrast(#336699)`: ambient `#ffffff`; `@less.` `#ffffff`; `var(--x)` `color(from var(--x) srgb-linear min(1, sign(0.17912878475 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) + 1) min(1, sign(0.17912878475`; exposed `color(from var(--v, #336699) srgb-linear min(1, sign(0.17912878475 - (0.2126 * r + 0.7152 * g + 0.0722 * b)) + 1) min(1, sign(0.17` | WORKS |  |
| `multiply()` | less/functions/color-blending.md:10 | `multiply(#336699, #999)`: ambient `#1f3d5c`; `@less.` `#1f3d5c`; `var(--x)` `multiply(var(--x), #999)`; exposed `var(--v-multiply, #1f3d5c)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `screen()` | less/functions/color-blending.md:95 | `screen(#336699, #999)`: ambient `#adc2d6`; `@less.` `#adc2d6`; `var(--x)` `screen(var(--x), #999)`; exposed `var(--v-screen, #adc2d6)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `overlay()` | less/functions/color-blending.md:181 | `overlay(#336699, #999)`: ambient `#3d7aad`; `@less.` `#3d7aad`; `var(--x)` `overlay(var(--x), #999)`; exposed `var(--v-overlay, #3d7aad)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `softlight()` | less/functions/color-blending.md:267 | `softlight(#336699, #999)`: ambient `#4072a2`; `@less.` `#4072a2`; `var(--x)` `softlight(var(--x), #999)`; exposed `var(--v-softlight, #4072a2)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `hardlight()` | less/functions/color-blending.md:353 | `hardlight(#336699, #999)`: ambient `#5c85ad`; `@less.` `#5c85ad`; `var(--x)` `hardlight(var(--x), #999)`; exposed `var(--v-hardlight, #5c85ad)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `difference()` | less/functions/color-blending.md:439 | `difference(#336699, #999)`: ambient `#663300`; `@less.` `#663300`; `var(--x)` `difference(var(--x), #999)`; exposed `var(--v-difference, #663300)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `exclusion()` | less/functions/color-blending.md:525 | `exclusion(#336699, #999)`: ambient `#8f857a`; `@less.` `#8f857a`; `var(--x)` `exclusion(var(--x), #999)`; exposed `var(--v-exclusion, #8f857a)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `average()` | less/functions/color-blending.md:611 | `average(#336699, #999)`: ambient `#668099`; `@less.` `#668099`; `var(--x)` `color-mix(in srgb, var(--x), #999)`; exposed `color-mix(in srgb, var(--v, #336699), #999)` | WORKS |  |
| `negation()` | less/functions/color-blending.md:696 | `negation(#336699, #999)`: ambient `#ccffcc`; `@less.` `#ccffcc`; `var(--x)` `negation(var(--x), #999)`; exposed `var(--v-negation, #ccffcc)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `ceil()` | less/functions/math-functions.md:8 | `ceil(2.4px)`: ambient `3px`; `@less.` `3px`; `var(--x)` `round(up, var(--x), 1)`; exposed `round(up, var(--v, 2.4px), 1px)` | WORKS |  |
| `floor()` | less/functions/math-functions.md:21 | `floor(2.6px)`: ambient `2px`; `@less.` `2px`; `var(--x)` `round(down, var(--x), 1)`; exposed `round(down, var(--v, 2.6px), 1px)` | WORKS |  |
| `percentage()` | less/functions/math-functions.md:34 | `percentage(0.5)`: ambient `50%`; `@less.` `50%`; `var(--x)` `calc(var(--x) * 100%)`; exposed `calc(var(--v, 0.5) * 100%)` | WORKS |  |
| `round()` | less/functions/math-functions.md:47 | `round(1.67px, 1)`: ambient `1.7px`; `@less.` `1.7px`; `var(--x)` `calc(sign(var(--x)) * round(abs(var(--x)), 0.1))`; exposed `calc(sign(var(--v, 1.67px)) * round(abs(var(--v, 1.67px)), 0.1px))` | WORKS |  |
| `sqrt()` | less/functions/math-functions.md:68 | `sqrt(25px)`: ambient `5px`; `@less.` `5px`; `var(--x)` `sqrt(var(--x))`; exposed `calc(sqrt(var(--v, 25px) / 1px) * 1px)` | WORKS |  |
| `abs()` | less/functions/math-functions.md:101 | `abs(-25px)`: ambient `25px`; `@less.` `25px`; `var(--x)` `abs(var(--x))`; exposed `abs(var(--v, -25px))` | WORKS |  |
| `sin()` | less/functions/math-functions.md:118 | `sin(1)`: ambient `0.8414709848`; `@less.` `0.8414709848`; `var(--x)` `sin(var(--x))`; exposed `sin(var(--v, 1))` | WORKS |  |
| `asin()` | less/functions/math-functions.md:145 | `asin(.5)`: ambient `0.5235987756rad`; `@less.` `0.5235987756rad`; `var(--x)` `asin(var(--x))`; exposed `asin(var(--v, 0.5))` | WORKS |  |
| `cos()` | less/functions/math-functions.md:172 | `cos(1)`: ambient `0.5403023059`; `@less.` `0.5403023059`; `var(--x)` `cos(var(--x))`; exposed `cos(var(--v, 1))` | WORKS |  |
| `acos()` | less/functions/math-functions.md:199 | `acos(.5)`: ambient `1.0471975512rad`; `@less.` `1.0471975512rad`; `var(--x)` `acos(var(--x))`; exposed `acos(var(--v, 0.5))` | WORKS |  |
| `tan()` | less/functions/math-functions.md:226 | `tan(1)`: ambient `1.5574077247`; `@less.` `1.5574077247`; `var(--x)` `tan(var(--x))`; exposed `tan(var(--v, 1))` | WORKS |  |
| `atan()` | less/functions/math-functions.md:253 | `atan(.5)`: ambient `0.463647609rad`; `@less.` `0.463647609rad`; `var(--x)` `atan(var(--x))`; exposed `atan(var(--v, 0.5))` | WORKS |  |
| `pi()` | less/functions/math-functions.md:280 | `pi()`: ambient `3.1415926536`; `@less.` `3.1415926536`; `var(--x)` `n/a`; exposed `n/a` | WORKS |  |
| `pow()` | less/functions/math-functions.md:301 | `pow(5px, 2)`: ambient `25px`; `@less.` `25px`; `var(--x)` `pow(var(--x), 2)`; exposed `calc(pow(var(--v, 5px) / 1px, 2) * 1px)` | WORKS |  |
| `mod()` | less/functions/math-functions.md:334 | `mod(11px, 6px)`: ambient `5px`; `@less.` `5px`; `var(--x)` `rem(var(--x), 6px)`; exposed `rem(var(--v, 11px), 6px)` | WORKS |  |
| `min()` | less/functions/math-functions.md:363 | `min(5px, 10px)`: ambient `5px`; `@less.` `5px`; `var(--x)` `min(var(--x), 10px)`; exposed `min(var(--v, 5px), 10px)` | WORKS |  |
| `max()` | less/functions/math-functions.md:380 | `max(5px, 10px)`: ambient `10px`; `@less.` `10px`; `var(--x)` `max(var(--x), 10px)`; exposed `max(var(--v, 5px), 10px)` | WORKS |  |
| `length()` | less/functions/list-functions.md:8 | `length(1px solid red)`: ambient `3`; `@less.` `3`; `var(--x)` `1`; exposed `var(--v-length, 3)` | WORKS |  |
| `extract()` | less/functions/list-functions.md:32 | `extract(8px dotted red, 2)`: ambient `dotted`; `@less.` `dotted`; `var(--x)` `extract(var(--x), 2)`; exposed `var(--v-extract, dotted)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `range()` | less/functions/list-functions.md:56 | `range(4)`: ambient `1 2 3 4`; `@less.` `1 2 3 4`; `var(--x)` `range(var(--x))`; exposed `var(--v-range, 1 2 3 4)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `escape()` | less/functions/string-functions.md:8 | `escape('a=1')`: ambient `a%3D1`; `@less.` `a%3D1`; `var(--x)` `var%28--x%29`; exposed `var(--v-escape, a%3D1)` | WORKS |  |
| `e()` | less/functions/string-functions.md:34 | `e("a")`: ambient `a`; `@less.` `a`; `var(--x)` `var(--x)`; exposed `var(--v-e, a)` | WORKS |  |
| `string-format()` | less/features/modern-mode.md (as the `@less.` name of `%`) | `string-format("%d", 3px)`: ambient `"3px"`; `@less.` `"3px"`; `var(--x)` `"var(--x)"`; exposed `var(--v-string-format, "3px")` | WORKS | Ambient spelling is `%()`; there is no `@less.format`. |
| `replace()` | less/functions/string-functions.md:96 | `replace("bar-1", "1", "2")`: ambient `"bar-2"`; `@less.` `"bar-2"`; `var(--x)` `"bar-var(--x)"`; exposed `var(--v-replace, "bar-2")` | WORKS |  |
| `color()` | less/functions/misc-functions.md:8 | `color("#aaa")`: ambient `#aaa`; `@less.` `#aaa`; `var(--x)` `color(var(--x))`; exposed `var(--v-color, #aaa)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `image-size()` | less/functions/misc-functions.md:20 | `image-size("file.png")`: ambient `10px 20px`; `@less.` `10px 20px`; `var(--x)` `image-size(var(--x))`; exposed `var(--v-image-size, 10px 20px)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `image-width()` | less/functions/misc-functions.md:36 | `image-width("file.png")`: ambient `10px`; `@less.` `10px`; `var(--x)` `image-width(var(--x))`; exposed `var(--v-image-width, 10px)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `image-height()` | less/functions/misc-functions.md:52 | `image-height("file.png")`: ambient `20px`; `@less.` `20px`; `var(--x)` `image-height(var(--x))`; exposed `var(--v-image-height, 20px)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `convert()` | less/functions/misc-functions.md:68 | `convert(9s, ms)`: ambient `9000ms`; `@less.` `9000ms`; `var(--x)` `calc(var(--x))`; exposed `calc(var(--v, 9s))` | WORKS |  |
| `data-uri()` | less/functions/misc-functions.md:105 | `data-uri('image.svg')`: ambient `url("data:image/svg+xml,%3Csvg%3E%3Ccircle%20r%3D%229%22%2F%3E%3C%2Fsvg%3E")`; `@less.` `url("data:image/svg+xml,%3Csvg%3E%3Ccircle%20r%3D%229%22%2F%3E%3C%2Fsvg%3E")`; `var(--x)` `url("var(--x)")`; exposed `var(--v-data-uri, url("data:image/svg+xml,%3Csvg%3E%3Ccircle%20r%3D%229%22%2F%3E%3C%2Fsvg%3E"))` | WORKS | Over `var()` it silently writes `url("var(--x)")`; nobody would write that input. |
| `unit()` | less/functions/misc-functions.md:264 | `unit(5px, em)`: ambient `5em`; `@less.` `5em`; `var(--x)` `calc(var(--x) * 1em)`; exposed `calc(var(--v, 5px) / 1px * 1em)` | WORKS |  |
| `get-unit()` | less/functions/misc-functions.md:284 | `get-unit(5px)`: ambient `px`; `@less.` `px`; `var(--x)` `get-unit(var(--x))`; exposed `var(--v-get-unit, px)` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `svg-gradient()` | less/functions/misc-functions.md:303 | `svg-gradient(to right, red, blue)`: ambient `url('data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%201%201%22%3E%3ClinearGra`; `@less.` `url('data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%201%201%22%3E%3ClinearGra`; `var(--x)` `svg-gradient(to right, var(--x), blue)`; exposed `var(--v-svg-gradient, url('data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%201` | WORKS | Over `var()`: written back as the call in a legacy file, an error through `@less.`; both are ruled (2026-10-16; J1). |
| `isnumber()` | less/functions/type-functions.md:8 | `isnumber(5px)`: ambient `true`; `@less.` `true`; `var(--x)` `false`; exposed `var(--v-isnumber, true)` | WORKS |  |
| `isstring()` | less/functions/type-functions.md:30 | `isstring("a")`: ambient `true`; `@less.` `true`; `var(--x)` `false`; exposed `var(--v-isstring, true)` | WORKS |  |
| `iscolor()` | less/functions/type-functions.md:52 | `iscolor(red)`: ambient `true`; `@less.` `true`; `var(--x)` `false`; exposed `var(--v-iscolor, true)` | WORKS |  |
| `iskeyword()` | less/functions/type-functions.md:74 | `iskeyword(a)`: ambient `true`; `@less.` `true`; `var(--x)` `true`; exposed `var(--v-iskeyword, true)` | WORKS |  |
| `isurl()` | less/functions/type-functions.md:96 | `isurl(url(a))`: ambient `true`; `@less.` `true`; `var(--x)` `false`; exposed `var(--v-isurl, true)` | WORKS |  |
| `ispixel()` | less/functions/type-functions.md:118 | `ispixel(5px)`: ambient `true`; `@less.` `true`; `var(--x)` `false`; exposed `var(--v-ispixel, true)` | WORKS |  |
| `isem()` | less/functions/type-functions.md:140 | `isem(5em)`: ambient `true`; `@less.` `true`; `var(--x)` `false`; exposed `var(--v-isem, true)` | WORKS |  |
| `ispercentage()` | less/functions/type-functions.md:162 | `ispercentage(5%)`: ambient `true`; `@less.` `true`; `var(--x)` `false`; exposed `var(--v-ispercentage, true)` | WORKS |  |
| `isunit()` | less/functions/type-functions.md:184 | `isunit(5px, px)`: ambient `true`; `@less.` `true`; `var(--x)` `false`; exposed `var(--v-isunit, true)` | WORKS |  |
| `isruleset()` | less/functions/type-functions.md:209 | `isruleset(red)`: ambient `false`; `@less.` `false`; `var(--x)` `false`; exposed `false` | WORKS |  |
| `isdefined()` | less/functions/type-functions.md:236 | `isdefined(@d)`: ambient `true`; `@less.` `true`; `var(--x)` `true`; exposed `true` | WORKS |  |
| `if()` | less/functions/logical-functions.md:8 | `if((1 > 0), 1px, 2px)`: ambient `1px`; `@less.` `1px`; `var(--x)` `var(--x)`; exposed `var(--v, 1px)` | WORKS |  |
| `boolean()` | less/functions/logical-functions.md:50 | `boolean((1 > 0))`: ambient `true`; `@less.` `true`; `var(--x)` `false`; exposed `ERR Exposed variable read outside a CSS value: @v is exposed, so a CSS value that reads it becomes var(--v, …); here it is read ou` | WORKS | Exposed variable in the condition errors: already known. |
| `selector()` | less/features/variables.md:76 | `selector(.a)`: ambient `.a`; `@less.` `ERR Unexpected Less input after a complete stylesheet.: The parser consumed a complete Less stylesheet before this token, so the r`; `var(--x)` `ERR selector() takes a selector list.: In a value, selector() captures a selector list, the argument :is() takes, and this argumen`; exposed `ERR Name not found: "selector" is undefined in "@less".` | WORKS | Syntax, not a function, so not under `@less.` (P49). |
| `each()` | less/functions/list-functions.md | see section 3 | WORKS | |
| `default()` | less/functions/misc-functions.md | in mixin guards, legacy and modern | WORKS | On a namespace: L23. |
| `range()`, 2 and 3 arguments | less/functions/list-functions.md | page examples | WORKS | |

## 5. Pages whose shown output is stale (engine follows a ruling)

`F/extend.md` 278, 313-350, 408, 431, 521 · `F/detached-rulesets.md` 79, 198 (error text) · `F/nested.md` 18, 52 · `F/parent-selectors.md` 70-90 (L11), 150, 196, 223 · `F/variables.md` 208 · `F/plugins.md` `pi` digits, and 138 (says it errors; it does not when the value is unused) · `F/overview.md` 178, 194 · `less/functions/math-functions.md` digits and the `asin(2)`, `acos(2)`, `pow(-25, .5)`, `mod(0cm, 0px)` examples (`NaN` now kept as the call, DD:186 V7) · `less/functions/color-operations.md` `mix`/`tint`/`shade` with translucent colours (owner 2026-11-01: `mix` is `color-mix(in srgb)`), greyscale, `spin` "don't do this" · `less/functions/color-channel.md` `luma`/`luminance` rounding · `less/functions/misc-functions.md` `default()` colours, `svg-gradient` markup.

## 6. Coverage

Covered, every `less` block extracted and run: `less/features/` comments, compose, css-guards, detached-rulesets, expose, extend, imports, maps, merge, mixin-guards, mixin-loops, mixins, mixins-aliasing, mixins-as-functions, mixins-parametric, modern-mode, nested, overview, parent-selectors, plugins, scope, strictmath, use, variables; `less/functions/` color-blending, color-channel, color-definition, color-operations, list-functions, logical-functions, math-functions, misc-functions, string-functions, type-functions; shared `14-modules-and-imports.mdx` (Less blocks) and `15-selector-capture.mdx`.

Not covered:
- Remote `@import` with an allow list (no network in the rig); only checked that remote URLs are left as written.
- `F/plugins.md` pre-loaded plugins and the plugin options API beyond functions.
- `color-blending.md` results: all 81 ran, but the page shows swatches, so there was no output to compare.
- Whether a browser computes the printed CSS forms (relative colour, `color-mix()`) to the same value; I judged them by reading.
- `.jess` and `.scss` blocks on the shared pages; importing `.scss` or `.jess` from `.less` needs a plugin the rig does not have.
