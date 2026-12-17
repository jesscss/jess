# Pinned-defect audit

Snapshot of every `PINNED DEFECT` test in the repo, one row per distinct
defect. A pinned defect asserts the CURRENT, WRONG behaviour with a reason so
that a fix fails loudly; the pin is then flipped to the correct expectation
(convention: `packages/syntax/css/css-parser/test/css-superset-constructs.test.ts`
header, `docs/architecture/core/DESIGN-DECISIONS.md` G22).

Source: `grep -rIi "pinned defect" packages scripts test --exclude-dir=node_modules`
at `a0b1e66ba` (origin/dev, 2026-09-03). Every pin was re-run on that tree
(see "Pin status"); every "current output" below is quoted from the test body
or its reason comment, not inferred.

## Summary

| Severity | Meaning | Count |
| --- | --- | --- |
| HIGH | wrong CSS reaches the user silently (parses, emits the wrong thing) | 3 |
| HIGH-R | valid CSS (or valid dialect syntax) is REJECTED — loud, but the user cannot compile the file | 21 |
| MEDIUM | only comment placement / spans / trivia metadata are wrong; emitted rules are right | 8 |
| LOW | internal shape, diagnostic text, or a settled by-design divergence | 6 |

38 rows; 118 grep hits collapse to 38 because the same defect is pinned once
per dialect and once per assertion style (parse / CST / render).

Unowned (no row in `DESIGN-DECISIONS.md` or `OWNER-REQUIREMENTS.md` names the
construct): **22** of 38. The 16 owned rows are the trivia/comment family
(G25, G26, G28, G29), G30, P2, P11, P18, and the `byte-identity.divergences.json`
entries, two of which already say "needs an owner ruling".
`OWNER-REQUIREMENTS.md` names none of the constructs.

Pins that now FAIL because the defect was fixed (pins to flip): **0**. All
90 executed `PINNED DEFECT` cases (css-parser, less-parser, scss-parser,
jess-parser and the three `packages/jess/test` files; `it.each` rows counted
individually) pass, i.e. every wrong behaviour still reproduces. One pin was already flipped in-tree
(`less-parser/test/operator-adjacency.test.ts:81`, calc comment forms, G25)
and is no longer a pin.

### Top 5 for the owner (HIGH first, then open rulings that change emitted bytes)

1. **D16 — SCSS `*color: red` drops the property name.** AST is
   `name: "*"`, value `red`; `color` is discarded, the parse "succeeds".
   Unowned. `scss-parser/test/discovered-constructs.test.ts:92`.
2. **D19 — Jess `a/*c*/.b` is parsed as the DESCENDANT `a .b`.** Different
   elements match. Byte-identical to the source, so nothing sees it. G26 is
   OPEN ("owner has not ruled; do not change behaviour").
   `jess-parser/test/discovered-constructs.test.ts:112`,
   `packages/jess/test/jess/selector-comment-adjacency.test.ts:51`.
3. **D25 — Less `1px/**/-2px` / `1px-/**/2px` emitted as a two-item list
   where lessc folds to `-1px`.** Unowned (G24/G25 cover the mechanism, not
   this input). `packages/jess/test/less/operator-comment-boundary.test.ts:110`.
4. **D36 — `12px/1.5` emits as `12px / 1.5`** (font/grid shorthands in
   ordinary CSS). Two SETTLED rules collide; the json entry itself says "needs
   an owner ruling". `css-parser/test/byte-identity.divergences.json` (open).
5. **D14 — Jess rejects `a { b: (c) }`**, a plain CSS simple block that
   css/less/scss accept. P18 is OPEN on exactly where the `.jess` CSS-superset
   guarantee stops. `jess-parser/test/discovered-constructs.test.ts:55`.

Next after those: the rest of the HIGH-R group where Jess alone rejects
plain CSS — `:has(> .b)` (D20), `@page :first` (D6), `url(a\ b.png)` (D8),
`@layer a, b.c` (D1) — each is a stylesheet that compiles in css/less/scss
and fails in `.jess`.

## Update — 2026-09-04 (fixes landed since the snapshot)

The body below is the 2026-09-03 snapshot at `a0b1e66ba` and is left as-is.
Since then the following defects were fixed and their pins flipped to
acceptance (each its own merged PR against `dev`):

| Id | Fix | PR |
| --- | --- | --- |
| D1 | jess `@layer a, b.c` dotted sub-layer names | #147 |
| D2/D3/D4 | `@container` parenthesised condition group + `style()` query | #138 |
| D5 | jess `@property` optional final `;` (P11) | #149 |
| D6 | jess `@page :first` / `wide:left` pseudo-page | #152 |
| D7 | scss `var(--x,)` empty fallback | #150 |
| D8 | jess `url(a\ b.png)` escapes | #146 |
| D13 | less `@media foo(bar)` general-enclosed prelude | #151 |
| D14 | jess accepts a plain paren block `(c)` (P18(a)) | #144 |
| D16 | scss keeps the full `*color` star-hack name (G31) | #143 |
| D19 | jess `a/*c*/.b` is the compound `a.b` (G26); jess half only | #142 |
| D20 | jess selector pseudos accept a leading combinator (`:has(> .b)`) | #140 |
| D25 | Less folds a comment-padded operator to `-1px` (G32 + G34, both comment sides) | #141, #148 |
| D36 | value slash is a spaced separator — settled by-design, no code (G33) | #139 |

Owner rulings recorded (PR #139, corrected #145): **G26** (comment never splits
a compound selector), **P18(a)** (a plain paren block parses in `.jess`),
**G31** (SCSS/Less recover the star-hack name; **css rejects it** — do not
converge css), **G32/G34** (Less parses a comment-split subtraction as an
operation; CSS/SCSS/.jess keep the two-token list — measured against lessc 4.6.3
and dart-sass 1.62.1), **G33** (spaced value slash by design).

**Still open / parked:**
- SCSS block-comment trivia family (D9, D17, D21, D23, D27) and the SCSS half of
  D19 — blocked on an SCSS statement-source-span lane + a block-interior replay
  that lives in the `serialize.ts` trivia code the one-evaluator fold is
  consolidating. Do not re-dispatch until the fold's slice 5 lands.
- Value-ladder `noTrivia` pads (D26-scss, D27, D21 `@forward … with(…)`) — the
  separate G25 sum-pad change, not the trivia table.
- Need an owner model decision: D24 (scss `&` as a value node). (D22 was ruled
  by the owner 2026-10-06 and is fixed.)
- Owned/spec-clear, not yet scheduled: D24a (scss `@-` namespace, G30),
  D18 (scss Sass module `ns.$v:` / spread), D11 (unbalanced `]` in custom
  properties, P2, all four), D10 (top-level CDO/CDC, all four — near-zero value).
- Cleanups: the scss `@media foo(bar)` stray-space render divergence (a chip),
  and two grammar dedups (the four dialects' separate `<query-in-parens>`; the
  typed at-rule prelude duplicated across jess/less/scss).


## Reporter noise

