# R8 — Browser runtime: exposed variables → `var()` + a tree-shaken JS module

> DESIGN SPEC. Ledger row **A4** owns the rulings; this doc owns the plan and
> the slice contracts. The runtime-module output shares R7.4's per-kind emit
> refactor ([R7-dialects-endgame.md](R7-dialects-endgame.md) §R7.4) and R7.3's
> class-name scoping (§R7.3).

## Goal (owner, 2026-11-01, verbatim)

> *"root-level variables get marked with `@export` / `@-export`."*
> *"Every value that uses this variable or relies on it would instead get
> var(--generated-something, [value-at-compile]). So this would require
> dependency tracking of all the functions / transforms that happen."*
> *"all functions / transforms would be identified to be placed in a JS bundle,
> tree shaken."*
> *"Compiling in Vite / Rollup and whatnot would therefore produce .css and a
> .js tiny bundle module with an API."*

## Owner rulings, 2026-11-01

| # | Ruling | Verbatim |
| --- | --- | --- |
| R8-1 | An exposed variable nothing reads is a no-op, not an error. The error is for a read a `var()` cannot replace. | *"Never used is a no-op, why does it matter? i don't see any need for an error"* |
| R8-2 | A calculation CSS can express natively is written as CSS with no JS (`calc(var(--w, 10px) * 2)`, `var(--brand, red)`). | *"Yes, absolutely, if we can express a calculation CSS-natively without bundling JS, this is idea[l]."* |
| R8-3 | `@expose` is a modern-mode trigger (P36), as `@use` and `@compose` are. | *"yes, any 'modern' at-rules should turn off functions from being callable ambiently"*, *"i mean modern Less at-rules"* |
| R8-4 | Jess 1.x module syntax is a source of ideas, not a compatibility target. | *"not sure any? you can source it for good ideas if they exist but the 2.x syntax has changed drastically"* |
| R8-5 | Values derived from an exposed variable re-evaluate at runtime: dependency tracking through functions, not passthrough-only. | the goal statement above |

## Owner rulings, 2026-11-02 (ledger A20)

| # | Ruling | Verbatim |
| --- | --- | --- |
| R8-6 | "Top level" means not inside a selector or other sub-frame: an `@expose` at the top level of an `@import`ed or `@compose`d file exposes. | *"By “root” I meant “not defined in a selector” or other sub frame. My feeling is that if it’s an import or compose, it can be exported. But I’m willing to be persuaded if you think it should be explicit somehow?"* |
| R8-7 | The entry can expose a variable an imported file declares (`@import "tokens.less"; @expose brand;`). | *"Yes, export it"* |
| R8-8 | The statement is `@expose` (`@-expose`). Less has no `@export`; `.jess` `@-export` stays the `@forward`-style re-export (A4). | *"Yeah I think expose is the most no-brainer"* |
| R8-9 | `@expose @brand: red;` is an error whose fix shows the name-list form. | *"It’s an error, although you can hint what it should be. It’s not “old syntax”"* |
| R8-10 | An `@expose` in a `(reference)`-imported file does nothing, with no message. | owner picked the option “Ignore it silently” (2026-11-02) |
| R8-11 | The runtime keys an exposed variable by its name with dash-case turned to camelCase, letter case otherwise kept; two names with one key, or two bindings exposed under one name, are an error naming both sites. | *"exports, like our CSS module’s implementation, should turn dash-case into lowerCamelCase… so that should flag conflicts"*, then *"we don't force lowerCamelCase --- i was just talking about dash-case conversion"*; owner picked the option “Error naming both” (2026-11-02) |
| R8-12 | Two `@compose`d libraries that expose one name, and two files that each declare and expose one name (two `@import`ed files, or an importer and a file it imports), are an error naming both sites. | asked of each case, 2026-11-02: *"error"* |

## Owner ruling, 2026-11-12 (colour names)

| # | Ruling | Verbatim |
| --- | --- | --- |
| R8-13 | A colour name given to `vars()` reaches a computed value only when names are on. The name table ships only when the stylesheet's own value for an export that a computed value reads as a colour is a name, or when the plugin option `colorNames: true` is set. Otherwise `vars()` takes a hex colour for such an export, and a name throws a `TypeError` naming the export and the option. | *"Yes, gate it"*, to the proposal in the stage-4 value-walker design (§2.5, option ii) |

As built: the compile lists each colour export (`ExportRuntimeData.colors`,
defined below). The generated module passes that list
to `valuesBy` unless names are on, and `vars()` throws on a given
value there with a bare word in any item, which needs no name table. That
covers `none` and `currentcolor` too, which the runtime cannot tell from a name
without the table; function text (`oklch(…)`, `var(…)`) falls through to the
reader's own error. An `rgb()` or `hsl()` is refused by the check too, except on a page whose
stylesheet itself gives an exposed variable it reads as one: there the module
picks the reader's `…OrCall` form, which reads both (0.9 KB more), in the two forms CSS
has: all commas, or spaces and a `/` before the alpha (`color-call.ts`). The message:
`` `brand` received `blue`, which is not a hex colour; set `colorNames: true` in the Jess plugin options to accept colour names. ``
Pinned in `packages/vite-plugin-jess/test/index.test.ts`.