The strings scroll by because the root `vitest.config.ts:285` sets
`reporters: [['tree', { summary: true }]]`, which every package suite
inherits (none overrides it). In a TTY the tree reporter prints every test
title, so each pinned case prints its full `PINNED DEFECT — …` title on every
run. In a non-TTY run (log file, CI) only the per-file lines print, which is
why the release logs captured for this audit contain zero occurrences. The
release preflight runs three of the suites that carry pins: `jess-parser`
(directly), `less-parser` and `css-parser` (inside `verify:baseline`). The
`scss-parser` suite and the three `packages/jess/test` pins are not in the
preflight. The titles are the convention working as designed ("grep `PINNED
DEFECT` for the set"); if the scroll is unwanted, the lever is the reporter
(`--reporter=dot` or `basic` for release runs), not the tests.

## Rows

Columns: **Dialects** = where the pin asserts the wrong behaviour.
**Pin status** = result of running the pin on `a0b1e66ba`: `holds` means the
wrong behaviour still reproduces (the pin passes); `FIXED` would mean the
pin fails and must be flipped. **Owner record** cites the DESIGN-DECISIONS row
or says `unowned`.

### A. Valid CSS rejected by some dialect (spec-derived corpus, `test/css-superset-corpus.ts`)

Pinned through `<dialect>-parser/test/css-superset-constructs.test.ts:58`
(`PINNED DEFECT — rejects %s`) for each dialect in `brokenIn`.

| Id | Defect | Pin | Dialects | Input → current → correct | Sev | Pin status | Owner record | Fix direction |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| D1 | `@layer` dotted sub-layer name | corpus:157-165 | jess | `@layer a, b.c;` → parse error (consumes nothing) → one layer name `b.c` (css-cascade-5 §6.1 `<ident> ["." <ident>]*`) | HIGH-R | holds | unowned | Jess `@layer` prelude reads `.c` as a class/mixin; give the prelude a `<layer-name>` production before the selector reading |
| D2 | `@container` parenthesised condition group | corpus:203-212 | css, jess | `@container ((width > 1px) and (height > 1px)) {…}` → parse error → accepted (css-contain-3 §3 `<boolean-expr>`); less and scss accept it | HIGH-R | holds | unowned (SEMANTIC-INVARIANTS §4 states the one-way rule) | add the `( <boolean-expr> )` group to the css container prelude; jess inherits |
| D3 | `@container style()` | corpus:214-218 | jess | `@container style(--x: 1) {…}` → parse error → accepted (§3.3 `<style-query>`) | HIGH-R | holds | unowned | needs investigation (css/less/scss accept; jess overrides the prelude) |
| D4 | `@container` parenthesised `style()` | corpus:221-228 | css, less, jess | `@container (style(--x: 1)) {…}` → parse error → accepted; only scss accepts | HIGH-R | holds | unowned | same root as D2 |
| D5 | `@property` unterminated last descriptor | corpus:298-305 | jess | `@property --x { syntax: "*"; inherits: true }` → parse error → accepted (css-syntax-3 §5.4.4 final `;` optional); adding `;` parses | HIGH-R | holds | P11 (`;` is a separator, never required) makes this a ruled violation | make the jess `@property` body use the shared declaration-list separator rule |
| D6 | `@page` pseudo-page selector | corpus:313-327 | jess | `@page :first {…}`, `@page wide:left {…}` → parse error (consumes nothing) → accepted (css-page-3 §3); `@page wide {…}` parses | HIGH-R | FIXED (jess grammar `PagePseudo`/`pageHeader`; DESIGN-DECISIONS A11) | unowned | pseudo-page arm added to the jess at-rule prelude clause; reduces to one verbatim `Any`, byte-identical to css/scss |
| D7 | `var()` empty fallback | corpus:559-566 | scss | `a { color: var(--x,) }` → parse error → accepted (css-variables-1 §3 `<declaration-value>?`) | HIGH-R | holds | unowned | scss `var()` argument arm requires a non-empty fallback; allow empty |
| D8 | `url()` escapes | corpus:604-618 | jess | `url(a\ b.png)`, `url(a\)b.png)` → parse error → accepted (css-syntax-3 §4.3.6 url-token escapes) | HIGH-R | holds | unowned | jess unquoted-url token does not admit escapes; reuse the css url-token |
| D9 | `!important` with interior comment | corpus:686-693 | scss | `red !/*x*/important` → parse error → accepted (§5.4.4 comments where whitespace is allowed); spaced form parses in all four | HIGH-R | holds | G29 (scss trivia table omits block comments) | declare `blockComment` in the scss trivia table (G29 prerequisite: G28-style statement-boundary comment carry) |
| D10 | CDO/CDC at top level | corpus:701-709 | css, less, scss, jess | `<!-- a { color: red } -->` → parse error in all four → accepted (css-syntax-3 §5.4.1 ignores `<!--`/`-->` at top level) | HIGH-R | holds | unowned | add top-level CDO/CDC skip to the css base; the three supersets inherit |

### B. Constructs discovered outside the suites (`<dialect>-parser/test/discovered-constructs.test.ts`)

| Id | Defect | Pin | Dialects | Input → current → correct | Sev | Pin status | Owner record | Fix direction |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| D11 | Unbalanced `]` inside a custom property | css:183, less:146, scss:145, jess:156 | all four | `a{--x: foo(] bar}` → parse error → declaration keeps the token stream (css-syntax-3 §5.4.8: stray `]` is a consumed, non-fatal parse error) | HIGH-R | holds | P2 (custom-property values are a permissive arbitrary token stream) — this input violates the ruled shape | the custom-property value production balances brackets; make a stray closer a consumed token |
| D12 | Attribute-flag spacing divergence | less:110 (Less keeps `[href="x" i]`); css side pinned as normal expectation in css `discovered-constructs.test.ts`; `css-parser/test/byte-identity.divergences.json` "open" | less vs css/scss/jess | `a[href="x" i]` → Less emits `[href="x" i]`, css/scss/jess emit `[href="x"i]` → ONE spelling in all four (which one is the ruling) | MEDIUM | FIXED | ledger O7 (owner 2026-10-04): preserve the authored whitespace in all four dialects, and Less also accepts the tight form | done: one reduction (`attributeSelectorFrom`), pins flipped in all four suites, json entry retired |
| D13 | Functional media-query prelude | less:182 | less | `@media foo(bar) {…}` → parse error → accepted (css, scss, jess accept) | HIGH-R | FIXED (pin flipped to acceptance) | unowned (spec-mandated; SEMANTIC-INVARIANTS §4 one-way rule) | DONE — Less `QueryTerm` gained a `<general-enclosed>` function arm reusing the existing `Enclosed` node (`peek(EnclosedFunctionName)`-gated). less now byte-matches css/jess (`@media foo(bar){…}`). Follow-up (separate, scss-only): scss renders `@media foo (bar){…}` — it reads `foo(bar)` as keyword + paren block, not a general-enclosed function |
| D14 | Bare parenthesised component value | jess:55 | jess | `a { b: (c) }`, `( c )`, `(1 + 2)` → parse error → accepted (css-syntax-3 §5.4.7 simple block); css/less/scss accept the tight form | HIGH-R | holds | P18 OPEN (where the CSS-superset guarantee stops in `.jess`) | needs the P18 ruling; test comment says `$(…)` does not license rejecting the plain paren block |
| D15 | Less/Jess reject Sass module forms | less (`ns.fn()`, `ns.$var`, `map.get($m,k)`, `color.mix(red,blue)`, `ns.$v: value;`), jess:249 (`ns.fn()`, `ns.$var`, `f($x: 1)`, `f($x...)`) | less, jess | Less: the dotted value forms now parse as plain dotted CSS (N18) and the compile then fails with `css/invalid-value-punctuation` (P48, owner 2026-10-16); `ns.$v: value;` is not CSS syntax and stays a parse error, no longer pinned as a defect. Jess: unchanged | LOW | Less: FIXED (pin flipped to parse + compile error); jess: holds | P48 (Less); jess unowned | Less: done; jess: none |
| D16 | SCSS star-hack property name lost | scss:92 | scss | `a{*color:red}` → `Declaration{name:"*", value:red}` (`color` discarded, parse succeeds) → `name:"*color"` as Less produces | HIGH | holds | unowned | scss property-name production takes `*` as the whole name; extend it to `*` + ident like Less |
| D17 | SCSS error class for garbage after a comment | scss:149 | scss | `/* c */ !!!` → "Unexpected SCSS input after a complete stylesheet." at offset 8 → "Unexpected SCSS syntax." (css/less/jess) | LOW | holds | unowned | the leading comment is parsed as a `Comment` rule node, so "a stylesheet was parsed"; resolved by G29 (comment as trivia) |
| D18 | SCSS `ns.$v: value;` and `f($x...)` rejected | scss:205, scss:230 | scss | namespaced variable assignment and spread argument → parse error → accepted (valid Sass) | HIGH-R | holds | unowned | `ns.fn()`/`ns.$var`/`f($x: 1)` were admitted in-tree; the assignment-target and spread arms are still missing |
| D19 | Comment splits a compound selector | jess:112 (AST `a .b`), `packages/jess/test/jess/selector-comment-adjacency.test.ts:51` (`.e/*y*/.f` renders `.e .f`); scss:120, scss `operator-adjacency.test.ts:168`, scss `selector-span-trivia.test.ts:100` (rejects) | jess (wrong CSS), scss (rejects) | `a/*c*/.b{c:d}` → jess: descendant `a .b`; scss: parse error → compound `a.b` (css-syntax-3 §4; css and less already give `a.b`) | HIGH (jess), HIGH-R (scss) | holds | **G26 OPEN** — "owner has not ruled; do not change behaviour" | jess: comment must not manufacture a descendant combinator; scss: G29 |
| D20 | Leading combinator in a relative selector | jess:134 | jess | `a:has(> .b){c:d}`, `a:has(+ .b)` → parse error → accepted (selectors-4 §4.2); css/less/scss accept | HIGH-R | holds | P29 covers nested leading combinators, not `:has()` arguments; unowned here | jess `:has()` argument uses the non-relative selector list; use the relative one |
| D21 | SCSS comment not trivia in at-rule preludes | scss:250 | scss | `@at-root /**/ {}`, `@for $i from /**/ 1 through 10 {}`, `@forward "o" with ($a: /**/ b)` → parse error → accepted | HIGH-R | holds | G29 | declare `blockComment` in scss trivia (G29) |
| D22 | Escaped interpolated string loses escape and quotes | jess:215; `jess-plugin-less-compat/test/escaped-strings.test.ts` (`it.fails`, Less) | jess, less | `~"x$(1 + 1)y"` (jess), `~"a @{v}"` (Less) → bare `Interpolation`, no quote parts, no `escaped` → one escaped string that admits interpolation. Less consequence (2026-10-05): the typed value is re-read from the joined text, so `~"@{n}px"` is a Dimension and `~"@{c}"` a Color where ledger V3 makes every escaped string `Any` — a Less plugin gets `tree.Dimension`/`Color`/`Keyword` instead of an escaped `tree.Quoted`, and `percentage(~"@{x}")` computes while `percentage(~"0.5")` is written as-is | MEDIUM (model; emitted bytes differ only where an escaped interpolated string is operated on or passed to a function) | FIXED on `lane/v5-escaped-string-no-sniff` (pins flipped: jess `discovered-constructs.test.ts`, compat `escaped-strings.test.ts`; `core/src/ast/__tests__/escaped-string-one-shape.test.ts`) | owner 2026-10-06: an escaped string is a string — `~"0.5"` and `~"@{x}"` are "exact same", one node shape, always `Any` (V3) | DONE — one `Quoted` for every string (escaped or not, interpolating or not; Less, jess, SCSS): `interp: Interpolation \| null`, `src`/`value` the authored spelling. The escaped template evaluates to `Any` with its quote; an eager mixin-argument snapshot carries the value it was evaluated to, so a string forwarded through a variable into a mixin argument stays `Any` too (`@d: ~"0.5"; .m(@d)` → `percentage(0.5)`) |
| D23 | SCSS comment before a value-list comma | scss:279 | scss | `a { b: c /* z */, d }` → parse error → two-item list `c, d` (css/less/jess parse it) | HIGH-R | holds | G29 | same as D21 |
| D24 | SCSS `&` in value position | scss:387 | scss | `a { b: & }`, `#{&} { c: d }` → parse error → accepted (Sass evaluates `&` to the parent selector) | HIGH-R | holds | unowned — test says "needs a model decision, not a grammar arm" | model decision: a node for `&`-as-value |
| D24a | SCSS `@-…` compiler namespace unrouted | scss:461 | scss | `@-use "x";`, `@-compose`, `@-export`, `@-import`, `@-from` → "Unexpected SCSS syntax." (excluded from opaque, no production) → routed to the typed productions jess-parser already has | HIGH-R (for `.scss` users of the compiler namespace) | holds | **G30** (ten unparseable at-rules; the five `@-…` names are the remainder after `@while`/`@debug`/`@warn`/`@error`/`@content` were routed) | add the five productions; G30 says opaque capture is NOT the fix |