The binder still reads a colour name passed to a parameter checked as a
colour as that colour, but takes the reading from the call's context
(`FnCtx.colorName`): the compile passes `coerceNamedColorKeyword`, so compiled
output is unchanged, and the browser runtime passes none. The runtime's own
value reader is the one the generated module picks (`valuesBy`'s first argument):
`readHex` when no recipe holds text and every export a recipe reads goes
straight to a parameter checked as a colour (`ExportRuntimeData.direct`) and
has a hex as its compile-time CSS; an export passed through another function
may be a list (`luma(extract(@list, 1))`), so that page keeps a text reader; otherwise `readNamed`, with the table,
when names are on, and `readUnnamed`. `readHex` reads one hex colour and no
other text, so such a page bundles no text splitter and no literal reader
(`lightness(@brand)`: 11,115 B, from 14,571 B). So the table reaches
the bundle only when names are on, or when a function's own body reads names
(`iscolor`).

As built, names are on when `colorNames: true` is set, or when the compile's
`ExportRuntimeData.names` is set (`readsNames` in `exposed-declare.ts`). It is set
in two cases:
- a colour export's own value is a name (the ruling). The compile records this
  from the value itself (`ExportRuntimeData.ownNames`), not from its CSS text,
  so `@brand: rgb(0 0 255)` keeps the check. Only this case turns the check off;
- a recipe's own argument spells a name that the compile does not read as a
  colour: one passed to a parameter not checked as a colour, or one inside a
  list. The stylesheet writes that name itself, so the runtime reads it as the
  compile does.

A colour export is one whose compile-time value holds a colour and that reaches
a parameter checked as a colour, directly or through another function
(`luma(extract(@list, 1))` with `@list: #f00 #00f`). Each takes the hex check.
An export no colour parameter reads (`length(@c)`) is none, whatever its value,
so its value does not turn names on either.
**Resolved** (owner, 2026-11-13), asked "Should a colour export that reaches a
colour function via extract() accept colour names in vars()?", with the
recommendation to gate it too: *"I agree with the reco"*. An export whose value
holds no colour takes no check and does not turn names on.

A colour name a recipe's own argument writes for a parameter checked as a
colour (`gray` in `lightness(multiply(@brand, gray))`) is known when the
stylesheet compiles, so the compile reads it as that colour there and does not
set `names` for it (orchestrator ruling, 2026-11-13). The recipe carries the
name and its channels (`ExportColor`), and the runtime builds the colour from
them as the compile's binder builds it from the name.

Pinned in `packages/jess/test/less-expose-variables.test.ts` and
`packages/jess/test/export-runtime.test.ts`.

Split off on 2026-11-01 as its own task: built-in functions that have a CSS
counterpart are represented internally as that counterpart (`darken()` as
relative color syntax), resolved when inputs are known and written as CSS when
not. The runtime uses that task's per-function classification (CSS-expressible
or needs JS) to decide what ships in the bundle.

## How an exposed variable is followed