### C. Operator adjacency (`<dialect>-parser/test/operator-adjacency.test.ts`, `packages/jess/test/less/operator-comment-boundary.test.ts`)

| Id | Defect | Pin | Dialects | Input → current → correct | Sev | Pin status | Owner record | Fix direction |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| D25 | Less one-sided comment pad not folded | `packages/jess/test/less/operator-comment-boundary.test.ts:110` | less | `.a { width: 1px/**/-2px; }`, `1px-/**/2px` → emitted unchanged as a list → `-1px` (lessc folds) | HIGH | holds | G24 (adjacency, not lookahead) names the mechanism; the input itself is unruled | glued arms use `(?![0-9.])` lookahead which sees `/`; assert operand adjacency via `notAdjacent()` (test comment) |
| D26 | Comment around a `calc()` sum rejected | css:69 (3 forms), jess:90 (3 forms), scss:92 (right side only; left accepted at scss:88) | css, jess, scss | `calc(1px/**/-/**/2px)` etc. → parse error → accept, emit `calc(1px - 2px)`, WARN | HIGH-R | holds | **G25 SETTLED** (accept + normalise + warn); Less side already flipped (`less-parser/test/operator-adjacency.test.ts:81`) | css/jess: sum pad names the dialect trivia table instead of hand-spelling whitespace (what fixed Less); scss: G29 first |
| D27 | SCSS comment-glued sum rejected | scss:79 | scss | `a { b: 1px/**/-/**/2px }` → parse error → `-1px` (dart-sass) | HIGH-R | holds | G29 lists it as a symptom | G29 |

### D. Spans and comment placement (`*-span-trivia.test.ts`, `packages/jess/test/less/block-interior-comment.test.ts`, `variant-matrix*.ts`)

| Id | Defect | Pin | Dialects | Input → current → correct | Sev | Pin status | Owner record | Fix direction |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| D28 | Comment inside selector text dropped | css `declaration-span-trivia.test.ts:103`, css `selector-span-trivia.test.ts:93`, jess `declaration-span-trivia.test.ts:126`, jess `selector-span-trivia.test.ts:93` | css, jess | `s0/*test*/,/*test*/s1{p:v}` → `s0,\ns1 {…}` (comments gone) → Less keeps them | MEDIUM | holds | unowned (test: "selector TERM's provenance") | selector terms need spans so the replay can place the run |
| D29 | Comment inside an at-rule body dropped | css `selector-span-trivia.test.ts:84`, jess `selector-span-trivia.test.ts:84`, jess `body-span-trivia.test.ts:102` | css, jess | `@media test { a {…} /* inner */ b {…} }` → `/* inner */` dropped (not misplaced) → emitted in place (scss keeps it, `scss selector-span-trivia.test.ts:87`) | MEDIUM | holds | G28 (nested emitter now replays block-interior comments) covers rulesets; at-rule bodies unowned | `emitAtRuleBody` replays only before a spanned statement and has no closing flush (test comment) |
| D30 | Body comment before a nested ruleset dropped / misplaced | jess `body-span-trivia.test.ts:92` (dropped); `packages/jess/test/less/block-interior-comment.test.ts:120` (Less, nested-emitter, moved AFTER the nested block when it is unterminated) | jess, less | `.a { /* outer */ .b {…} }` → jess drops it; less emits `a { b: c; .n { d: e; } /* z */ }` → comment before `.n` | MEDIUM | holds | G28 records the Less half; jess unowned | Less grammar tags a ruleset `withSourceSpan` only when terminated (`;`); give unterminated nested rulesets a statement span |
| D31 | Jess drops a trailing document comment | jess `body-span-trivia.test.ts:114` | jess | `.a { color: red; }\n/* trail */\n` → `/* trail */` dropped → kept (css/less/scss keep it) | MEDIUM | holds | unowned | Jess root span stops at the last statement; extend it to cover trailing trivia |
| D32 | Root-span convention split 2-2 | `scss-parser/test/variant-matrix.test.ts:44` (`ROOT_SPAN_END = length - 1`); `variant-matrix-cells.ts:117` in all four (comment); `scss-parser/test/body-span-trivia.test.ts:119` (scss captures no document trivia) | css/less (whole doc), scss (doc minus final newline), jess (last statement) | root `span.end` differs per dialect for the same bytes → one convention | LOW (metadata; D31 is its user-visible half) | holds | unowned | pick "root span covers the whole document" (css/less) and align scss and jess |
| D33 | SCSS document trivia never captured | `scss-parser/test/body-span-trivia.test.ts:119` | scss | `/* lead */\n.a {…}\n/* trail */\n` → `commentRuns() === []` (comments reach output only as `Comment` RULE NODES) → captured as trivia like css/less | LOW (output currently right through the workaround) | holds | **G29** — "the single most load-bearing fact for the trivia-model change" | G29; do not delete the `g.Comment` arms before this is fixed |
| D34 | SCSS `@if` body has no body span | `scss-parser/test/body-span-trivia.test.ts:134` | scss | `@if true { .a {…} }` → `bodySpanOf(node) === undefined` → a span | LOW | holds | unowned | `IfBody` reduces to a bare `Statement[]`; add a body-span-carrying fact (test comment) |
| D35 | SCSS inline trailing comment lifted to its own line | `scss-parser/test/declaration-span-trivia.test.ts:116` | scss | `.a { p: v /* c */; }` → `p: v;\n  /* c */` → `p: v /* c */;` (css/less) | MEDIUM | holds | G29 | G29 (the `Comment` rule node is a statement) |

### E. `css-parser/test/byte-identity.divergences.json`