One system follows it (owner 2026-12-24, on the two there were: *"ZERO special
cases. this should be one depencency tracking system, the difference is that some
values only have one dependency"*). It has four parts, all in
`packages/core/src/ast/exposed.ts`:

- **The table.** Beside each value that depends on an exposed variable the compile
  keeps how it was made (`Made`): the step (a read, a call, math, text, an `if()`'s
  pick), the values it was made from, and how to run the step again over others. The
  value itself is the plain compile-time one, so everything that reads it (a
  function, a comparison, a mixin) works as with nothing exposed.
- **`combine`**, the one way a value is made from others. It runs the step, and
  records it when a part depends on an exposed variable. `respell` is `combine` of
  one part, `read` records a read of a variable, and `choose` the pick of an `if()`.
  A stylesheet that exposes nothing pays one check.
- **`written`**, the one writer, for a property's value. A read is
  `var(--name, value)`. A step CSS has a value for is that step run again over what
  its parts are written as (`calc()`, a function's CSS form). Any other step is
  `var(--generated, value)`, and the page runs it.
- **`refuse`**, the one error, `eval/expose-not-a-value`, at the read, where
  something other than a property's value is made from an exposed variable.

`exposed-page.ts` turns a step into what the page runs (`pageOf`, `recipeOf`): the
functions the compile ran, over the exposed variables, in the same order. So a
variable built from another (`@link: @brand`), an `if()`, text, math and an author's
own function need nothing of their own. `exposed-test.ts` writes what is still open
in an `if()`'s condition, `exposed-units.ts` keeps the unit each read's CSS takes, and
`exposed-declare.ts` says which variables are exposed.
`packages/rollup-plugin-jess/src/page-code.ts` writes the steps as JavaScript.

The proof is `packages/rollup-plugin-jess/test/random-sheets.test.ts`: it writes
random stylesheets, calls `set()`, and compares each declaration of the page with a
compile of the same values.

## Slices

1. **`@expose` → `var()` for reads in CSS values (Less).** Built; contract below.
2. **Dependency tracking.** Built; contract below. A value an imported function
   computes from an exposed variable writes a generated custom property, and the compile
   returns how the runtime computes it. Mixin arguments carry an exposed variable.
3. **Runtime module.** Built; contract below. `@jesscss/fns/runtime`:
   `vars()`/`set()` over the recipes slice 2 returns, calling the functions
   they name. It recomputes values and never re-serializes CSS, so it does not
   need the R7.4 per-kind emit split (rulings below).
4. **Bundler output.** Built; contract below. `rollup-plugin-jess` / Vite
   emit the `.css` plus the `.js` module when a file has an `@expose`.
5. **Class-name scoping (R7.3).** Not built in Jess (R7 O-CSSM-1): a `.module.*`
   stylesheet uses the bundler's CSS Modules (slice 4 contract).

## Slice 1 contract (as built)

- **Syntax.** `.less`: `@expose brand;` and `@-expose brand, gap;`
  (case-insensitive): bare names, comma-separated, of variables declared as
  usual (`@brand: #c00;`). The `@` starts a read, so it is not part of the
  name (owner 2026-11-02: *"the at is less part of the variable and more like
  an expression start. So I think @export brand or @export brand, gap; is what
  I would want"*). It parses in any body (P45); the AST is a `VariableExpose`
  statement holding the names (`nodes.ts`).
- **`.jess`.** The `.jess` spelling is `@-expose brand, gap;`, with the dash
  (A1; owner 2026-11-17: *".jess should have `@-expose`, whilst .less has
  `@expose` / `@-expose`"*), naming variables declared as `$brand: #c00;`
  without their `$` (orchestrator ruling 2026-11-17, applying A20): the `$`
  starts a read, as Less's `@` does, so `.less → .jess` renames only the
  keyword (`emit-jess.ts`). A bare `@expose` in `.jess` is a generic unknown
  at-rule. It parses in any body; the declaration form
  (`@-expose $brand: red;`) and other shapes raise the same
  `parse/expose-declaration` and `parse/malformed-expose` as Less, spelled for
  `.jess` (`ExposeDeclarationError` / `MalformedExposeError` in
  `@jesscss/core/diagnostics`, one class for both dialects). Evaluation is
  shared: the name is the binding the scoped store holds at the top level (the
  last top-level declaration), and a live `$brand` read of that declaration is
  an exposed read. Pinned in
  `packages/syntax/jess/jess-parser/test/expose-statement.test.ts` and
  `packages/jess/test/jess-expose-variables.test.ts`, which checks that a
  converted stylesheet and one written with live reads compile to the CSS and
  runtime of the Less stylesheet.
  **A read refers to the variable (ledger A22, owner 2026-11-19).** A read of an
  exposed variable reads the variable, not the value it holds where the read is
  written, so every read that reaches it is `var(--name, <the value this read
  sees>)`. A live read written before a later top-level declaration
  (`$brand: red; .a { color: $brand; } $brand: blue; @-expose brand;`) is
  `var(--brand, red)`; one after a reassignment of it (`$brand := blue;` or
  `::=`, at the top level or in a body) is `var(--brand, blue)`; a computed read
  takes the same route, its generated property's fallback computed from the
  value it sees. A Less `@brand` read and a converted `$^brand` read see the
  last declaration, so their fallback is its value. `set()` / `vars()` set the
  variable's value, which every read follows, and the runtime's default for it
  is its final value (`exportFinals`). Without `set()`, the CSS is what
  the stylesheet compiles to without the expose, apart from the stand-ins
  above (the `var()`, and the `calc()` around one in math or for a
  percentage's ratio, which holds the ratio each read sees). The model is an
  exported JavaScript `let`: one variable, assigned any number of times. An
  assignment of the variable is one made in the frame its `@expose` binds in,
  whatever writes it there (`exposed-declare.ts` `writeCell` and
  `writeReassign`, called from `serialize.ts` `activateVariableDeclaration`); a
  nested `$brand: blue;` declares a new variable, which stays its own value. A
  read inside the variable's own value (`$size := $($size * 2)`) computes that
  value and stays plain (`excluding`). A second assignment in the same file
  warns `eval/expose-reassigned`, once per variable, at that assignment; an
  importer's override of a variable a file it imports declares does not
  (orchestrator 2026-11-19).
  The statement carries its dialect's spelling (`VariableExpose.spelling`), so
  `eval/expose-not-declared`, `eval/expose-not-top-level`,
  `eval/expose-conflict` and `eval/expose-key-conflict` name `@-expose` and
  `$brand` in a `.jess` file; a conflict names each statement in its own
  file's spelling.
- **Top level, of any file (R8-6).** An `@expose` exposes when it is
  activated in a frame with no parent: the rendered document's root, which a
  top-level `@import` splices into, or a
  `@compose`d module's own frame. One in a frame with a parent (a ruleset,
  at-rule, mixin, detached-ruleset or loop body, or a file imported into one)
  raises `eval/expose-not-top-level`.
- **Which binding is the exposed variable (R8-7).** Each name is the binding a read in
  that frame resolves to: declared there, by a file imported there (the last
  declaration wins, so the importer's override of an imported exposed
  variable is the one exposed) or by a mixin called there. A name nothing there declares raises
  `eval/expose-not-declared`, located at the name. A binding is its value in the
  frame it was bound in, so a nested shadow, or another call of the mixin, is not
  the exposed variable. A composed module's exposed variable is read as its member (`@tokens.brand`).
- **When it binds.** The names resolve once the frame is complete: at the first
  read of one of them, or at the end of the render (`exposed-declare.ts`
  `declareExpose`, `settle`). The render activates the root's `@expose`s before
  it starts and the import planner a top-level file's, so a read written before
  the `@expose` or the `@import` is an exposed variable read too.
- **`(reference)` imports** (owner 2026-11-02): an `@expose` in a
  `(reference)`-imported file does nothing, with no message. The importer can
  still expose that file's variables by naming them in its own `@expose`.
- **Value reads.** A read in a property's value writes
  `var(--name, <compile-time value bytes>)`, the same `FunctionCall` an
  author writes. So it is kept in `calc()`, `color-mix()`, `rgb(from …)` and any call
  written as-is. A lone `@{name}` is such a read, in a custom property too.
- **Other reads.** What is not a property's value cannot follow an exposed variable, so a
  value there that depends on one raises `eval/expose-not-a-value`: a selector, a
  property's name, an at-rule's prelude, the path of an `@import`, a guard, an `if()`
  that picks a `{ … }` block, a descriptor and what a loop goes over. The error is at
  the read, whichever variable, argument or text it came through.
  `isdefined()` is not a read, in a value or in a guard: it asks whether the
  name is bound and never evaluates it.
- **Cost.** A document with no exposed variable pays one check (an `undefined`
  `runtime`) per variable lookup.

## Slice 2 contract (as built)

- **Mixin arguments.** An argument is its value with how it was made, so a parameter
  follows the exposed variable as the argument would: alone, in a list
  (`.m(@w 2px)` → `margin: var(--w, 8px) 2px`), as a default (`.m(@c: @brand)`) or in a
  rest. A guard, selector or other non-value read of the parameter raises
  `eval/expose-not-a-value` as a direct read does.
- **Computed functions (ladder rung 4).** A call of an imported function
  (`@less.lightness(@brand)`) with an argument that depends on an exposed variable
  computes on the compile-time value and writes `var(--<name>-<function>-<keys>, <result>)`:
  `var(--brand-lightness-gg8qx-13wg, 40%)`. The fallback is the value the call has with nothing
  exposed. What the page runs is recorded: an exposed variable, an argument's
  compile-time CSS, or `{ fn: { module, name }, args }` naming the module the
  stylesheet imports and the function it calls. Text built from an
  exposed variable is `{ join, quote? }`, its parts in order.
  Math inside what the page computes, and a list the page makes again,
  are calls of `@jesscss/fns/runtime`'s own small functions (`plus`, `spaced`, …;
  `page-math.ts`). The generated `var()` keeps working in `calc()` and in a call written as-is.
- **An author's JavaScript function** (owner 2026-12-24: *"the function would be part
  of the bundle... so a set() would pass through it again just like during compile"*)
  is a call like any other. The generated module imports the file the compile loaded. The
  compile and the page make its arguments, and read its result, with one module,
  `@jesscss/plugin-less-compat`'s `convert.ts` (the page's entry is
  `@jesscss/plugin-less-compat/page`), split by kind of value (a length, a colour, a
  string, …): a page takes the kinds the stylesheet gives its functions, and another kind given to
  `set()` throws. A result may be of any kind the recipe says it reads. An async function
  is `eval/expose-not-a-value` at the read, and a script that imports a module only Node or Deno has
  (`node:*`, `npm:`, `jsr:`) is a build error naming the script and the stylesheet, unless
  the bundler puts a browser module in its place.
- **Generated names** (owner 2026-12-24: *"each stylesheet gets a random key
  that's a hash of its relative file path... this is so its stable across
  compiles, for hot reloading and such... this key is combined with a key per var
  replacement... both of these keys can be relatively small"*). A name is
  `--<name>-<function>-<sheet>-<recipe>` (`exposed-page.ts` `derivedName`).
  The sheet's key (`context.ts` `generateId`, `Context.id`) is five characters
  hashed from the entry file's path relative to the working directory, with `/`
  separators; a file outside it keeps its `../` path, one on another Windows
  drive uses its name, and a source with no path has a fixed key. Two of 300
  stylesheets share a key with odds of about 1 in 1,300, and two packages built
  from their own roots share one when their relative paths are the same: a recipe
  that is the same in both is then one property. The recipe's key is four
  characters hashed from the recipe, so an edit elsewhere in the file renames
  nothing (an author's own function is named there by its file, relative like the
  sheet's); one recipe is one property in a stylesheet, and a key another recipe or
  an exposed variable already took is hashed again. Neither depends on the output
  mode, and the page ships no hashing.
- **`if()`** (owner 2026-12-24: *"@less.if compiles to `var(--foo,
  {compiled-value})`, and `if` gets bundled and the runtime sets `--foo`"*). A
  value-position `if()` whose condition reads an exposed variable writes
  `var(--theme-if-…, <the taken branch>)` and records `{ if }`
  (`exposed.ts` `choose`): what the page runs to decide each branch, and its
  value, which is CSS text where the `if()` is a value and a recipe where it is
  the input of a computed function. The compile knows the operator and every
  operand but the exposed one, so it reduces each condition to what is still open
  (`exposed-test.ts`), always by asking its own `evalGuard`: equality
  with a word is the spellings that `evalGuard` calls equal, with a colour also its
  names, those equal in both letter cases, and any hex of it, with a number `compareNumber`, a type check one
  predicate, and a part that reads no exposed variable its answer. Only two exposed
  variables, a list or an order between texts leave the page the whole
  comparison. A condition those answers settle leaves the taken branch and no
  recipe. A condition that is itself a
  value (`@less.boolean(@theme = dark)`, `.jess` `$($theme == dark)`) is one of
  `true` and `false`, where its own value is used: all of a computation, or an
  argument of a computed call, as it is in a call written out
  (`foo((@theme = dark))` is `foo(var(--theme-boolean-…, true))`). The
  recipe is made only when deciding the `if()` read an
  exposed variable. Then every branch and every operand is evaluated, and one that
  fails is the compile's error, at its own position. A branch keeps the
  `var()` or form it would write alone. An `if()` with no `else` writes
  `var(--x, )`; see *Nothing* in slice 3 for what the page sets. A read inside a call written
  out in an operand (`foo(@g) = foo(1px)`) is `eval/expose-not-a-value`, and so is a comparison with a function the page's reader refuses
  (`@image = url(a.png)`), and so are branches of which only some are `!important`. A CSS `if()`
  (`media()`, `style()`, `supports()`) is not decided here.
  Known gaps, where the page does not do what a compile of the same value does: a
  value the page's reader takes as a function (`rgb(…)` given to a page whose
  stylesheet writes none) raises; units that only `strict` or `preserve`
  rejects (`6em >= 10px`) are not equal rather than an error; and an escape
  is read as plain text.
- **What the page cannot compute** raises `eval/expose-not-a-value` too: a CSS
  function that reads an exposed variable, as an item of a list a function reads
  (`@a: 1px foo(@w); length(@a)`; one that reads none is an item the page carries as
  it is), a comparison with one, an exposed map read by key, an exposed list spread, a `@plugin` function, an async function, a file
  `data-uri()` or `image-size()` reads, an address a URL option rewrites, and an `if()` of whose
  branches only some are `!important`.
- **A function with a CSS form takes that form**
  (`docs/design/CSS-NATIVE-BUILTINS.md` §3.4a, rungs 2–3): an exposed variable
  in an argument the form takes prints the form over its `var()`,
  `hsl(from var(--brand, #c00) h s clamp(0, l - 10, 100))`, the browser
  recomputes it, and the function is in no recipe. Built for Less `lighten`
  `darken` `saturate` `desaturate` `spin` `greyscale` `fade` `fadein` `fadeout`,
  `mix` `tint` `shade` `average`, `contrast`, two-slot `rgb` `rgba`, and the hue, S, V
  and alpha of `hsv` `hsva`: the function runs over the `var()` (`exposed.ts` `formOf`), and an error that says CSS has no such value leaves it to the page. A weight is a form's while its value is one
  `color-mix()` holds, and a call with no form over what only the browser knows
  (`@less.mix(@a, @b, 150%)`) takes rung 4. The form or the recipe is chosen by the
  default: `@less.mix(red, blue, @w)` with `@w: 25%` prints the form. The runtime
  then takes only the default's unit for that export (slice 3, *Units*):
  `@a: 50%; @less.fade(#333, @a)` then `vars({ a: '.5' })` throws, where a compile
  with `@a: .5` reads 0.005. A value in the default's unit
  but outside the range the compile takes (`vars({ w: '150%' })`) is not checked.
  An exposed variable in parens is read as one without them.
  `rgb`, `rgba`, `hsl` and `hsla` with an exposed channel are valid CSS as written, and
  print so: `@less.rgb(@r, 0, 0)` is `rgb(var(--r, 10), 0, 0)`, and
  `@less.hsl(@h, 50%, 50%)` is `hsl(var(--h, 120), 50%, 50%)`; one exposed colour,
  `@less.rgb(@brand)`, is `var(--brand, #c00)`. A wrong exposed value fails at the
  compile, as its slot rejects it. A
  stylesheet that prints only forms adds no function: with no exposed variable it
  adds no JS at all, and with one it adds only `exposedVars` and `writeVars` from `@jesscss/patch-css`
  (measured 2026-11-11 with Vite 6: 2,195 B for the whole built module, 1,839 B minified and 1,010 B gzip, 34.7 KB minified when it bundled the recipe runner). Every other computed function takes rung 4, and so does one with
  an exposed variable in an argument its form does not take yet (`@less.darken(#c00, @a)`,
  that task's slice 5). An input of a function on rung 4 stays computed, as the
  runtime reads it: `@less.lightness(@less.darken(@brand, 10%))` is one recipe
  that runs both.
  An exposed unit the form converts prints the conversion: `@r: 2px` in
  `@less.rgb(@r, 0, 0)` is `rgb(calc(var(--r, 2px) / 1px), 0, 0)`. A call CSS reads as written over something only the browser
  knows prints so (`@less.rgb(@r, var(--x), 0)`, `@less.rgb(@c, 0, 0)` with
  `@c: var(--x)`).
  The runtime reads a recipe's fixed arguments and other exports' defaults as CSS
  literals, and a quoted string may hold parens. A colour the runtime cannot read
  beside an export takes the form, as `fade` converts its amount:
  `@less.fade(var(--x), @a)` with `@a: .25` is
  `rgb(from var(--x) r g b / calc(var(--a, 0.25) / 100))`, and with `@a: 25%`
  `rgb(from var(--x) r g b / calc(var(--a, 0.25) * 100%))` (slice 3, *Percentages*).
- **Math** is `calc()` over the `var()`, and a relative colour with one colour only the
  browser knows (V39). Of two such colours CSS has no maths, so the page computes it,
  and every step of a chain over it (`((@a - @b) + #222)`), in one property: a channel
  is clamped once, at output, and a property for the first step would clamp it there.
- **Runtime data.** `SerializeResult.runtime` and `RenderResult.runtime` (absent
  when nothing is exposed): `exports` (every exposed name), `keys` (each exposed
  name by its JavaScript key, R8-11; the generated module reads it rather than
  re-deriving the key), `defaults` (the
  compile-time value of each exposed variable a recipe reads, but one built from
  others, which is in `own` as how it is computed; as the runtime reads it:
  `emitValue`, not the output modes, so compressed CSS may spell it shorter; a colour
  written as a function, `rgb(200, 0, 0)`, as the hex it prints as, since the runtime
  reads no function, so its channels are whole bytes there), `units`
  (the unit of each export a CSS form reads, `''` for a number; slice 3, *Units*),
  `zeros` (the unit of each export declared with one; the same), `sheet` (the
  stylesheet's key) and `derived` (each generated property's recipe). JSON, so it crosses the sandbox
  route.
- **Cost.** A document with no exposed variable pays one check where a value is made
  or read.

## Slice 3 contract (as built)

- **`createVars(spec)`** (`packages/fns/src/runtime.ts`) returns the stylesheet's own
  `vars(values)`; the module writes `set` over it, and over the other stylesheets'
  (*Several stylesheets*). Values are given by
  JavaScript key (`brandColor` for `@brand-color`); a key the stylesheet does
  not expose raises. Each generated property is a JavaScript expression over the exposed
  variables' texts and values, and the names it reads (`page-code.ts`): a call of the function
  the compile ran, `call(fn, args)` where it takes checked arguments, its body directly
  where the arguments prove their kinds (DESIGN-DECISIONS-NOTES.md, "Direct body
  calls"), or JavaScript's own `and`, `or`, `not` and `?:` for an `if()`. A word's equality is a text
  test, and any other condition imports the one function of the compiler's comparison it
  needs. An operand is read only where the condition gets to it. A variable built from
  others is an expression too, run when it is not given. Page sizes:
  `docs/perf/BENCHMARKS.md` §10.
- **`vars(values)`** is pure: `--<name>` for each export given, and each
  derived property that reads one of them, computed with the function the
  compile ran on the given values and the compile-time value of every export
  not given. It is usable as a React or Vue `style` object.
- **`set(values, target)`** writes `vars(values)` on `target`'s inline style,
  `document.documentElement` by default, except that a derived property that reads
  several exports is computed from what `target` holds of each export not given,
  then from its compile-time value (`heldOn`). What it holds is its computed
  style, so inherited values count (its inline style for a detached element, which
  has no computed one), and a `%` export's ratio is read back as a percentage.
  Exports only a branch of an `if()` reads count here, as the branch's
  `var(--brand, …)` resolves on the element the property is written on; `vars()` does
  not count them. An export that is read and not given is not written, so `target`
  goes on inheriting it. A derived property already on an inner element is not
  recomputed when an outer one is set. A page with no such property never reads the
  computed style. `set` writes only a value the style does not
  already hold, read from the style itself (`writeVars` in `@jesscss/patch-css`). It writes
  at once, without per-frame batching: the browser recomputes style once per
  frame anyway, so batching gains only when the page reads layout between
  calls, and such a page passes all its values to one `set()`
  (`docs/perf/BENCHMARKS.md` §10).
- **Several stylesheets.** One `--brand` is the page's, whichever stylesheet's `set()`
  writes it, so `vars()` and `set()` of any stylesheet compute the generated
  properties of every stylesheet on the page that exposes a variable given
  (`everySheet` in `@jesscss/patch-css`). A module with a generated property adds
  itself, by the stylesheet's key, so a hot reload replaces it (`share`). What the
  variable's own property holds is the same from each, as its declaration decides it
  (*Units*, *Percentages*), never what a stylesheet does with it; one that declares it
  again with another kind of value (an importer's override) has its own. One loaded
  after a `set()` computes from what each element with an inline custom property
  holds, all but a value it refuses, which it reports; an element in a shadow tree or in no document yet is reached by the next
  `set()` on it. All is computed before any is written, so a value one refuses changes
  nothing. What is kept is each stylesheet's functions, never a value, so requests a
  server answers share nothing. A module that computes nothing is not asked, so its
  units are checked only by its own `set()`. A module asks
  `import.meta.jessAlone`, which the plugin answers in a bundle (`resolveImportMeta`):
  true where no other stylesheet of the build exposes one of its variables, and a
  minifier drops the rest, about 0.6 KB. Bundles built apart (a prebuilt library beside
  the app) each hold their own stylesheets and recompute no other's.
- **Nothing.** A generated property computed to nothing (an `if()` with no `else`, a
  function that returns `""`, `null` or `undefined`) is set to a space (`createVars`):
  an empty string would remove the property, and its fallback, the compiled value,
  would be back. A declaration that reads a space alone is invalid at computed-value
  time, which is nearest to the declaration the compile leaves out.
- **Errors.** A value refused names the variable and what was given:
  `` `name` received `Zoë`: greet() was compiled with a string in quotes here, so give one. ``
- **Values are CSS literals** (`#c00`, `8px`, `red`, lists of them). A recipe
  reads its exports with no CSS parser, so a value it reads that is written as a
  function (`hsl(…)`, `calc(…)`) raises. An export a CSS form reads must be a CSS
  `<number>` followed by its default's unit (any unit, `µm` included), with no
  trailing `.` and no list. An export that neither reads is written as given.
  `<input type="color">` gives hex.
- **What `--name` holds.** The exposed value as written, with its unit:
  `@gap: 12px` is `var(--gap, 12px)`, and `vars({ gap: '1em' })` writes
  `--gap: 1em`; a percentage is the one exception (*Percentages*). A form that needs the bare number divides by the default's unit
  in CSS (`calc(var(--a, 5px) / 1px * 1em)` for `@less.unit(@a, em)`). Owner,
  2026-11-11, on whether to keep the unit: *"what about values where you can pass in
  different units??"*, then *"ok then do it"*.
- **Units.** The compile records the unit where it writes a read (`exposed-units.ts`
  `recordUnits`): the read's own value has it, and one of no known unit takes the
  form's. A bare `0` given for an export whose declared value has a unit takes that
  unit, whatever reads it (`noteForm`, `unitZero`): `calc(0 + 10px)` is no length. What
  is computed from a value given is computed from what its property holds
  (`givenAsHeld`), as it is after the next `set()`. An export a CSS form reads takes, from JavaScript, only its default's
  unit (a number for a number): the form divides by that unit, so another one
  means something else there. `vars()` throws a `TypeError` naming the unit it
  expects (`@a: 5px` read by `@less.unit(@a, em)` refuses `2em`; `@a: .5` read by
  `@less.fade` refuses `50%`). That holds inside a larger argument too: `@a: 5px`
  in `@less.unit((@a * 2), em)` refuses `2em`. An export whose default has no
  known unit (`@a: var(--y)`) takes the unit the form's slot reads it in, written
  as it is: the unit the form divides it by, `@less.fade(#c00, @a)` being
  `calc(var(--a, var(--y)) / 100%)`, so `vars()` takes only a percentage, `50%` as
  `--a: 50%` (owner, on a bare `var()` in a fade amount: *"Keep short form"*); a
  number where the form does math on it undivided, `@less.spin(#c00, @a)` being
  `calc(h + var(--a, var(--y)))`, so `10%` is refused; a number in a CSS math
  function that reads numbers (`@less.sqrt(@a)` is `sqrt(var(--a, var(--y)))`, and
  `pow`, `exp`, `log`, `asin`, `acos`, `atan` the same); and in one whose arguments
  share a type, the unit of the argument that knows one (`@less.min(@a, 5px)` and
  `@less.mod(@a, 3px)`, `rem(var(--a, var(--y)), 3px)`, take only `px`). Two slots
  that read one such export in two units (a `fade` amount and a `spin` angle, or
  a `sqrt`) have no value that satisfies both, and the compile fails with
  `eval/expose-unit-conflict` naming the export, both functions and both units. The compile records the
  unit in `units`; an export read only as written, or only by recipes, has none
  and takes any CSS literal. A `%` export takes only a percentage, however it is
  read or not read: a bare `50` could mean `50%` or `5000%`.
  The rule is by unit, not by dimension: an angle export `tan` reads as a form
  takes only its default's angle unit, though CSS would read `1rad` and `.25turn`
  alike. Measured in Chrome 156: over `/ 1px`, `--a: 50px` is right on `height`,
  `top`, `blur()`, `z-index` and `opacity`, and `--a: 2em` gives 32, `10vw` 102.
- **Percentages.** A `%` export is held as its ratio: `@a: 50%` is `--a: 0.5`,
  its fallback `0.5` too, and every read multiplies it back. One read as values
  of more than one kind (`$r: 10%;` then `$r := 5px;`, ledger A22) is no ratio: it
  holds each value as written (`var(--r, 10%)`, `var(--r, 5px)`). Which reads see
  which value is known only once the stylesheet is compiled, so a compile that read
  one both ways compiles once more holding it as written, keeping the first run's
  warnings (`mixedReads`, `serialize.ts` `serializeHolding`). A plain read is
  `calc(var(--a, 0.5) * 100%)`; a form reads the number, `@less.unit(@a, px)` being
  `calc(var(--a, 0.5) * 100 * 1px)` and `@less.darken(#c00, @a)`
  `hsl(from #c00 h s clamp(0, l - var(--a, 0.5) * 100, 100))`. The compile folds
  `(var(--a, 0.5) * 100%) / 1%` to `var(--a, 0.5) * 100` through any product of plain
  numbers around the read, and through a sum whose every term is a percentage or
  such a read (`(@a + 1%)` over `1%` is `var(--a, 0.5) * 100 + 1`), in a form, in a
  form's own math and in an operation (`overPercent`,
  `packages/core/src/ast/value-operate.ts`), so no form divides a percentage; a
  form over a sum with a term that does not fold has none, and an export read
  inside a larger argument is then an error. So is a sum of two units
  (`@less.unit((@a + 1px), px)`), which the known value does not compute either. A
  `calc()` an author wrote is CSS, not a Less calculation, and is not folded: the
  output means the same whether Jess or the browser computes it, and the known
  value keeps `calc(50% / 1%)`, so `calc(@a / 1%)` is
  `calc(var(--a, 0.5) * 100% / 1%)` (both `auto` on `z-index`, Chrome 156). Whether an export is a ratio is
  decided by its compile-time value alone, never by what reads it (`noteForm`,
  `packages/core/src/ast/exposed-units.ts`; `exportFinals` evaluates one nothing read): every exposed export whose value is a
  percentage is one, read by a form, as written, only by a recipe or not at all,
  and `ratios` in the runtime data lists it. An export that is another one's read
  is the same type: `@b: @a` of a `%` `@a` is a ratio too, its fallback that one's
  ratio, `calc(var(--b, var(--a, 0.25)) * 100%)`. `vars({ a: '50%' })` writes
  `--a: 0.5`, spelled by the compile's output number policy (`formatNumber`, in
  `@jesscss/patch-css` beside `ratioOf` and re-exported by core), so
  `vars({ a: '33.333333333333%' })` writes the fallback's `0.3333333333`; CSS that sets a `%` export itself writes the ratio (`--a: .3`), as
  `--a: 30%` would read as `3000%`. An export of any other unit is held as written.
  Owner, 2026-11-11, on a percentage a form turns into a length or a number: *"right,
  it can be represented by a float"*, then *"but even then, if we're parsing units at
  runtime, we could easily parse/convert % as supported for those as well"*. Why a
  ratio, measured in Chrome 156: a percentage resolves against the property before a
  division reads it, so `(var(--a) / 1%) * 1px` with `--a: 50%` is `0px` on `height`
  in a box of no height, and `var(--a) / 1%` is `auto` on `z-index`. The ratio,
  with `--a: .5` and with the fallback alone, measured in Chrome 156.0.8078.75:
  `calc(var(--a, .5) * 100%)` is `100px` on `height` in a 200px box and `200px` on
  `width` in a 400px box, as `50%`, and `0px` in a box of no height, as `50%`; in an
  `hsl()` channel, legacy or modern, it is `rgb(64, 191, 64)`, as `50%`;
  `calc(var(--a, .5) * 100 * 1px)` is `50px` on `height` in a box of no height, and
  `calc(var(--a, .5) * 100)` `50` on `z-index`
  (`packages/jess/test/export-runtime.test.ts` pins each printed form).
- **The runtime writes what a compile writes**: for a value `v`, a derived
  property equals the bytes a compile with `@brand: v` writes
  (`packages/jess/test/export-runtime.test.ts`).
- **Modules.** The compiler writes each recipe's module as the runtime module
  imports it: a plugin's private path through its new `packageModule` hook
  (`#less` → `@jesscss/fns/less/runtime`, `ProvidedModules.packageOf`); a package
  spelling as written; an author's own script as the file the compile loaded
  (`packages/compiler/src/runtime-modules.ts`).

## Slice 4 contract (as built)

- **`rollup-plugin-jess`** compiles `.jess` and `.less` imports
  (`renderToResult`); one plugin serves Rollup and Vite (`enforce: 'pre'`).
  **`vite-plugin-jess`** is that plugin under Vite's name and `Plugin` type,
  so there is one implementation.
- **CSS Modules.** Under Vite, a `.module.*` stylesheet's CSS has the id
  `<file>.module.css`, so Vite's CSS Modules scope it after Jess
  has evaluated it (`&__el` is scoped as the name it builds). The module
  re-exports Vite's class map as its default export and each class as a named
  export, as `import styles from './x.module.css'` does; `vars`/`set` are
  unchanged, so a class named `.vars` or `.set` is read from the default
  export. Under plain Rollup the CSS is emitted unscoped.
  The stylesheet's module is the virtual id `\0jess:<file>.js`, so no CSS
  plugin claims it.
- **CSS.** Rollup: emitted as the asset `<name>.css` (`emitCss`,
  `cssFileName`), or, for stylesheets that share a base name, their path below
  the folder that holds them all. Vite: the module imports `<file>.css`, an id beside the
  stylesheet that no file backs, so Vite injects it in dev and bundles it in a
  build, and `url()`, `@import` and `composes` in it resolve from the
  stylesheet's directory. The plugin's `handleHotUpdate` answers an edit of the
  stylesheet with that id, which Vite swaps in place. It answers with the
  stylesheet's module too, which reloads the page, when anything but the CSS in
  it changed (its importers hold its `set`), and always for a `.module.*`
  stylesheet, whose class map they hold. `<file>?inline` is the same CSS as a string. A
  `<link>` to a `.less` or `.jess` file is not served in dev.
- **Vue.** `@vitejs/plugin-vue` asks for each `<style lang="less">` as
  `App.vue?vue&type=style&index=0&lang.less`. The plugin compiles it in
  `transform`, before Vite's CSS plugin, under an id Vite reads as CSS
  (`…&lang.css?.less`), so Vue scopes it and Vite's CSS Modules read it as they
  do any style. A `scoped` or `module` style, a `src` included, compiles with
  `collapseNesting: 'native'` over any setting: Vue scopes each rule by its own
  selector, so a nested `:deep()` never matched, and `'compact'` folds
  `:deep(.a), .b` into one `:is()` that loses the scope of `.b`. The same file
  imported elsewhere is a render of its own. Vue imports a block for its CSS
  alone, or for its class map, so
  what a block exposes has no `set`: a component imports a `.less` file for that.
- **Source maps.** Rollup has none for CSS: with `output.sourceMap` the plugin
  emits the `.map` its CSS names, where it names it; a map URL outside the CSS's
  folder stays as written, and the map is beside the CSS. The CSS string a module
  exports names no map file. Vite has them in dev only
  (`css.devSourcemap`), where the plugin returns the compile's map to it.
- **Types.** `vite-plugin-jess/client` and `rollup-plugin-jess/client` declare
  `*.less` and `*.jess`. A pattern stands for every stylesheet, so keys are
  `string`.
- **Resolving the runtime.** The module's `@jesscss/patch-css` and `@jesscss/fns` imports resolve from
  the stylesheet, then from the plugin. Vite resolves bare imports itself; a
  Rollup build needs `@rollup/plugin-node-resolve`.
- **Module.** `export default` is the CSS. A stylesheet with runtime data also
  exports `vars` and `set`. With no derived value they are two exports over
  `exposedVars(spec, values, hold)` and `writeVars` in `@jesscss/patch-css`, which map
  keys, check units and write, and nothing else; a page that imports only
  `vars` drops the writer. `hold` is the least check the exports need: none when
  no CSS form reads one, `unitZero` when one has a unit, `checkUnit` when a form reads one, `holdRatio` when one is a `%`. Otherwise `vars` comes from
  `createVars(spec)` and `set` writes what it
  returns, again as two exports, so a page that imports only `vars` drops the
  writer here too. `createVars` builds on the same `exposedVars` and imports each recipe function by name from its
  module (`@jesscss/fns/less/runtime`). Imports resolve from the stylesheet, then from
  the plugin, which depends on `@jesscss/fns` and `@jesscss/patch-css`.
- **Diagnostics** go through Rollup once: errors as `this.error`, warnings as
  `this.warn`, each with its file, line and column.
- **Browser-safe functions.** `@jesscss/fns` imports the value barrel
  (`@jesscss/core/value`, which depends only on `@jesscss/patch-css`) instead of the
  `@jesscss/core` root, whose `node:fs` imports break a browser build, and
  `util/mime.ts` no longer imports `node:path`. Measured 2026-11-01 with
  Vite 6: `darken` + runtime is 60 KB minified, 17.6 KB gzip.
  Measured again 2026-11-05 with Vite 6, after `darken` became a CSS form and left
  the recipes: a stylesheet whose runtime runs a function with no form
  (`lightness(@brand)`) is 76 KB minified, 21.2 KB gzip. One whose recipe runs a form
  (`lightness(spin(@brand, 30))`) is 498 KB minified, 131.3 KB gzip, because a form
  runs on the evaluator: the runtime then ships `@jesscss/core/form`, the serializer
  included. Whether a recipe should reach a form that way, at that size, is the
  owner's call and is not decided here.
  Measured again 2026-11-05 with Vite 6, after `fade` and `hsv` became forms:
  `lightness(@brand)` is 72.2 KB minified, 20.2 KB gzip; a page of `@less.rgb(@r, 0, 0)` or
  `@less.rgba(@brand, .5)` has no function in its runtime and is 34.7 KB minified, 10.6 KB gzip; a recipe
  that runs a form, `lightness(spin(@brand, 30))` or `alpha(fade(@brand, 50%))`,
  is 501 to 502 KB minified, 133.5 KB gzip. So is `lightness(rgb(@r, 0, 0))`: `rgb()` nested inside a function with
  no CSS form runs in the recipe, and its two-slot overload is a form, so it costs
  the evaluator (503 KB minified, 133.8 KB gzip).
  After `mix` `tint` `shade` `average` and `contrast` became forms, with every form's factory
  calls marked pure: `lightness(@brand)` is 64.1 KB minified, 18.4 KB gzip; a page of
  `@less.mix(@brand, red, 25%)` or `@less.contrast(@brand)` is 34.7 KB minified, 10.7 KB gzip; a
  recipe that runs one, `@less.mix(@a, @b, 150%)`, `lightness(mix(@brand, red))` or
  `@less.contrast(@brand, #111, #eee, 50%)`, is 502 to 504 KB minified, 134.3 KB gzip.
  Measured 2026-11-11 with Vite 6, after each `@jesscss/core` source module became
  its own lib file, the node-copy table came to be built on the first copy, and the
  named colors became one string: `lightness(@brand)` is 24.3 KB minified, 10.3 KB
  gzip (33.7 KB and 12.5 KB before), 8.6 KB of it `big.js`, which it never calls.
  A page with no derived value is 300 B minified, 234 B gzip (1.7 KB before), as
  the module passes `exposedVars` only the check its exports need. A recipe that
  runs a form is unchanged, `lightness(spin(@brand, 30))` at 385 KB minified,
  124.6 KB gzip, as a form runs on the evaluator.
  Since 2026-12-24 no form runs on the evaluator on a page: a page knows every
  value it computes with, so a recipe's functions come from
  `@jesscss/fns/less/runtime`, the same functions with each form as plain
  JavaScript, generated from the same source (`known-css-forms.mjs`,
  `@jesscss/core/known-form`). `lightness(darken(@brand, 10%))` is 16.2 KB
  minified, 6.7 KB gzip, from 426 KB and 138 KB. `@jesscss/fns/sass` still runs
  its forms on the evaluator. The size goals are in
  `docs/perf/BENCHMARKS.md` §10.
- ponytail: imports of a stylesheet are not watched; only the stylesheet itself
  is. The compiler reports a render's loaded files (`loadedUrls`): watch those.

## Orchestrator rulings for slices 3–5 (2026-11-01, owner delegated: *"You do not have to wait for my permission for slices. Get all slices done"*)

- **The runtime recomputes values; it never re-serializes CSS.** The CSS is
  static with `var()` reads, so the runtime sets custom properties and the
  R7.4 per-kind emit split (O-JSM-1/2/4) is not on this path. R7.4 stays the
  plan for a runtime that patches CSS structure, which nothing here needs.
- **The functions ship as `@jesscss/fns`' own** (one definition), imported by
  name from the module the stylesheet imported. Measured 2026-11-01 with
  esbuild: `@jesscss/core/value` alone is 7.3 KB gzip; importing three Less
  functions is 26.5 KB gzip, because `@jesscss/fns` builds each dialect as one
  chunk and `@jesscss/core` has no `sideEffects: false`. Making that tree-shake
  per function is a size task of its own. (2026-11-05: `@jesscss/core` now states
  its `sideEffects`, and with esbuild one function with no form, `lightness` or
  `percentage`, is 18.3 KB gzip; one form, `lighten` or `fade`, is 117 KB gzip.
  2026-11-11: with Vite 6, `lightness` takes 0.8 KB of `@jesscss/fns`, so the
  dialect chunk already keeps only the function called.)
- **Generated names are the exposed variable's namespace.** `@expose brand` publishes
  `--brand` and reserves `--brand-*` for values derived from it; an exposed variable and a
  generated name never share a name; two stylesheets' generated names differ by the stylesheet's key (slice 2, *Generated names*). Two exposures of one name are one
  custom property, so they must resolve to one binding (an importer and the file
  it imports may both expose it); two bindings, such as a composed module's
  `@brand` and the importer's own, raise `eval/expose-conflict`, located at one
  name and naming the other's file, line and column. So do two files that each
  declare and expose the name, though an `@import` shares one top level and the
  last declaration wins (R8-12); a file that only redeclares an exposed variable,
  or only exposes one it imports, does not clash. The JavaScript runtime keys
  an exposed variable by its name with dash-case turned to camelCase, letter case
  otherwise kept (`exposed-declare.ts` `exportKey`: `Brand` stays `Brand`), so two
  names with one key (`brand-color`, `brandColor`) raise
  `eval/expose-key-conflict`, naming both. An exposed variable name
  is the author's, so it has no key. An authored custom property in
  that namespace (`--brand-lightness-gg8qx-13wg: 1%`) is the author's own write and is not
  detected, as two authored writes of one custom property are not.
- **Module shape:** `export const vars`, `export const set`, and a default
  export of the scoped class map once slice 5 exists (R8 API direction below).

## Open — needs the owner

- **One exposed variable holding values of different kinds** (A22). `$r: 10%;
  … $r: 5px;` or `$gap: 4px; … $gap: 1em;` compile with each read's own value,
  but the runtime keeps one unit and one ratio contract per variable
  (`units`, `ratios`), so after `set()` a read of the other kind gets a value
  of the wrong kind. Should that be `eval/expose-unit-conflict`?
- **A read of an earlier assignment outside a CSS value** (A22 with A20).
  `@-expose brand; $brand: red; .a-${brand} { c: d; } $brand: blue;` or a
  `$if ($n == 1)` over an exposed `$n` before a later assignment: the read is
  of the exposed variable, so it raises `eval/expose-not-a-value`, which ends
  the compile with no CSS; before A22 only a read of the last declaration did.
  Is that error right for these reads, and should it be a diagnostic at its
  span that lets the compile go on (P45)?
- **Module configuration and the warning.** A `@-compose … with { $brand: blue; }`
  value seeds the module's variable without an assignment, so a later
  `$brand: green;` in the module does not warn `eval/expose-reassigned`.

## API direction (proposal; slices 3–4 build `vars`/`set`)

The base layer is a pure function from values to a style object. DOM writing is
a thin layer on top, so SSR, React `style`, Vue `:style` and `el.style` share
one primitive:

```js
import styles, { $brand, button } from './card.module.less'

button                            // scoped class (R7.3)
styles.vars({ brand: '#c00' })    // { '--brand': '#c00', … } — pure
styles.set({ brand: '#c00' })     // :root, changed values only
styles.set({ brand: '#c00' }, el) // inline on el: subtree theming
$brand.value = '#c00'             // per-variable handle
```

From Jess 1.x: the default export is the class map, and named exports are
mixins returning style objects (the same shape as `vars()`).