| Id | Defect | Pin | Dialects | Input → current → correct | Sev | Pin status | Owner record | Fix direction |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| D36 | Authored slash separator spaced | `byte-identity.divergences.json` "open": `value-slash-separator.css` | css (and, per the json, "for real stylesheets") | `12px/1.5`, `1/2`, `16/9` → `12px / 1.5`, `1 / 2`, `16 / 9` → unruled: "preserve unoperated values verbatim" vs "operators and separators are spaced" collide | MEDIUM (valid CSS, different bytes) | holds | RULED: G33 (owner 2026-09-03), V12 — the spacing rule governs; the spaced output is correct by design | none in the engine; the json entry belongs under `settled` |
| D37 | Attribute-flag spacing | json "open": `selector-attribute-case-flag.css` (retired) | see D12 | see D12 | MEDIUM | FIXED | see D12 | see D12 |
| D38 | Empty-block elision | json "settled": `empty-blocks.css` | all | `.empty {}` / `@media screen {}` → dropped → by design (TREE2-DESIGN-SPEC invariant #4) | LOW (not a defect) | holds | SETTLED (cited in the json) | none |

## Deferred, not pinned

Known divergences recorded here so they stay tracked; no test pins them yet,
and they are not counted in the rows above.

| # | Defect | Repro | Current output | Expected | Owner record | Fix area |
| --- | --- | --- | --- | --- | --- | --- |
| DF1 | SCSS `@extend` does not weave a complex extender into a complex target | `.x %c, .x .a { m: 1 } .p .q { @extend %c; }` (`.scss`) | `.x .p .q, .x .a` (the Less 4.x expansion, every output mode) | `.x .p .q, .p .x .q, .x .a` (dart-sass 1.101.7 weaves the two ancestor sequences) | Sass-parity work, deferred (orchestrator ruling 2026-10-05); not in the extend `:is()` grouping lane; `EXTEND-SEMANTICS.md` §5 known gaps | `packages/core/src/ast/extend/emit.ts` header emission, SCSS dialect only |
| DF2 | SCSS `@extend` in a `@mixin` body does not parse | `.sm { b: 2; } @mixin m { @extend .sm; c: d; } .x { @include m; }` (`.scss`) | `parse/syntax-error` "Missing closing brace" at 1:26 | `.sm, .x { b: 2 } .x { c: d }` (dart-sass; the Sass counterpart of Less's mixin-definition extend, ledger J15) | Sass-parity work, deferred with DF1 | `packages/syntax/scss/scss-parser/src/grammar.ts` mixin body, then the call-site application J15 gives Less |
| DF3 | Less body-form `&:extend()` in a detached-ruleset body or in an at-rule block nested in a rule does not parse | `@r: { &:extend(.sm); }; .x { @r(); } .sm { b: 2; }`; `.a { @media print { &:extend(.sm); } }` | FIXED on `lane/v5-5-grammar`: both parse and apply (`packages/jess/test/less/mixin-public-semantics.test.ts`, X19 case). In nested output the rule an at-rule block lands in is written `&` beside a target the block holds, a placed target too (DF6, FIXED by X22) | lessc 4.9.1 parses both; the first renders `.sm, .x { b: 2; }` | ledger X19 (orchestrator judgment under owner delegation, 2026-10-06) | done: `blockBody` takes the extend arm; `AtRuleBlock`/`AnonymousMixin.extendInstructions`, applied by the render walk where the body lands |
| DF4 | Nested output drops a whole-selector extend from a top-level extender that shares none of the target's parent levels | `.w { .k { k: 1; } } .w .y:extend(.w .k) {}` (`collapseNesting: false`) | `.w { .k { k: 1; } }` | `.w .k, .w .y { k: 1; }` as flat output, or the extender folded as `.y` | `EXTEND-SEMANTICS.md` §6 | `packages/core/src/ast/extend/emit.ts` trigger X / nested header |
| DF5 | Nested output folds an `all` extender of different specificity into the header of a rule with child rules | `.b.k { a: 1; .p { m: 1; } } #x:extend(.b all) {}` (`collapseNesting: false`) | `.b.k, #x.k { a: 1; .p { m: 1; } }`: native nesting scores `.b.k .p` (1,2,0) | `.b.k .p` at (0,3,0) and `#x.k .p` apart, as flat output writes them (ledger X3 guard) | `EXTEND-SEMANTICS.md` §6 | `packages/core/src/ast/extend/emit.ts` nested header for a rule with children |
| DF6 | Nested output leaves a target that an import, a mixin or a detached ruleset places inside a parent block unrewritten, whoever extends it | `.w { @import "t.less"; }` with `t.less`: `.y { &:extend(.w .k); } .k { k: 1; }`; `.wrap { @import (reference) "t.less"; } .x:extend(.wrap .sm) {}`; `.m() { @media print { &:extend(.y .z); .z { c: 3; } } } .y { .m(); }`; `.m(){ .b{ y:1; .c{ x:1; } } } .a{ .m(); } .q:extend(.a .b){}` (jesscss/jess#390) | FIXED (ledger X22): `.w { .k, .y { k: 1; } }`; `.x { b: 2; }`; `.y { @media print { .z, & { c: 3; } } }`; `.a { .b { … } } .q { y: 1; }` — each as the same rule written in place | the target written in place's nested output; flat output unchanged | ledger X22 (Claude's decision, owner-delegated 2026-10-29); `EXTEND-SEMANTICS.md` §7a | `packages/core/src/ast/extend/dynamic.ts`, `packages/core/src/ast/serialize.ts` nested writer; tests `packages/jess/test/less/extend-placed-targets-nested.test.ts`, `mixin-public-semantics.test.ts` |
| DF7 | Nested output drops an inline extend whose rule has other selectors when the extender is the target's parent | `.y:extend(.y .z), .q { .z { c: 3; } }` (`collapseNesting: false`) | `.y, .q { .z { c: 3; } }` | `:is(.y, .q) .z, .y` as flat output; `&` would also cover `.q` | `EXTEND-SEMANTICS.md` §6 | `packages/core/src/ast/extend/emit.ts` `relativizeExtender` (the narrowed extender level is not the parent's) |
| DF8 | A sub-compound `all` match by an extender that shares the target's parent folds differently in nested and flat output | `.attributes { [data="test"] { c: 1 } .attribute-test { &:extend([data="test"] all); } }`; `.y { &:extend(.z all); .z.k { c: 3; } }` | FIXED on `lane/v5-6-core`: one answer in both modes — `.attributes [data="test"], .attributes .attribute-test` (nested `.attributes { [data="test"], .attribute-test }`), `.y :is(.z, .y).k` (nested `.y { :is(.z, .y).k }`), and across child and sibling joins `.a > .t, .a > .r` (nested `.a { > .t, > .r }`, was flat `.a > .a > .r`); pinned in `packages/core/src/ast/__tests__/extend-nested-boundary.test.ts` | the extender stands for the target where it appears, writing the context it shares with that position once: `A T` extended by `A R` is `A R`, joined by the narrower combinator of the same family, by `A` itself `A A_last` (was: flat `.attributes .attributes .attribute-test`, nested `&.k`) | `EXTEND-SEMANTICS.md` §7a (orchestrator judgment under owner delegation 2026-10-07: never hide what the author asked to see; flat output where the principle is silent) | done: `packages/core/src/ast/extend/emit.ts` `sharedContext` (flat splice), `relativizeExtender` (nested) |
| DF9 | Nested output left an extender out of a rule written in place where only an extender a mixin, detached ruleset or loop places flattens the rule, or splits off at the top | `.m(){ &:extend(.a .b); } .a { .b { y: 1 } } .x { .m(); }` (`collapseNesting: false`) | FIXED: `.a .b, .x { y: 1; }` (was `.a { .b { y: 1; } }`); pinned in `packages/jess/test/less/extend-exact-chain.test.ts` | as `.x { &:extend(.a .b); }` written in place gives | ledger X22 | done: the walk reserves a landing for a statically planned rule an extend can reach (`packages/core/src/ast/serialize.ts` `trackForFold`), and the fold moves it (`packages/core/src/ast/extend/dynamic.ts` `restructureNestedSlots`) |
| DF10 | Nested output drops an exact extender of a written rule whose child another extend flattens | `.a { .b { y:1; .c { x: 1 } } } .q:extend(.a .b .c){} .r:extend(.a .b){}` (`collapseNesting: false`) | `.a { .b { y: 1; } } .a .b .c, .q { x: 1; }` | `.a .b, .r { y: 1; }` and `.a .b .c, .q { x: 1; }`, as flat output writes | `EXTEND-SEMANTICS.md` §7b | `packages/core/src/ast/extend/emit.ts` split with no surviving child. **FIXED 2026-12-17:** the extender is written beside `.a` with the rule's declarations, as flat output gives it (`packages/jess/test/less/extend-exact-chain.test.ts`) |
| DF11 | Nested output keeps, in a block the deferred fold moves or copies (ledger X22), the continuation indent a multi-line value got at the depth the block was written | `@d: { .b { grid-template-areas: "a"\n   "b"; } }; .w { .a { @d(); } } .q:extend(.w .a .b){}` (`collapseNesting: false`) | `.w .a .b, .q { grid-template-areas: "a"\n        "b"; }` | `"b"` at the landing depth's continuation column (`    "b"`), as the rule written in place gives | ledger X22 (exception) | the writer clamps a continuation line up to its column (`serialize.ts` `reindentContinuations`), which loses the authored indent the fold would need; the walk would record it per declaration. Pinned in `packages/jess/test/less/extend-placed-targets-nested.test.ts` |
| DF12 | A placeholder a mixin call places in an at-rule, named by an extend that cannot reach it, leaves the at-rule empty | `@mixin m { @media print { %ph { a: b; } } } @include m; @media screen { .x { @extend %ph; } }` (`.scss`) | nested output FIXED: nothing (`packages/jess/test/placeholder-selectors.test.ts`); native and compact output `@media print {\n}`, its `}` misindented | nothing, as the same rule written in place gives (extend does not cross `@media`, `EXTEND-SEMANTICS.md` §8) | ledger X22 | the walk writes the placeholder as a reserved block an extend may reveal (jesscss/jess#499), and the fold blanks it, but nothing drops the at-rule it leaves empty, as `containerStarts` does for a `(reference)` sheet's at-rules: `packages/core/src/ast/serialize.ts` `foldDynamicExtends`. |
| DF13 | A chained extend does not reach a nested target | `.p { .a .b { x: y } .c:extend(.b all) {} } .z:extend(.c all) {}` (`collapseNesting: false`) | `.p { .a :is(.b, .c) }` | `.z` beside `.c`, as flat `.p .a .b, .p .a :is(.p :is(.c, .z))` | `EXTEND-SEMANTICS.md` §7a | the nested header takes only the extenders that reach its own simples: `packages/core/src/ast/extend/emit.ts` `solveNested` |
| DF14 | Nested output lets a descendant extender of several compounds match outside its parent | `.p { .a .b { x: y } .m .c:extend(.b all) {} }` (`collapseNesting: false`; also `.m .c::after`) | FIXED: `.p { .a .b, & .a :is(& .m .c) }`, and `& .a :is(& .m .c)::after` (`packages/jess/test/less/extend-relative-extender.test.ts`). It was `.a :is(.m .c)`, which does not ask for `.m` inside `.p` | `.p { .a .b, & .a :is(& .m .c) }`, as flat `.p .a :is(.p .m .c)` | `EXTEND-SEMANTICS.md` §7a | `packages/core/src/ast/extend/compose.ts` `needsParent` |
| DF15 | Nested output leaves an extender out where its target is inside an authored `:is()` | `.p { :is(.b, .k) .d { x: y } .c:extend(.b all) {} }` (`collapseNesting: false`) | `.p { :is(.b, .k) .d }` | `.p { :is(.b, .k, .c) .d }`, as flat `.p :is(.b, .k) .d, .p .c .d` | `EXTEND-SEMANTICS.md` §7a | `compoundHitsLevel` does not look inside an `:is()`; `packages/core/src/ast/extend/emit.ts` `solveNested` |
| DF16 | Nested output leaves out every extender of a target of several compounds | `.p { .a .b { x: y } .c:extend(.a .b all) {} }` (`collapseNesting: false`; also `> .c`, `.a .b .d`, `&.d .a .b`) | `.p { .a .b }` | `.p { .a .b, .c }`, as flat `.p .a .b, .p .c`: the remainder itself, not `:is(.p .c)`, which scores a class higher under the implicit `&`. A target that crosses a child rule is applied but has that excess: `.p { > .q { .r {} } .z:extend(.q .r all) {} }` writes `> :is(.p .z)` where flat writes `.p > .z` | `EXTEND-SEMANTICS.md` §7a | `packages/core/src/ast/extend/emit.ts` `solveNested` takes single-compound targets only |
| DF17 | Nested output drops the parent of a plain extender joined to `&` | `.o > .p { &.b { x: y } .c:extend(.b all) {} }` (`collapseNesting: false`); as wrong under a parent of one compound, `.p { &.b { x: y } .c:extend(.b all) {} }` | `&:is(.b, .c)`: any `.o > .p.c` | `&.b, &:is(& .c)`, as flat `.o > .p.b, .o > .p:is(.o > .p .c)` | `EXTEND-SEMANTICS.md` §7a | `packages/core/src/ast/extend/relative.ts` `relativizeExtender` writes an extender without its parent where the header implies one, but a target joined to `&` is not below the parent |
| DF18 | Nested output gives a plain extender of a sibling target the wrong parent | `.q { + .t { x: y } .c:extend(.t all) {} }` (`collapseNesting: false`; also `~`, and `.d + .c`, with a pseudo-element or without) | `.q { + :is(.t, .c) }`: a `.c` beside `.q`, inside it or not | `.q { + .t, & + :is(& .c) }`, as flat `.q + .t, .q + :is(.q .c)` | `EXTEND-SEMANTICS.md` §7a | as DF17: a sibling target is not below the parent |
| DF19 | Nested output loses the parent of an extender whose only `&` is inside a pseudo-class | `.p { .t { x: y } .c:not(& > .d):extend(.t all) {} }` (`collapseNesting: false`) | `.p { .t, .c:not(& > .d) }`: the `&` inside `:not()` takes away the implicit one, so `.c` matches outside `.p` | `.p { .t, & .c:not(& > .d) }`, as flat `.p .t, .p .c:not(.p > .d)` | `EXTEND-SEMANTICS.md` §7a | `packages/core/src/ast/extend/relative.ts` `impliedParents` / `needsParent` |
| DF20 | Flat output writes the parent twice for a relative extender of a selector list under a parent of several compounds | `.q .p { .c.b, .d.b { x: y } + .e:extend(.b all) {} }` (`collapseNesting: true`) | `.q .p :is(.c.b, .d.b), .q .p .q .p + .e.c, .q .p .q .p + .e.d` | `.q .p :is(.c.b, .d.b), .q .p .c:is(.q .p + .e), .q .p .d:is(.q .p + .e)`, as nested output writes and as `.c.b, .k` gives | `EXTEND-SEMANTICS.md` §7a | the list is grouped before the extend is applied, and an arm of that group takes the extender's full path as if nothing came before it: `packages/core/src/ast/extend/emit.ts` `splitArms` |
| DF21 | A user-action pseudo-class of the target is written on the extender's pseudo-element | `.p { .a .t:hover { x: y } > .c::before:extend(.t all) {} }` (both modes) | `& .a :is(& > .c)::before:hover`, in a rule of its own: the pseudo-element is hovered, and Chrome drops that rule | `& .a :is(& > .c):hover::before`: the target's `:hover` is on the element | `EXTEND-SEMANTICS.md` §7a | `packages/core/src/ast/extend/compose.ts` `endWithPseudoElement` keeps the order `.a::before:hover` that a `&:hover` child has; `.a .c:hover` by `.p::before` (`packages/jess/test/less/collapse-nesting-mode.test.ts`) pins the same order |
| DF22 | A pseudo-element inside an interpolated selector string is not seen | `@s: ~".c::after"; .p { .a .t { x: y } > @{s} { &:extend(.t all); } }` (both modes) | `& .a :is(& > .c::after)`, which matches nothing | `& .a :is(& > .c)::after`, as `> .c::after` gives | `EXTEND-SEMANTICS.md` §7a | the string is one token without parser provenance: `packages/core/src/ast/is-grouping.ts` `tokenPseudoElement` |
| DF23 | An extender that names the target's parent again after its first compound is written with it twice where the target is a child or a sibling | `.q > .t { x: y } .q > .q > .d ~ .c:extend(.t all) {}`; also `.q + .t` by `.q + .q + .c`, and `.p { > .t {} > .e { .q &.c:extend(.t all) {} } }`; and where the parent is named only inside an `:is()`, `.q { .t {} .p + .q { .q > &:extend(.t all) {} } }`. Nested output also writes it twice for an extender from the top level, where flat does not: `.o { .p .t {} } .o .p.x .c:extend(.t all) {}` | `.q > :is(.q > .q > .d ~ .c)`: the same elements, one class more specific than the extender itself. Nested `.o { .p :is(.o .p.x .c) }`, flat `.o .p.x .c` | `.q > .q > .d ~ .c`, which already says the target's `.q >`, as a descendant target and a state of the parent are written (`.card .title` by `.card.open .head` is `.card.open .head`) | `EXTEND-SEMANTICS.md` §7a | `packages/core/src/ast/extend/relative.ts` `statesContext` looks past the extender's first compounds only for a descendant join, and takes a nested header's own compounds for the extender's only where both name the parent |
| DF24 | Nested output raises the specificity of a child rule when an `all` extender of another specificity matches its whole parent selector of several compounds | `.nav { > li > a { &:hover { x: y } } .drop > a { &:extend(.nav > li > a all) } }` (`collapseNesting: false`) | `.nav { > li > a, .drop > a { &:hover } }`: native nesting scores `.nav > li > a:hover` (0,3,1), the most specific of the list | `.nav > li > a:hover` at (0,2,2) and `.nav .drop > a:hover` apart, as flat output writes them | `EXTEND-SEMANTICS.md` §6 | as DF5 |
| DF25 | Nested output drops a state of the parent from an extender whose target of several compounds crosses the `&` | `.nav { &.pills > li > a { x: y } .drop > a:extend(.nav > li > a all) {} }` (`collapseNesting: false`) | `.nav { &.pills > li > a, .drop > a }`, which matches without `.pills` | `&.pills .drop > a`, as flat `.pills.nav .drop > a` | `EXTEND-SEMANTICS.md` §7a | `packages/core/src/ast/extend/emit.ts` `solveNested`: the whole-selector match folds in the extender's own-local remainder |
| DF26 | A target of several compounds that repeats the class before it loses that class from the authored selector | `.a .a .b { x: y } .z:extend(.a .b all) {}` (both modes) | `.a .b, .a .z`: the rule now matches a `.b` inside one `.a` | `.a .a .b, .a .z` | ledger X3 (an extend does not change the original) | `packages/core/src/ast/extend/relative.ts` `sharedContext` takes the matched selector for an extender that shares the context |
| DF27 | Nested output loses a plain extend where a rule the walk records extends its own ancestor from inside an at-rule | `.d { p0: 1; @media print { .s(); } } .s() { .b { &:extend(.d); } } .c { .x(); } .x() { &:extend(.d all); }`; also `.d { p0: 1; @media print { .b { .s(); &:extend(.@{v}); } } } .s() { @v: d; } .c { .x(); } .x() { &:extend(.d all); }` (`collapseNesting: false`) | `.d { p0: 1; }` | `.d, .c { p0: 1; }`, as flat output, and as nested output where `.b` has a declaration or `.c:extend(.d all) {}` is written in place | `EXTEND-SEMANTICS.md` §7a, §8 | not traced: the deferred fold of `.d`'s nested header |
| DF28 | Flat output reads a live variable a rule's body goes on to change at its last value in every nested rule | `.w { $i: 1; @while $i < 3 { .a#{$i} { t: $i; } $i: $i + 1; } }`; also `.w { $i: 1; .a#{$i} { t: $i; } $i: 2; .a#{$i} { t: $i; } }` (`.scss`, `collapseNesting: true`) | `.w .a3 { t: 3; t: 3; }`; `.w .a2 { t: 2; t: 2; }` | `.w .a1 { t: 1; } .w .a2 { t: 2; }`, as nested output writes both | ledger R5 | the flat writer defers a nested rule until its parent's body is done: `packages/core/src/ast/serialize.ts` `walkBody`. Pinned (`it.fails`) in `packages/jess/test/less/extend-interpolated-target.test.ts` |
| DF29 | Nested output writes the declarations of a placeholder no rule extends, without a header, for the second of two adjacent rules of one interpolated name in a `@while` | `.q { o: 1 } .c { @extend .q; } $i: 1; @while $i < 3 { %b#{$i} { t1: $i; } %b#{$i} { t2: $i; } $i: $i + 1; }` (`.scss`, `collapseNesting: false`); it takes an extend somewhere in the sheet | `.q, .c { o: 1; } t2: 1; } t2: 2; }` | `.q, .c { o: 1; }`, as flat output, and as nested output with `@for` or with two different names | ledger X23 (open) | not traced: the walk joins the two rules into one block, and the deferred fold of `packages/core/src/ast/extend/dynamic.ts` takes out the first alone |
| DF30 | A mixin defined in a `@while` body is not found by an `@include` in that body | `$i: 1; @while $i < 3 { @mixin mm { t: 1; } .a { @include mm; } $i: $i + 1; }` (`.scss`, both modes) | `"mm()" is undefined in this scope.` | `.a { t: 1; } .a { t: 1; }`, as in `@for` and `@if` | ledger R20 | not traced |
| DF31 | Flat output leaves the extender off the declarations of an at-rule a mixin, loop or detached ruleset places | `.mx() { @media print { m: 1; } } .btn { .mx(); } .link:extend(.btn) {}` (`collapseNesting: true`) | `@media print { .btn { m: 1; } }` | `@media print { .btn, .link { m: 1; } }`, as nested output gives, and as the same `@media` written in `.btn` gives | `EXTEND-SEMANTICS.md` §8 | not traced. Pinned (`it.fails`) in `packages/jess/test/less/extend-exact-chain.test.ts` |
| DF32 | An extender of a rule in a `(reference)` sheet loses the declarations of the rule's at-rules | `u.less`: `.h { p: 1; @media print { p: 2; } }`; entry: `@import (reference) "u.less"; .y:extend(.h) {}` (both modes) | `.y { p: 1; }` | `.y { p: 1; } @media print { .y { p: 2; } }` | ledger X2 | not traced |
| DF33 | Nested output leaves a placed extender off a rule a written extend raised part way | `.o { .a { .b { p: 1; .c { x: 1 } } } } .y .z:extend(.a .b all) {} .m() { .q:extend(.o .a .b all) {} } .m();` (`collapseNesting: false`) | `.o { .a .b, :is(.y .z) { … } }` | `.o .a .b, .o :is(.y .z), .q { … }`, as with `.q:extend(.o .a .b all) {}` written in place | `EXTEND-SEMANTICS.md` §7a | `packages/core/src/ast/extend/dynamic.ts` `restructureNestedSlots`: a block the walk already raised keeps no landing for a further rise |
| DF34 | Nested output writes a top-level split inside the block a raised rule landed in | `.o { .a { .b { .c { x: 1; .k { y: 1; } } } } } .y .z:extend(.a .b all) {} .x:extend(.o .a .b .c) {}` (`collapseNesting: false`) | FIXED: `.x { x: 1; }` after the `.o` block (was `.o { … .x { x: 1; } }`, which is `.o .x`); pinned in `packages/jess/test/less/extend-source-order.test.ts` | `.x { x: 1; }` after the `.o` block | `EXTEND-SEMANTICS.md` §7b | done: `packages/core/src/ast/extend/dynamic.ts` `splitOff` |
| DF35 | Nested output writes a top-level split after the whole outer block, so it wins over a child rule of the same specificity | `.w { .btn { color: red; .icon { color: blue; } } } .p .q .r:extend(.w .btn) {}` (`collapseNesting: false`) | FIXED: `.p .q .r { color: red; } .w { .btn { … } }` (was last); pinned in `packages/jess/test/less/extend-source-order.test.ts` | ahead of the `.w` block, as flat output has it before `.w .btn .icon` | `EXTEND-SEMANTICS.md` §7b | done: `NestedRulePlan.rootAhead`, `packages/core/src/ast/extend/dynamic.ts` `splitOff` |
| DF36 | An `all` target of several compounds is not found where a parent list, or another extend applied first, holds one of its compounds in an `:is()` | `.a, .b { .t { w: 1; .k { p: 1; } } } .c:extend(.a .t all) {}` (`collapseNesting: true`); `.c3 .c2.c5 { q: 1; } .c2 .c3.c1:extend(.c2.c5 all) {} .c5 .c4:extend(.c3 .c2.c5 all) {}` (both modes) | `:is(.a, .b) .t .k { p: 1; }`; `.c3 .c2.c5, .c3 :is(.c2 .c3.c1)` | with `.c .k`, as nested output gives; with `.c5 .c4`, as the two extends in the other order give | `EXTEND-SEMANTICS.md` §6 (order-independent) | `packages/core/src/ast/extend/match.ts`: only a whole match reads a target through a group (`branchWholeMatch`) |
| DF37 | Nested output loses an extender that an `all` extend makes of a nested `all` extender and its parent, where the target has child rules | `.a { .t { p: 1; .k { q: 1 } } .x.y:extend(.a .t all) {} } .q:extend(.a .x all) {}` (`collapseNesting: false`) | `.a { .t, .x.y { p: 1; .k { q: 1; } } }` | with `.q.y { p: 1; .k { q: 1; } }`, as flat output; without `.k`, or with a plain `:extend(.a .t)`, nested output has it | `EXTEND-SEMANTICS.md` §7a | `packages/core/src/ast/extend/emit.ts` `solveNested` can split such an extender off only without the child rules |
| DF38 | Nested output writes a rule an extend moves out of its parent after the whole parent block, past the siblings and declarations that follow it, so it wins ties it should lose | `.nav { .item { color: red; } .active { color: blue; } } .tab:extend(.nav .item) {}`; `.card { .title { color: blue; } color: red; } .head { &:extend(.card, .card .title); }`; split off the same way: `.link:extend(.btn) {} .btn { &:hover { a: 1; } color: red; .icon { color: blue; &:extend(.link); } }` (`collapseNesting: false`) | FIXED: each at its source position, pinned in `packages/jess/test/less/extend-source-order.test.ts`; was `.nav { .active { color: blue; } } .nav .item, .tab { color: red; }`; `.card, .head { color: red; } .card .title, .head { color: blue; }`; `.btn .icon { color: red; }` last | each block at its source position, as flat output has it: `.nav .item, .tab { color: red; } .nav { .active { color: blue; } }` | ledger C10 (selector coalescing never moves a declaration across another block) | done: `packages/core/src/ast/serialize.ts` `riseOut`, `packages/core/src/ast/extend/rebuild.ts` |
| DF39 | Nested output lets an exact extender reach child rules where its target got its own extend from a mixin | `.m() { &:extend(.b all); } .b { .k { p: 1; } } .x { .m(); } .a:extend(.x) {}` (`collapseNesting: false`) | `.b, .x, .a { .k { p: 1; } }` | `:is(.b, .x) .k { p: 1; }`, as flat output gives, and as `&:extend(.b all)` written in `.x` gives | ledger X2 | not traced |
| DF40 | Nested output loses the state where a child rule extends its own several-class parent with `all` | `.card .btn { &:hover { p: 5; } .lg { &:extend(.card .btn all); } }` (`collapseNesting: false`) | `.card .btn, .card .btn .lg { &:hover, .lg { p: 5; } }`, so a `.lg` that is not hovered matches | `.card .btn:hover, .card .btn .lg:hover { p: 5; }`, as flat output gives | `EXTEND-SEMANTICS.md` §7a | not traced |
| DF41 | A rule that extends its own element from inside a target leaves the target's extenders off it | `@mixin m { li { @extend .c; } } .c { p: 1; li { q: 1; @extend li; } @media print { @include m; } } .q { @extend li; }` (`.scss`, both modes) | `.c { p: 1; } .c li { q: 1; }` | with `.c .q { q: 1; }` | `EXTEND-SEMANTICS.md` §6 | not traced |
| DF42 | A rule whose `&` builds a name cuts an anonymous `@layer` in two, which makes a second layer | `.a { @layer { &__e.x { p: 1; } .c { p: 2; } } }` (`collapseNesting: false`, no extend in the sheet) | `@layer { .a__e.x { p: 1; } } .a { @layer { .c { p: 2; } } }`: the second layer wins whatever the specificity | one layer, `@layer { .a__e.x { p: 1; } .a { .c { p: 2; } } }`, as flat output has one, and as a sheet with an extend now gives | CSS Cascade 5 §6.4.2; `EXTEND-SEMANTICS.md` §7a | `packages/core/src/ast/serialize.ts` `splitsAnonymousLayer` applies where the sheet has extends; let it apply where the layer holds a name-building `&` too |
| DF43 | Flat output moves the declarations of an at-rule nested in a rule ahead of the child rules written before them | `.x { @media print { & { p: 1; } p: 2; } }` (`collapseNesting: true`) | `@media print { .x { p: 2; } .x { p: 1; } }`: 1 wins | `@media print { .x { p: 1; p: 2; } }`: 2 wins, as nested output and as the same rule without the `@media` | ledger C10 | not traced |
| DF44 | Flat output writes the branches of a mixed parent list one by one in an at-rule nested in a rule, so a child rule there scores less than native nesting gives it | `.a .b, .c { @media print { .d { p: 1; } } }` (`collapseNesting: true`) | `@media print { .a .b .d, .c .d { p: 1; } }`: `.c .d` scores (0,2,0) | `@media print { :is(.a .b, .c) .d { p: 1; } }`, (0,3,0), as nested output and as the same child outside the `@media` | ledger O10 | not traced |
| DF45 | Nested output gives a plain extender that is the target's parent the specificity of the parent's whole list | `.c7 .c4, .c5 { &:extend(.c7 .c4 > .c4); > .c4 { p: 1; } } .c5 { p: 2; }` (`collapseNesting: false`) | `.c7 .c4, .c5 { > .c4, & { p: 1; } }`: the `&` scores (0,2,0) for `.c5`, so 1 wins | 2 wins, as flat `:is(.c7 .c4, .c5) > .c4, .c7 .c4, .c5 { p: 1; }` gives | `EXTEND-SEMANTICS.md` §7a | `packages/core/src/ast/extend/relative.ts` writes the parent as `&`; a parent list of mixed specificity needs its branches written outside the block |

## Counting notes

- D12 and D37 are one defect recorded in two places; counted once.
- HIGH (3): D16, D19 (jess half), D25.
- HIGH-R (20 open; D13 FIXED): D1–D11, D14, D18, D20, D21, D23, D24, D24a, D26, D27.
  D19's scss half is folded into D19.
- MEDIUM (7 open; D22 FIXED): D12, D28, D29, D30, D31, D35, D36.
- LOW (6): D15, D17, D32, D33, D34, D38 (D38 is by design).
- Unowned (20 open; D13 FIXED, D22 owner-ruled and FIXED): D1, D2, D3, D4, D6, D7, D8, D10, D15, D16, D17, D18,
  D20, D24, D25, D28, D29, D31, D32, D34.
