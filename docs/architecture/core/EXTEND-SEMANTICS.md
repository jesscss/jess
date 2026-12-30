# Extend semantics (canonical behavior reference)

This is the contributor-facing behavior reference for Jess's `extend` feature —
the sibling of `VARIABLE-RESOLUTION-SEMANTICS.md`. It documents the INTENDED v5
behavior with a worked example for every rule, each lifted from a test fixture.

## Reference policy (read first)

The behavior below is anchored on two references, NOT on the current engine:

1. **The extend fixtures** in less.js `alpha`
   (`packages/test-data/tests-unit/<fixture>/{<fixture>.less,<fixture>.css}`),
   rendered and gated by the Less fixture lane
   (`packages/jess/test/less/all-less.test.ts`) and
   `packages/jess/test/less/extend-exact-oracle.test.ts`, both applying the pending
   golden edits in `packages/jess/test/less/pending-golden-edits.ts`.
   The `alpha` TOP-LEVEL `.css` (with `:is()` compaction) is the intended v5
   output.
2. **Owner-confirmed corrections** in
   `docs/architecture/core/proposed-alpha-corrections/` for the two
   places where alpha's hand-converted NESTED expected output carries a known bug
   (`extend.css`, `extend-exact.css`; see the corrections `README.md`).

Do NOT treat the legacy `tree/extend/**` renderer (`renderRealOracle`) as a
correctness reference — it has known nested-extender bugs. The clean-room engine is
`packages/core/src/ast/extend/` (barrel: `packages/core/src/ast/extend.ts`), split
into `ir` / `compose` / `match` / `plan` / `solve` / `emit`; read it for the feature
surface, not the correctness answer. Engine coverage lives in
`packages/core/src/ast/__tests__/extend-*.test.ts` and
`packages/core/src/ast/extend/__tests__/`, and the cross-`@import` output reference
in `packages/jess/test/less/extend-cross-import.test.ts`.

Every fixture snippet below is `<fixture>.less` → `<fixture>.css` from `alpha`
unless it names a `proposed-alpha-corrections/` file.

---

## 1. What extend is

`extend` merges the selector it is attached to onto every selector that matches
its target, *wherever that target appears in the compiled CSS*. It is the
opposite direction of a mixin: instead of copying the target's declarations into
the extender, it copies the extender's *selector* up to the target's rule.
Matching runs against the **compiled** selectors (after nesting is resolved), not
the source text (`extend.md`, "Essentially the extend looks at the compiled
css").

The `:extend()` clause itself is never emitted — it is stripped before output.

## 1a. Architectural law — extend consumes resolved static shapes (HARD RULE)

Extend runs on the output of the **one** evaluator. By the time extend matches or
rewrites anything, every mixin has already been expanded, every function already
called, every loop already iterated, every variable already resolved, and every
selector already composed — by the single render walk. Extend's whole job is the
last sentence of §1: **extend selectors.** It appends the extender's compiled
selector onto the target's compiled selector list, and does nothing else.

Therefore extend collection and the extend engine (`packages/core/src/ast/extend/**`
and any extend-fact collection in `serialize.ts`) **MUST NOT re-drive evaluation.**
Specifically they may never call — directly or transitively — the evaluator
entrypoints `expandCall` / `expandApply` / `expandReferenceCall` / `expandFor` /
`expandRule` / `forItems` / `bindForEntry` / `activateVariableDeclaration`, nor
re-expand a mixin body, re-run a loop, or re-resolve a selector to discover an
extend placement. A rule inside a mixin-call body or a loop body is reached the
one time the real walk expands it; its extend facts are recorded **at that
moment**, keyed to the slot being emitted. There is no "extend preflight" that
walks the program a second time.

**Why this is not negotiable.** A second evaluation is not merely slow — it is
*unsound*: mixins with side-effecting `@name` reassignment, `::=` optional-shadow,
guard evaluation order, and once-only imports do not produce identical facts on a
second pass, so a cold twin can silently disagree with the real output. It also
scales the whole program's evaluation cost by the number of passes. Extend is a
selector rewrite over already-computed shapes; anything more is a defect. See the
class rule in `.cursor/rules/20-quality-bar.mdc` ("single pass over resolved
shapes") and ledger row X13 in `DESIGN-DECISIONS.md`.

**How the one pass satisfies "compute extends before you emit the target."** A
target can be defined ahead of the extender that augments it, so the augmented
selector list is not known when the target's header is first produced. This is
resolved by a **deferred rewrite**, never by a look-ahead second evaluation: the
walk emits selector headers as addressable slots into the render buffer and records
extend facts inline; after the single walk completes, the extend engine folds each
extender's compiled selector into the target slots (held **by reference** — a
nested `&` holds a reference to the parent's composed selector, it is not
re-flattened per rule); then the buffer is stringified. In nested output the same rewrite also moves and
copies blocks the walk wrote, where a placed rule's re-solved plan restructures it
(ledger X22, §7a); it evaluates nothing. Match-time flattening is
lazy and cached, and only for the selectors that actually participate in a match.

This law is enforced by `extend-evaluator-isolation.test.ts` (a source-frontier
gate: the extend paths may not name an evaluator entrypoint).

## 2. Forms

| Form | Syntax | Notes |
|------|--------|-------|
| Attached to selector (Less) | `.a:extend(.b) {}` | extend clause must be LAST in the selector |
| Space before clause (Less) | `.a :extend(.b) {}` | whitespace allowed |
| Inside a ruleset body (Less) | `.a { &:extend(.b); }` | shorthand for attaching to every selector of the ruleset |
| Inside a mixin definition body (Less) | `.m() { &:extend(.b); }` | carried on the definition (`MixinDefinition.extendInstructions`); each call extends the rule its body lands in, as if written in that rule's body; a call outside every rule extends nothing (ledger X16, J15) |
| Inside a detached ruleset (Less) | `@r: { &:extend(.b); };` | carried on the block (`AnonymousMixin.extendInstructions`); each call — `@r()`, or a mixin calling it as an argument or parameter default — extends the rule it lands in, as a mixin definition's does (ledger X19) |
| Inside an at-rule block (Less) | `.a { @media print { &:extend(.b); } }` | carried on the block (`AtRuleBlock.extendInstructions`); the rule the block lands in extends, inside the block's scope (§8), as if written in that rule's body within the block; a block outside every rule extends nothing (ledger X19) |
| Multiple targets (Less) | `.a:extend(.b, .c) {}` | == two separate `:extend` clauses |
| **Jess statement** | `$extend .b;` / `$extend .b !exact;` | Jess-native body statement — see §4 |

The body form is exactly equivalent to attaching the clause to each selector of
the ruleset (`extend.md` "Extend Inside Ruleset"):

```less
pre:hover, .some-class { &:extend(div pre); }
// ≡
pre:hover:extend(div pre), .some-class:extend(div pre) {}
```

A body-form `&:extend()` parses in every braced Less statement body. One written directly
in a mixin definition, a detached ruleset or an at-rule block is applied by the render walk
where that body lands — the innermost open rule extends, at the walk's scope — so
`@r: { &:extend(.sm); }; .x { @r(); }` gives `.sm, .x`, as does a detached ruleset passed
to a mixin as an argument or a parameter default and called inside `.x`. An `each()`
callback is a detached ruleset each iteration places: `.y { each(@l, { &:extend(.z); }); }`
gives `.z, .y` (lessc 4.9.1 writes `.y` once per item). For a detached
ruleset this is lessc 4.9.1's output (ledger X19). An at-rule block's extend is scoped to the
block (§8): `.a { @media print { &:extend(.a .b); .b { c: 3; } } }` gives
`@media print { .a .b, .a { … } }` while a top-level `.sm` stays unextended. lessc 4.9.1
agrees inside `@media` and `@supports`, but applies one inside `@container` to the whole
sheet, which the §8 scope does not.

In nested output (`collapseNesting: false`, the Less v5 default) a rule that extends a
rule nested inside it is written `&` beside the target (§7a), so the `@media print`
example gives `.a { @media print { .b, & { … } } }`, the same selectors; so does the
inline form `.a:extend(.a .b) { .b { … } }`. A target that a mixin or a detached ruleset
PLACES under a rule block is written the same way (§7a, ledger X22), as
`packages/jess/test/less/mixin-public-semantics.test.ts` asserts.

Grammar: the Jess `$extend` statement is `packages/syntax/jess/jess-parser/src/grammar.ts`
(search `$extend`); the core node is `Extend { target, flag }` with the parsed
`ExtendInstruction { partial }` surfaced in `packages/core/src/ast/nodes.ts` and
consumed by the engine under `packages/core/src/ast/extend/`.

## 3. Exact match (default) vs `all` (partial)

Two matching modes, selected by the `all` keyword:

- **Exact (default, no `all`)** — matches only where the target is the *whole*
  compiled selector. The extender is APPENDED to the matched rule's selector
  list.
- **`all` (partial)** — matches the target *wherever it appears as part of* a
  selector, and substitutes the matched span IN PLACE. In v5 this substitution
  grafts `:is(<matched>, <extender…>)` into the matched compound (see §5).
  `extend.md` calls this "a non-destructive search and replace."

`extend-clearfix.less` → `.css` (FLAT default) shows `all`:

```less
.clearfix { *zoom: 1; &:after { content: ''; display: block; clear: both; height: 0; } }
.foo { &:extend(.clearfix all); color: red; }
.bar { &:extend(.clearfix all); color: blue; }
```
```css
.clearfix, .foo, .bar { *zoom: 1; }
:is(.clearfix, .foo, .bar):after { content: ''; display: block; clear: both; height: 0; }
.foo { color: red; }
.bar { color: blue; }
```

Where the target is the whole compound (`.clearfix`), the extenders simply join
the selector list. Where the target is part of a compound (`.clearfix:after`),
the matched span is wrapped `:is(.clearfix, .foo, .bar):after`.

Exact-match strictness (from `extend.md`, "Exact Matching with Extend" — not
individually fixture-gated here, flagged in §12):

- Leading star matters: `*.class` ≠ `.class`.
- Pseudo-class order matters: `link:hover:visited` ≠ `link:visited:hover`.
- `nth` form matters: `1n+3` ≠ `n+3`.
- Attribute-selector quote type does NOT matter: `[t=x]` ≡ `[t='x']` ≡ `[t="x"]`.

## 4. Jess `$extend` — inverted default + `!exact`

The Jess statement form flips the Less default. Per
`packages/syntax/jess/jess-parser/src/grammar.ts`:

> `$extend <target> [!exact];` — Jess/Sass default is a partial (`all`) match;
> `!exact` flips it to Less's exact match.

So `$extend .b;` behaves like Less's `:extend(.b all)`, and `$extend .b !exact;`
behaves like Less's `:extend(.b)`. `partial` in `ExtendInstruction` is `true`
for `all` (parser flag 0) and `false` for exact. Targets may be a complex/
compound/simple selector (including `&`, interpolation, and namespaced `ns|.sel`)
or a variable reference; a comma list gives multiple targets.

## 5. `:is()` grafting / compaction (v5)

v5's headline divergence from Less 4.x: instead of DUPLICATING the matched rule
once per extender (4.x's expanded form, preserved in each fixture's
`legacy/<fixture>.css`), v5 GRAFTS a single `:is()` group into the matched
compound position.

`extend-clearfix` again: 4.x `legacy` emits `.clearfix:after, .foo:after,
.bar:after`; v5 emits `:is(.clearfix, .foo, .bar):after`. This is why
`legacy/*.css` is NOT a v5 reference.

Two compaction behaviors:

- **Whole-compound match → list append** (no `:is()` needed): `.error, .badError`.
- **Partial (in-compound) match → `:is()` graft**: `:is(.error, .badError).intrusion`.

`extend.less` (NESTED) demonstrates both from one `all` extender:

```less
.error { border: 1px #f00; background: #fdd; }
.error.intrusion { font-size: 1.3em; font-weight: bold; }
.intrusion .error { display: none; }
.badError { &:extend(.error all); border-width: 3px; }
```
```css
.error, .badError { border: 1px #f00; background: #fdd; }
:is(.error, .badError).intrusion { font-size: 1.3em; font-weight: bold; }
.intrusion :is(.error, .badError) { display: none; }
.badError { border-width: 3px; }
```

**Guarded grouping (ledger X3 and O10, both amended by the owner 2026-10-05).**
Extend's own `:is()` groups — the `all` graft and sibling compaction (§7c) — keep
native specificity, matching and
invalid-selector behaviour, by the SAME rule `collapseNesting: 'native'` folds a
nested child list by, and in EVERY output mode (nested, `'native'` and `'compact'`;
extend grouping is not mode-coupled). One module owns that rule:
`packages/core/src/ast/is-grouping.ts` (specificity, the "may this branch sit inside
`:is()`" check, and the partition into groups); the serializer's `opaqueJoin` and
the extend engine both call it.

- Members of one `:is()` share one Selectors-4 §17 specificity. A group that would
  mix specificities splits into equal-specificity groups, gathered across
  non-adjacent members (branch order inside one selector list changes neither the
  cascade nor specificity) and emitted in order of first appearance.
- A member that cannot sit inside `:is()` — a pseudo-element, a pseudo-class outside
  the standard allowlist, a token held as composed header text (its kind would have to
  be read back out of serialized text), an `&` concatenation that does not continue a
  one-simple class, id or type name (`.x&`; `&-x` under `.a.b`) — one that does
  (`&-primary` under `.btn`) stands for that parent's token —, a resolved interpolation
  that holds more than one simple (`@v: ~"x.y"; .@{v}`), or a
  complex member the group does not lead with (ledger X17 records this reading of X3's
  provenance clause) — is written as its own branch where the group was. The
  compound's other simples describe the same element as the matched simple, the one a
  complex member's LAST compound names (owner 2026-10-09: same element ⇒ same
  compound): where the compound opens a top-level header the member is written in
  place, those simples joining its last compound (`.active.btn .icon` +
  `.toolbar .tool:extend(.btn all)` → `.toolbar .tool.active .icon`); anywhere else it
  stays one `:is()` unit where the group was (`.a > .m:is(.c, .p .q).n` →
  `.a > .m:is(.p .q).n`), the position rule a `&` referencing a parent of several
  compounds follows too (ledger J13; `conflict.ts` `placeComplex`). A one-compound member
  joins them in place, and a member that is the whole compound it stands in is written
  in its place. Each joined compound is made valid: the type selector leads and a
  repeated type is written once (`div` + `div.b` → `div.b`, never `divdiv.b`); a member
  that would need two element types or two ids matches no element and is dropped
  (`div.c` + `.p span:extend(.c all)`).
- A group may hold a complex member only where it leads the whole selector: first in
  the head compound of a top-level header. Only there `:is(.t .b).k .box` matches what
  `.t .b.k .box` does; elsewhere a group would let the member's own compounds sit
  across the combinator before it (`.p :is(.x .y)` lets `.x` sit above `.p`). A nested
  header has an implicit `&` before it, so it never leads.
- A group nested in a member (a chained extend, `.j.k:extend(.c all)` then
  `.p .q:extend(.j all)`) is checked as an `:is()` argument first, and again where the
  member lands when the outer group splits: with `.r .s:extend(.j all)` too,
  `.a > .c` gives `.a > :is(.p .q).k, .a > :is(.r .s).k`, never
  `.a > :is(.p .q, .r .s).k`.
- The solve keeps each group whole (later instructions chain through it as one set of
  alternatives); the split happens once, as a header is emitted (`emit.ts`
  `groupedBranches`). Only extend-built groups (`Simple.fold`) split. An authored
  `:is()` and the nesting `:is(parents)` token keep their arms as one list: an arm whose
  extend group split keeps its first alternative there (the one holding the matched
  selector, at the arm's own specificity), and every other alternative replaces the
  whole `:is()` on its own — returned to the list it would raise elements the extend
  never touched (`:is(.c.k, .z) .d` + `#b:extend(.c all)` → `:is(.c.k, .z) .d, #b.k .d`).
  An alternative is written in place in X3's placement (`.p .q:extend(.c all)` gives
  `.p .q.k .d`), except a complex alternative of a one-arm `:is()` that does not lead
  its selector: that `:is()` is one unit (a `&` referencing a parent of several
  compounds, or the author's), so it keeps it — `.a .b { .c & {} }` +
  `#z:extend(.a all)` gives `.c :is(.a .b), .c :is(#z .b)`, never `.c #z .b` (owner
  2026-10-09, ledger J13).
- A `&` is a plain reference to its parent, `:is(parent)` (owner 2026-10-09, ledger
  J13), and extend composes it as the serializer writes it. Under a parent of several
  compounds, the compound that opens the selector writes the parent in place, its other
  simples joined to the parent's LAST compound (`.b { .p { &.q {} } }` and `.q&` are
  both `.b .p.q`, `&-foo` is `.b .p-foo`, `div&` is `.b div.p`); anywhere else the
  parent is one `:is()` unit (`.c &` is `.c :is(.b .p)`, `& + &` is
  `.b .p + :is(.b .p)`, `:not(.c &)` is `:not(.c :is(.b .p))`). A `&` inside an
  `:is()` argument is composed too (`:is(&) .y` is `:is(.b .p) .y`). Extend matches
  that composed selector: `.x:extend(.b .p.q)` reaches `.q&`, and an `all` graft on
  `.x` in `.x { .arrow { &::before {} } }` gives `:is(.x, .y) .arrow::before`, never a
  one-arm `:is(:is(.x, .y) .arrow)::before`. A parent ending with a pseudo-element
  keeps the earlier splice, since `:is()` cannot hold it (O17).
  Under a parent of one compound each simple of the parent can be extended in the child
  too: `button.btn { &:hover {} }` + `button.primary:extend(.btn all)` gives
  `:is(button.btn, button.primary):hover`, and `&:not(&.off)` gives
  `:is(button.btn, button.primary):not(:is(button.btn, button.primary).off)`: the child
  composes under the header its parent is written with (§6).
- An `all` match of a whole authored or nesting `:is()` arm appends the extender to
  that list; the append is extend's own grouping and follows the same guard
  (orchestrator judgment 2026-10-05). The extender joins the list only at the list's
  specificity and where its shape may sit in the `:is()`; otherwise it replaces the
  whole `:is()` on its own, so the authored list keeps its specificity
  (`:is(.c, .z) .d` + `#b:extend(.c all)` → `:is(.c, .z) .d, #b .d`; `.y` joins:
  `:is(.c, .z, .y) .d`; `.a :is(.c, .z)` + `.p .q:extend(.c all)` →
  `.a :is(.c, .z), .a .p .q`).
- A member written as its own branch that leaves a pseudo-element followed by more
  (`.a .c:hover` + `.p::before:extend(.c all)` → `.a .p::before:hover`) gets a RULE OF
  ITS OWN, its declarations written again, in every output mode, nested included
  (orchestrator judgment under owner delegation 2026-10-07, principle O17; the ledger
  O10 split): Chromium drops such a selector and every list holding it. The plan
  records every extended header's suffixed branches (`emit.ts` `extendedHeaderTexts`,
  `suffixedByRule`) — flat, nested and hoisted alike — and both writers split them
  (`serialize.ts` `SplitBlock`, `writeNestedRule`, `splitOwnRules`, inner blocks
  first). A header no extend rewrote is left as written.
- KNOWN GAPS: SCSS `@extend` uses the same Less 4.x expansion, not
  dart-sass's weave — deferred Sass-parity work, tracked with its repro in
  `docs/state/PINNED-DEFECTS-AUDIT.md` ("Deferred, not pinned").

```less
.a > .c { color: red; }
.x:extend(.c all) {}
#b:extend(.c all) {}
.y:extend(.c all) {}
.p .q:extend(.c all) {}
```
```css
.a > :is(.c, .x, .y),
.a > #b,
.a > .p .q {
  color: red;
}
```

**Sibling compaction** — exact extenders that append identical trailing parts are
compacted. `extend-nest.less`:

```less
.button { color: black; &:hover { color: inherit; } }
.submit { &:extend(.button); &:hover:extend(.button:hover) {} }
```
```css
.button, .submit { color: black; }
:is(.button, .submit):hover { color: inherit; }
```

`.button:hover, .submit:hover` compacts to `:is(.button, .submit):hover`.

## 6. Fixpoint — transitive / chained extends

Extend runs to a fixpoint: an extender's produced selector is itself a match
target, so chains resolve fully. From `extend-chaining.less`:

```less
.a { color: black; }
.b:extend(.a) {}
.c:extend(.b) {}
```
```css
.a, .b, .c { color: black; }
```

`.c` extends `.b`; because `.b` became an extender of `.a`, the new `.b`
product matches `.c`'s target and `.c` chains all the way in.

**Order-independent** — the extender may precede the target:

```less
.d:extend(.e) {}  .e:extend(.f) {}  .f { color: black; }
// → .f, .e, .d { color: black; }
```

So is the order of two extends that chain: an extender one extend adds is taken through
every `all` extend, also one that was applied before it was there (`solve.ts` `settleAdded`).

```less
.q:extend(.e all) {}  .e:extend(.a) {}  .a { color: black; }
// → .a, .e, .q { color: black; }
```

**Termination** — fire-once per instruction + value dedup guarantee the fixpoint
halts even on circular references:

```less
// self-referencing is ignored
.u { color: black; }
.v.u.v:extend(.u all) {}      // → .u, .v.u.v { color: black; }  (extender never self-wraps)

// circular (product re-matches the existing extend) still terminates
.w:extend(.w) { color: black; }
.v.w.v:extend(.w all) {}       // → .w, .v.w.v { color: black; }

// classic circular reference — each block collects all three
.x:extend(.z) { color: x; }
.y:extend(.x) { color: y; }
.z:extend(.y) { color: z; }
// → .x,.y,.z {color:x}  .y,.z,.x {color:y}  .z,.x,.y {color:z}
```

Cross-`@import` closure resolves through the import boundary
(`extend-cross-import.test.ts`, reference = real less@4): `.a:extend(.b)` in main +
`.b:extend(.c)` in the imported sheet yields `.c, .b, .a { color: red; }`.

Targets are graph-wide: a rule of an imported sheet is a target for an extend anywhere
in the import graph, whether or not that sheet has an `:extend()` of its own
(`@import "t.less"; .x:extend(.sm) {}` with `.sm` in `t.less` → `.sm, .x { … }`), subject
to the same `@media` scoping as inlined rules (§8). An extend inside a mixin or loop body
counts like any other. The zero-extend fast-reject is per import GRAPH, never per
document: a graph with no extend plans nothing and records nothing in the render walk
(jess#349). A sheet imported inside a ruleset is never planned; when nothing else in the
graph extends, a statically addressed one is loaded before the walk only to learn whether
it carries an extend the walk must record (one admission scan of the sheet, which an
extend-free document pays too; a parse-time "has an extend" fact on the sheet would make it
O(1)), and one imported through an interpolated path, whose sheet only the walk can
address, arms the walk recorder outright. When no rule the walk recorded can meet an extend
target the deferred fold re-solves nothing. Interpolated selectors are covered by §10.

A rule a mixin call places (a ruleset called as a mixin, a detached ruleset's call and
a Jess `$apply` included; each call or application is its own placement), or a loop or `$if`/`$while` body places — or an `@import` inside a ruleset,
which runs as that ruleset's body (`.wrap { @import "t.less"; }` → `.wrap .sm`; ledger
A2's source fold, N10's splice at the import position) — extends and is extended where
it lands: as its selector composed under the rules it is placed in, in the `@media`
scope it is placed in (§8), once per placement:

```less
.m() { .p { &.q, &.r { a: 1; } } }
.m();
.x:extend(.p.q) {}
// → .p.q, .p.r, .x { a: 1; }

.a { .p { a: 1; } }
.z { .a(); }
.x:extend(.z .p) {}
// → .a .p { a: 1; }  .z .p, .x { a: 1; }
```

A body-form extend the called definition carries — written directly in a mixin
definition's body, or in the body of a ruleset called as a mixin, with or without
parentheses — extends the rule the call's body lands in, as if written in that rule's
own body (ledger X16, J15; lessc copies the Extend into the caller). An inline `:extend()`
on a called ruleset's selector stays that ruleset's own.

```less
.m { &:extend(.sm); c: d; }
.sm { b: 2; }
.x { .m; }
// → .m { c: d; }  .sm, .m, .x { b: 2; }  .x { c: d; }
```

An interpolated selector in such a body is a target part by part, like any other (ledger
X7 as amended): with recording armed the walk resolves it once, structurally, and both the
header and the recorder read that resolution (`serialize.ts` `resolvedSelectorList`). A
lone `@{name}` selector (it may expand to a captured selector list) or a resolved `&` the
template did not write is still held as its composed text and matched whole.

Nested output (`collapseNesting: false`) has known gaps; flat output is right in each, and
each is recorded with its repro in `docs/state/PINNED-DEFECTS-AUDIT.md` ("Deferred, not
pinned"):

- A placed EXTENDER folds in as its composed selector (`.a { .m(); } .b { .m(); }` →
  `.sm, .a .x, .b .x`). A placed TARGET follows the nested-output rules of a target
  written in its rule (§7a, ledger X22; DF6 FIXED): `.m() { @media print { &:extend(.y .z);
  .z {…} } } .y { .m(); }` gives `.z, &` as `.y { @media print { &:extend(.y .z); .z {…} } }`
  does, and a rule of a `(reference)` sheet imported inside a ruleset is revealed under its
  extender (`.wrap { @import (reference) "t.less"; }` + `.x:extend(.wrap .sm) {}` →
  `.x { b: 2; }`). A rule the walk wrote STATICALLY moves too when a walk-recorded extender
  flattens it, or splits off at the top (`.m(){ &:extend(.a .b); } .a { .b { y: 1 } } .x { .m(); }`
  gives `.a .b, .x`; DF9 FIXED).
- A match of a nested rule's whole selector by a top-level extender that shares none of
  the rule's parent levels is dropped (`.w { .k { k: 1; } } .w .y:extend(.w .k) {}` →
  `.w { .k { … } }`; flat `.w .k, .w .y`). An extender nested under the same parent folds
  in as its own-local remainder (`.w { .y { &:extend(.w .k); } .k {} }` → `.w { .k, .y {…} }`),
  and the parent itself as `&` (§7a). An inline extend on one selector of a list
  (`.y:extend(.y .z), .q { .z {…} }`) is dropped: `&` would also cover `.q` (DF7).
- An `all` extender folded into the header of a rule with child rules joins the header
  list even when its specificity differs, and native CSS nesting reads that list as one
  `:is()` for the children, so they gain the extender's specificity
  (`.b.k { a: 1; .p { m: 1; } } #x:extend(.b all) {}` → `.b.k, #x.k { … .p {…} }`, where
  `.b.k .p` scores (1,2,0) instead of (0,3,0)); X3's guard holds in the header itself
  only. Flat output writes the same thing, `:is(.b.k, #x.k) .p` (owner 2026-12-30: "the goal
  is that "collapsed" matches exactly like un-collapsed would"): a rule nested output keeps
  in place is flattened by composing its nested header under the header its parent is
  written with (`emit.ts` `flattenUnder`). A rule whose `&` builds a name (`&-icon`) keeps
  its own flat solve, since an extend adds no built name; so does a rule of a `(reference)`
  sheet.

Extend across `@compose` follows Sass module semantics (ledger X14): the composing
sheet's extend reaches the composed module's rules, and a module's extend reaches only
the module and what it composes — never the composing sheet's rules. A module is one
module however many sheets compose it, so the extends of every sheet that composes it
reach it, whichever loaded it first (`extend-cross-import.test.ts`).

## 7. Nested / ruleset-scoped extends

Extend matches nested (compiled) selectors and can be authored from any nesting
depth. `extend-nest.less`:

```less
.sidebar { width: 300px; background: red; .box { … } }
.sidebar2 { &:extend(.sidebar all); background: blue; }
.type1  { .sidebar3 { &:extend(.sidebar all); background: green; } }
.type2  { &.sidebar4 { &:extend(.sidebar all); background: red; } }
```
```css
.sidebar, .sidebar2, .type1 .sidebar3, .type2.sidebar4 { width: 300px; background: red; }
:is(.sidebar, .sidebar2) .box, :is(.type1 .sidebar3, .type2.sidebar4) .box { … }
.sidebar2 { background: blue; }
.type1 .sidebar3 { background: green; }
.type2.sidebar4 { background: red; }
```

The extenders' compiled complex selectors (`.type1 .sidebar3`,
`.type2.sidebar4`) join both the header list and the nested `.box` rule's `:is()`
graft — in their own group, since they score `(0,2,0)` where `.sidebar` and
`.sidebar2` score `(0,1,0)` (§5 guarded grouping). The graft leads the selector, so
the complex member keeps its matching inside `:is()`.

### 7a. NESTED-mode re-nesting, shared-prefix strip, flatten triggers (LANDED)

NESTED mode does NOT re-derive extend semantics — it RE-NESTS the correct FLAT
result (`emit.ts` module JSDoc is the canonical statement of these rules). A rule
STAYS nested and its extend rewrites the local selector in place, with three refinements:

- **Shared-prefix strip** (`relativizeExtender` / `sharedPrefixLen` in `relative.ts`). A
  folded-in extender that shares an ancestor `Level` with its target (identity-shared
  by the plan walk) drops the shared levels and contributes only its own-local
  remainder — `.attributes .attribute-test` folded into `.attributes [data="test"]`
  surfaces as the sibling `.attribute-test`. A top-level extender (no shared ancestor)
  is unchanged; the strip is capped at parent depth so a self-extend never slices empty.
  A level the render walk recorded (an at-rule block's extend, a placed body) or an
  inline extender's narrowed level is its own object, so an equal selector list shares
  as identity does. An extender that IS the parent has no remainder: where it replaces
  the whole selector it is written `&` (`.y { &:extend(.y .z); .z {…} }` →
  `.y { .z, & {…} }`; an exact one splits off a target with children as `& {…}`);
  where it replaces part of the own-local selector (a sub-compound `all` match) it keeps
  its own last compound, since that part sits below the parent
  (`.y { &:extend(.z all); .z.k {…} }` → `.y { :is(.z, .y).k {…} }`, i.e. `.y .y.k`).
  A remainder that opens with a combinator, names the parent or holds an ancestor of its
  own (`> .c`, `&.c`, `.m .c`, whose `.m` is below the parent too) loses its meaning
  without the parent, so it keeps it as `&` and is placed as flat output places the full
  path: `.p { .a .b {…} > .c { &:extend(.b all); } }` writes
  `.p { .a .b, & .a :is(& > .c) {…} }`, where flat output writes `.p .a :is(.p > .c)`.
  The header's own `&` is written out because a selector that holds a `&` gets no implicit
  one (css-nesting-1), and the extender's because a relative selector is invalid in
  `:is()` (selectors-4). Where one leading `&` is all that is left it is dropped (`> .c`).
  Where `&` is not the extender's parent (the target nests deeper) or cannot spell it
  (`&-c`), the extender keeps its full path: `.p { .q { .b, :is(.p > .c) {…} } }`.
  In both modes an extender that ends with a pseudo-element keeps it out of the `:is()`,
  which cannot hold one, after the compound's other simples: `> .c::after` writes
  `& .a :is(& > .c)::after` for `.a .b` and `.a:is(& + .c)::after` for `.a.b`. So it selects
  exactly the elements it would without the pseudo-element: for `.b`, `+ .c::after` writes
  `& :is(& + .c)::after`, as `+ .c` writes `& :is(& + .c)`. Where another compound follows
  the target (`.a .b .d`, or a child rule of `.a .b`) it adds nothing: no element matches,
  and a browser drops the whole rule for an invalid branch. Where only a pseudo-element
  follows, the two are written together in a rule of their own, since a browser may not
  support the pair: `.t::before` by `.c::part(x)` writes `.c::part(x)::before`.
  A pseudo-element the extender's author wrote before a compound of its own is kept
  (`:host ::ng-deep .mat-btn`): only where the extend would put the compound after it is the
  extender left out.
  Flat output writes the same context once where it splices an extender in place of
  the target (`relative.ts` `sharedContext`): `.attributes .attribute-test`, never
  `.attributes .attributes .attribute-test`. The rule (PINNED-DEFECTS DF8,
  orchestrator judgment under owner delegation 2026-10-07): the extender stands for
  the target where it appears, so `A T` extended by `A R` is `A R` (what
  `A :is(A R)` matches) and by `A` itself is `A A_last`; one answer in both modes. A
  child or sibling join reduces the same way, by the narrower of the target's and the
  extender's combinators when both are ancestor combinators (` `, `>`) or both sibling
  ones (`+`, `~`): `.a { > .t {…} > .r { &:extend(.t all); } }` and
  `.a { .t {…} > .r { &:extend(.t all); } }` write `.a > .r`, never `.a > .a > .r` or
  `.a .a > .r`; a mixed join (`~` against `>`) does not reduce and is written in full.
  The target's join must still hold for the extender's last compound: `.p { > .t {…}
  > .d > .c { &:extend(.t all); } }` writes `.p > :is(.p > .d > .c)`, since `.p > .d > .c`
  would reach a `.c` that is no child of `.p`. Siblings have one parent, so behind `>` or
  `~` an extender whose other compounds are all siblings reduces: `.p > .t` by
  `.p > .d + .c` is `.p > .d + .c`. A nested header and an extender from outside its parent
  can name one class at two levels, so they share it only where that is one element:
  `.p { .a .t {…} }` by `.a .q .c` writes `.a :is(.a .q .c)`.
  An extender that says MORE about the target's context stands for both (`relative.ts`
  `statesContext`): `.card .title` by `.card.open .head` is `.card.open .head`, since a
  `.card.open` is a `.card`, and nested output writes `.card { .title, &.open .head {…} }`.
  Written `.card :is(.card.open .head)` it would select the same elements one class too
  strongly, and override the extender's own declarations. For a descendant target the
  context may come later in the extender, before a descendant or child join: `.nav .lnk` by
  `.dark .nav .alt` is `.dark .nav .alt`. A name built on the parent (`.card-in .x`) says
  nothing about it.
- **Flatten triggers** — a rule (and its descendants) FLATTEN to a top-level block when
  the match CROSSES the `&` (the parent-context ↔ child-appended-compound join), which
  nested structure cannot express locally:
  - **trigger B** — a NESTED rule that itself carries `:extend()` (its extender
    contribution incorporates the parent context).
  - **trigger P** — a NESTED rule whose PARENT is aliased by an `all`-extender whose
    target does NOT also match the child's own local compound (foreign parent-context
    alias, e.g. `.sidebar2:extend(.sidebar all)` reaching `.sidebar .box`). A UNIFORM
    alias that also rewrites the child's own compound does NOT cross → stays nested.
  - **trigger X** — a NESTED rule whose whole composed complex is matched EXACTLY by an
    extender that does not descend from its parent (hoisted whole-complex sibling).
    An exact match into a rule with children does not fire it: the extender splits
    off (§7b).
  - **trigger A** — a rule (top-level included) one of whose at-rule blocks holds an
    extend, in its own scope, that reaches the rule's declarations written in that
    block (§8). Always `'collapse'`: only the flat writer's bubbled block carries it.
    Where only the deferred fold learns of that extend, the walk has written the rule with
    its children nested in it, so an exact extender splits off there too (§7b).
  A flatten whose subject STILL HAS surviving nested children RE-NESTS the corrected
  subtree under its hoisted header (`emit.ts` `'renest'` mode) rather than composing
  the children flat (`'collapse'`, which cascades to descendants). A trigger-P/X
  flatten's header is the full flat composition, so the rule rises out of EVERY
  enclosing rule block (`hoistBubble` = its nesting depth); rising one block left
  `.a { .b, .c { e } }` + `.d:extend(.a .b e)` as `.a { :is(.a .b, .a .c) e, .d {…} }`,
  which needs two `.a` ancestors. An at-rule it rises out of is not a rule block but
  goes with it: `.a { @media q { .b, .c { e {…} } } }` emits `@media q { … }` beside
  `.a`. An exact extender of a re-nested rule splits
  off it (§7b), since the new header carries the children. Only a sub-span match that crosses the `&`
  (`emit.ts` trigger C, the per-boundary hoist) keeps outer ancestors as wrappers.
  A compound an `&` joins to its parent's is part of both, so a target that takes a part of
  each crosses there, whether it has one compound or several: `.card { .btn { &.lg {…} } }`
  by `.link:extend(.btn.lg all)` is `.card { .btn.lg, .link {…} }`. The rule rises out of
  every block it holds a part of, `.btn`, and stays in `.card`.
  It keeps no wrapper where an extend of an extender gives a selector the wrappers do not
  begin: `.page { .card { .btn {…} } }` by `.link:extend(.card .btn all)` and
  `.nav .link:extend(.page .link all)` is `.page .card .btn, .page .link, .nav .link {…}`.
  Flatten only when there is no shared prefix to strip and the match crosses;
  otherwise the local rewrite / prefix strip keeps the rule nested.

**A raised rule is written at its source position (ledger C10).** The rule blocks it rises
out of close before it, with the at-rules between written again around it, and open again
for what follows it, so a declaration never moves across another block:
`.nav { .item { color: red; } .active { color: blue; } } .tab:extend(.nav .item) {}` gives
`.nav .item, .tab { color: red; } .nav { .active { color: blue; } }`, and an element with both
classes is blue, as in flat output. A block with nothing in it on one side of the rule is not
written on that side. The walk writes it so where the plan is known (`serialize.ts`
`riseOut`, which a name-building `&` uses too), and the deferred fold where it is not
(`extend/rebuild.ts`). Each anonymous `@layer` block is a layer of its own (CSS Cascade 5
§6.4.2), so it cannot close and open again: in a sheet with extends it is written once, outside
the rules it is in, with those opened inside it: `.a { @layer { .b {…} .c {…} } }` with
`.t:extend(.a .b)` gives `@layer { .a .b, .t {…} .a { .c {…} } }`.
A rule an enclosing one has risen out of is closed there, so it is not opened inside the
`@layer`, but a rule raised in it still counts it among the levels it rises. A name built
with `&` in a raised rule is composed against every parent it is written in, as outside an
extend: `.card { .btn { &-icon {…} } }` with `.link:extend(.card .btn all)` writes
`.card .btn-icon {…}`.

Known cost: every block around a raised rule is written again, so output grows with depth
where raised rules alternate with siblings: 200 of them 12 levels deep take a sheet from
34.5 KB to 106.6 KB. The remedy, if a real sheet needs it, is to reopen only where what
follows may tie the raised rule, the test `tiesChild` makes for splits (§7b).

**A placed target is written as a written one (ledger X22, Claude's decision under owner
delegation 2026-10-29).** A rule a mixin call, a detached-ruleset call, an `@if`/`@else` or
loop body, or an `@import` inside a rule places — `(reference)` included — takes exactly the
rules above and §7b: the same flatten triggers, re-nesting, shared-prefix strip and split.
Nested output never drops an extender that flat output applies:
`.m(){ .b{ y:1; .c{ x:1; } } } .a{ .m(); } .q:extend(.a .b){}` writes `.q { y: 1; }` beside
`.a`, as `.a{ .b{ y:1; .c{ x:1; } } }` does. The reasons are recorded with X22: placement
is evaluation, which does not depend on nesting (V19); nested output re-nests the flat
result, so where a rule came from cannot change it; the source gives the author no way to
tell the two apart; a dropped extender changes what the CSS matches in one output mode
only; and the static target already flattens to the same shape. The placed rule's plan is
known only once the deferred fold has re-solved, so the fold restructures the output the
one walk wrote, evaluating nothing (§1a): the walk records the extents of the rule's block
and of the blocks around it, and its declarations' chunk ranges; the fold writes the output
again once, closing and opening those blocks around the rule and copying the declarations,
source-map positions carried (`extend/dynamic.ts`, `extend/rebuild.ts`). A rule of a `(reference)` sheet
imported in a rule is written as a reserved block and goes when nothing reveals it; a rule
under one an extender reveals is written under the extender (`.wrap { @import (reference)
"t.less"; } .x:extend(.wrap .sm all) {}` with `.sm { b: 2; .in { c: 3; } }` gives
`.x { b: 2; .in { c: 3; } }`). A moved block keeps the indent the writer gave a value's
continuation lines where it was written (PINNED-DEFECTS-AUDIT DF11).

### 7b. Exact-extender-into-children SPLIT (LANDED)

An EXACT extender folds into a target's block header ONLY if the block has no
surviving nested children (exact never propagates into sub-parts). If it HAS children,
the extender SPLITS to a SEPARATE sibling rule carrying only the target's DIRECT
declarations, with those of the at-rules written in it, each in its at-rule and in the
target's order (dropped if empty) — it does not leak into the children, nor into a rule
written in one of those at-rules: `.btn { p: 1; .k {…} @media print { p: 2; .j {…} } }`
extended by `.link` gives `.link { p: 1; @media print { p: 2; } }`. `all`-extenders
fold into the header and DO propagate to children. This is the corrected form gated
against `proposed-alpha-corrections/{extend.css,extend-exact.css}`, superseding alpha's
hand-converted leak (see §12.1).

What extends an exact extender goes where that one does, `all` or not: with
`.b { x: 1; .k {…} } .a:extend(.b) {} .q:extend(.a) {}` both `.a` and `.q` get `x: 1` and
neither gets `.k` (`solve.ts` `splitExact`, `emit.ts` `solveNested`).

An exact extender that is one of the rule's own selectors does not split: the rule has it
already, children included. `.t { x: y; &:extend(.t); .k {…} }` is written as it stands,
and so is `.a, .b { …; .k {…} }` where `.a` and `.b` extend each other
(`extend/relative.ts` `foreignBranches`).

The split's header is the extender's own header. In nested output an extender that
shares the target's parent is written relative to it, beside the target; one
that does not share every ancestor of the target has a top-level header, so its
block rises out of every rule block the target nests in, staying inside the
at-rules it nests in (`emit.ts` `NestedRulePlan.rootSplits`): `.a { .b { y: 1; .c { x: 1 } } } .q:extend(.a .b) {}` writes
`.q { y: 1; }` beside `.a`. Flat output folds the same extender into the target's
block, which has no child rules there: `.a .b, .q { y: 1; }`.

The split follows the target's block. Where a child rule may have the extender's
specificity, which of the two is written last decides (`solve.ts` `tiesChild`), so the
declarations a child rule follows are written for the split before that child, as flat output
has them. Those before the first child rule go ahead of the block, which stays whole:
`.btn { color: red; .icon { color: blue; &:extend(.btn); } }`
gives `.btn .icon { color: red; } .btn { color: red; .icon { color: blue; } }`. For later ones
the block closes before the child and opens again, as around a raised rule (§7a):
`.link:extend(.btn) {} .btn { &:hover { a: 1; } color: red; .icon { color: blue; &:extend(.link); } }`
gives `.btn { &:hover { a: 1; } color: red; } .link { color: red; } .btn .icon { color: red; }
.btn { .icon { color: blue; } }`. Where no child rule may tie, the block is cut only where a
rule raised out of it closes it anyway. A split stands in the blocks and at-rules its rule
stands in, whatever child it precedes: the at-rules in the rule itself hold the split's
declarations only where they held the rule's. The writer
records what each such block holds, and every split is copied from that once the walk is
done (`extend/dynamic.ts` `splitOff`), so nothing is evaluated twice.

### 7c. Sibling `:is()` compaction, guarded (LANDED)

`siblingCompact` / `tryMergeSiblings` / `mergeCompoundsToIs` (`emit.ts`) compact whole
sibling branches differing in exactly ONE compound into `:is(...)` at that position
(`.button:hover, .submit:hover` → `:is(.button, .submit):hover`), with three guards:

- Single-compound rows merge only when they share a trailing suffix — two whole
  branches sharing NOTHING (`.ext8.ext9` / `.fuu`) stay a comma list.
- Multi-segment (descendant-complex) rows compact only under a shared parent-composition
  prefix (`allowMultiSeg`, a flattened nested rule's hoisted header); a TOP-LEVEL rule's
  own header keeps `.foo .bar, .foo .baz` as a comma list (never `:is()`-collapsed).
- The merged group is an extend group, so it follows §5's guarded grouping (ledger
  X3, amended by the owner 2026-10-05) in every output mode: `.button:hover, #submit:hover` stays a comma list, and
  `.arrow::before` / `.arrow::after` never share an `:is()`. A leading extend group on
  either side flattens into the merge; an authored or nesting `:is()` joins it as one
  member, so emission never splits a selector the author wrote. A lead already in
  the group joins it once (`#b.x` reached twice is one `#b`).

Compaction is not mode-coupled either: a top-level rule the extend changed compacts
its header the same way in nested output (its `nestedPlan` header) as in flat
output (`flatByRule`).

The NESTING fold is mode-coupled, and an extended header keeps it (orchestrator
judgment 2026-10-05): in a nested rule's extended, flattened header the branches its
own child list produced fold by `collapseNesting` exactly as the serializer folds the
unextended rule (ledger O10; `'compact'` unguarded, `'native'` and the nested output's
hoisted headers by specificity), while the branches the extend added keep to the
guarded grouping above. `.t { th, .x {} }` + `.foo:extend(.t th)` is
`.t :is(th, .x), .foo` under `'compact'` and `.t th, .t .x, .foo` under `'native'`;
`#y:extend(.x all)` on the same rule gives `.t :is(th, .x), .t #y` under `'compact'`
(`emit.ts` `nestingFold`).

## 8. `@media` scoping — v5 does NOT merge media

An extend inside `@media` only matches selectors in the SAME (or a descendant)
media scope; it does not reach the top level or a sibling media. A TOP-LEVEL
extend reaches everything, including inside nested media. `extend-media.less`:

```less
.ext1 .ext2 { background: black; }
@media (tv) {
  .ext1 .ext3 { color: inherit; }
  .tv-lowres :extend(.ext1 all) { background: blue; }
  @media (hires) {
    .ext1 .ext4 { color: green; }
    .tv-hires :extend(.ext1 all) { background: red; }
  }
}
.all:extend(.ext1 all) {}
```
```css
:is(.ext1, .all) .ext2 { background: black; }
@media (tv) {
  :is(.ext1, .tv-lowres, .all) .ext3 { color: inherit; }
  .tv-lowres { background: blue; }
  @media (hires) {
    :is(.ext1, .tv-lowres, .tv-hires, .all) .ext4 { color: green; }
    .tv-hires { background: red; }
  }
}
```

Note the top-level `.all` reaches every scope; `.tv-lowres` (in `@media (tv)`)
reaches `tv` and its descendant `hires` but NOT the top-level `.ext2` rule.
Crucially, v5 keeps the nested `@media` blocks nested — it does NOT merge/flatten
them (contrast Less 4.x, which merges `@media (tv) and (hires)`).

The scope is the placed one, across `@import`: an imported sheet's `@media` blocks
scope its extends exactly as if the sheet were inlined, and an import inside an at-rule
block (including the `@import "x" screen;` form) places the whole sheet in that block's
scope. So `@media print { .x:extend(.sm) {} }` in one imported sheet does not reach a
top-level `.sm` in another, while `@media print { @import "t.less"; .x:extend(.sm) {} }`
extends the imported `.sm` (`extend-cross-import.test.ts`).

A mixin call is placed the same way: `@media print { .m(); }` puts the rules and extends
of `.m()`'s body in the `print` scope, wherever `.m()` is defined.

An at-rule nested in a rule is a scope nested in the rule's, so an extend that reaches
the rule reaches the at-rule too. Flattened, the at-rule is written outside the rule
with the rule's selector inside it (bubbling), and that selector is the rule's EXTENDED
header (orchestrator judgment under owner delegation 2026-10-07):
`.a::before, .b { &:hover { @media print { x: 1 } } } .q:extend(.b:hover all) {}` gives
`@media print { .a::before:hover { x: 1 } .b:hover, .q { x: 1 } }`, in every output
mode, and lessc 4.9.1 also writes `.q` there. The walk keys the extended header by the
context the rule's body walks under (`serialize.ts` `Emit.extendedContexts`,
`emitBubbleBody`); while the walk records extends, the bubbled header is a slot of the
rule open on the recorder's path, which the deferred fold rewrites with the rule's own
(`recordDynExtendSlot`), so a rule a mixin call places gets it too. A rule nested output
hoists for an extend composes its body against the context it was written under
(`emitHoisted`), so its bubbled at-rule keeps the rule's
ancestors (`.a { .b { @media print {…} } }` → `@media print { .a .b, .q {…} }`). An
extend in a sibling at-rule's scope does not reach it.

The declarations an at-rule block written in a rule holds are the rule's, in the
at-rule's scope, so an extend written in that scope reaches them too (lessc 4.9.1
writes the same): `.b { @media print { y: 1; .q:extend(.b) {} } }` gives
`@media print { .b, .b .q { y: 1; } }`, beside what an extend from outside adds.
The plan records each such block (`plan.ts` `PlanBubble`; the import planner records
an imported sheet's, `planImportedStaticExtend`) and solves its header only
when an instruction's scope ends in an at-rule between the rule and the block
(`emit.ts`, `ExtendResults.bubbleHeaders`, read by `serialize.ts` `emitBubbleBody`).
Nested output cannot write that fold in the at-rule's implicit `&` block, so the
rule is written as flat output writes it (`emit.ts` trigger A). **Known gap (open,
follow-up):** a rule a mixin call or loop places is recorded by the render walk, not
the static plan, so its at-rule's own extend is not folded there
(`.m() { .b { @media print { y: 1; .q:extend(.b) {} } } } .m();` keeps `.b` alone;
lessc 4.9.1 writes `.b, .b .q`). So is a rule whose name the walk alone can read (§10).
Folding it needs the walk to record the block as a
bubble and its slot to read `bubbleHeaders`, and nested output would need the
restructuring the deferred rewrite does not do (§1a).

## 9. Compound / complex / combinator targets

The target can be a compound, a complex selector, or carry combinators, and each
combinator is significant. `extend.less`:

```less
.ext8.ext9 { result: add-foo; }
.ext8 .ext9, .ext8 + .ext9, .ext8 > .ext9 { result: bar-matched; }
.fuu:extend(.ext8.ext9 all) {}
.buu:extend(.ext8 .ext9 all) {}
.zap:extend(.ext8 + .ext9 all) {}
.zoo:extend(.ext8 > .ext9 all) {}
```
```css
.ext8.ext9, .fuu { result: add-foo; }
.ext8 .ext9, .ext8 + .ext9, .ext8 > .ext9, .buu, .zap, .zoo { result: bar-matched; }
```

`.fuu` (compound `.ext8.ext9`) joins only the compound rule; the descendant/
adjacent/child targets each match their respective combinator form.

## 10. Pseudo / attribute / interpolated targets

- **Pseudo target** — `.submit { &:hover:extend(.button:hover) {} }` → the
  `.button:hover` rule gains `.submit:hover` (§5, sibling-compacted to `:is()`).
- **Attribute target** — `extend-selector.less` extends `[data="test"]`,
  `[data]`, and an interpolated `[data=@{attr-data}]` (resolving to
  `[data="test3"]`):
  ```css
  [data="test"], .attribute-test { extend: attributes; }
  [data], .attribute-test2 { extend: attributes2; }
  [data="test3"], .attribute-test { extend: attributes2; }
  ```
- **Interpolated selectors** — a rule whose selector is interpolated (`.@{v} {}`,
  `.c-@{n} {}`) IS an extend target once resolved, at the root, in imported sheets and
  in mixin/loop bodies alike (ledger X7, amended by the owner 2026-10-05, as lessc 4.9.1
  behaves; it closes X15). 4.x `extend.md`'s "Extend is not able to match selectors
  with variables" is superseded. Whenever the import graph has an extend, the root's
  rules and a planned imported sheet's are resolved before planning (the sheet's in its
  own frame under its importer's) and written as resolved, so both output modes see the
  resolved rule, nested targets included; a selector that does not resolve there, and
  every rule of a sheet the walk places (inside a ruleset or a placing body), is recorded
  by the render walk where it lands. An interpolation glued onto a class or id name
  continues that name when the value starts as a name: `.c-@{n}` with `@n: 1` is the one
  class `.c-1`, as the parser keeps `.a.c-@{n}`'s `.c-@{n}` one token, while a value that
  opens with a delimiter starts a simple of its own (`@v: ~".b"` makes `.a@{v}` the two
  simples `.a.b`).
  A class or id glued after an interpolation is a simple of its own, at the head of a
  rule's selector as anywhere else, so `.x:extend(.c-1 all)` reaches `.c-@{n}.k`. An
  inline `:extend` parses on any interpolated selector branch and extends from the
  resolved branch (`@{s} .r:extend(.z)`, `div @{s}:extend(.z)`, and a branch that is
  one interpolated simple: `@{s}:extend(.z)`, `.@{v}:extend(.b)`, `@{s}.r:extend(.z)`,
  `.z, .p .q` under `.p`). The pre-pass that resolves a rule's selector points the
  inline extend at the resolved branch (`resolveSelectorInterpForExtend`). It resolves
  each branch to the branches the header writer writes for it, so the plan reads the
  header the document has with or without an extend: a lone `@{list}` naming a
  selector list is one branch per selector (ledger O8(a)), and a list continuing a
  name (`.col-@{sizes}`, `#{&}__title`) one branch per selector it multiplies into,
  its other simples and `&` kept as tokens. So `@{list}:extend(.z)` with
  `@list: selector(.q, .w)` writes `.z, .q, .w`, `.y:extend(.col-sm)` extends
  `.col-@{sizes}` with `@sizes: sm, md` (and `.y:extend(.b.col-sm)` extends
  `.b.col-@{sizes}`), and `@{list} { .c {} } .y:extend(.c all)` writes
  `:is(.q, .w) :is(.c, .y)` flattened. A `&` in such a selector is the rule's
  parent, as in the walk. Flattened by an extend in collapsed output, the header
  folds as it does with no extend: a lone list under a parent stays one `:is()` unit
  (`.toolbar :is(.btn, .button), .link`). A lone list's selectors are each held as
  text and matched whole, as a lone `@{sel}` is (ledger X7 known gap): `@s: selector(.a .b, .c)`
  with `.z:extend(.b all)` misses `.a .b`. A branch the pre-pass cannot resolve keeps no text, so an
  extend from it — inline, body-form, or from a rule nested under it — is skipped,
  never written as an empty or parentless extender (`.z, {`, `.z, .c {`), which would
  drop or widen the target's rule (ledger O17; `extend/plan.ts` `writableLevel`).
  Placed by a mixin call or loop, the walk records a lone list or a multiplied branch
  from its written header, as opaque text: at the root it is a target (`.z, .q, .w`),
  and nested under a rule in a mixin body it is not yet a target part by part.
  (See §12 for the interpolated-attribute extend in `extend-selector`.)
- **Interpolated targets** — `:extend(.q@{v})` and `@extend .q#{$v}` read the target as a
  rule's selector `.q@{v} {}` is read, with the variables of the place the extend is
  written, and then match as the same target written out. An inline extend reads the scope
  its rule is written in; a body-form one reads its body's. An extend in a mixin, loop or
  detached ruleset reads its target once for each run of the body (`readWalkTarget`), so a
  mixin called with `b` and then `c` extends `.qb` and `.qc`. One on the root spine, or in
  a planned import, is read before planning (`resolveSelectorInterpForExtend`); a target
  that does not read there is left to the walk. The walk records a body's extend before it
  runs the body, so a target that still does not read (it names a `$v` the rule sets, or a
  variable a called mixin sets) is read once more when the walk is done. What fails then is
  the error the same selector gives: an undefined name, or a variable that holds a mixin
  call. A rule that never runs reports nothing.
  KNOWN GAPS: a value is held as text, as in a rule's selector, so `@s: ~".p .q"` matches
  `.p .q` whole and misses it as a part of `.z .p .q`, and a list written as text
  (`~".a, .b"`) is one selector that matches neither (`selector(.a, .b)` is two). A value
  no selector may hold (`~"b{"`) matches nothing, and a detached ruleset reads as no text;
  neither is reported, as a rule's selector does not report it. A `$v` a rule sets before
  its `@extend` is not read when an outer `$v` is set too: the outer one reads before the
  body runs. Where the rule sets its `$v` both before and after the `@extend`, the target
  reads the last value, as a declaration there does (`.a { $v: b; @extend .q#{$v}; $v: c; }`
  extends `.qc`).

### 10a. Placeholders (LANDED)

A placeholder (`%name` in SCSS, `\\name` in `.jess`) matches no element, and none is
written, in either output mode:

- An alternative that needs one leaves its list: `:is(%p, .a) .c` is `:is(.a) .c`,
  `%p, .a {}` is `.a {}`. A selector, or an `:is()`, `:has()` or other pseudo-class, left
  with no alternative is not written, and a rule left with no selector is not written
  with its subtree.
- `:not()` of what matches nothing matches everything: `.a:not(%p)` is `.a`,
  `.a:not(%p, .b)` is `.a:not(.b)`, and `:not(%p)` alone is `*`.
- An `:is()` an extend left one alternative is written without it where that reads the
  same: `.a%p` extended by `.x` is `.a.x`, and `a%p` extended by `a.x` is `a.x`.
- A header is grouped first, where a placeholder weighs what a class does, and what needs
  one is left out after. So the output is that of the same sheet with a class in its place,
  less what needs the class (ledger X3): `:is(%p.c, .d)` extended by `.x` is
  `:is(.x.c, .d)`.
- The other arms of an `:is()` keep the specificity the placeholder gives the list. Where no
  arm left in it has that specificity, one extender takes the placeholder's place. Where the
  `:is()` opens its selector, that is the first extender with that specificity; elsewhere, the
  first that is also a single compound. Where there is none, it is the placeholder's first, as
  in nested output: `.nav :is(.card a%p, .b)` extended by `.p .q .t` and then `a.u` is
  `.nav :is(.card a:is(.p .q .t), .b), .nav .card a.u`. The rest stand alone.
  `:is(u%p, u)` extended by `u` and `.c`, in any order, is `:is(u.c, u), u`;
  `:is(%p.c, .d)` extended by `.x .y` is `:is(.x .y.c, .d)`; and
  `button%p, .link { .ic {} }` extended by `button.primary` is
  `:is(button.primary, .link) .ic` in flat output. An extender of another arm never does:
  `:is(.c, %p.x.y) .k` with `#b` extending `.c` is `.c .k, #b .k`. Where the placeholder has
  no extender that can stand there (none, or the first ends with a pseudo-element), the arms
  weigh what they say.

Extends match the placeholder first, and what is left is decided on the parsed selector
(`writtenSelectorList` in `ast/nodes.ts`; `writtenBranches` in `extend/place.ts` for the
headers an extend rewrites), never on its text. Where a selector has no parsed form, the
placeholder stays text and is written: `#{$s} {}` with `$s: "%p"`, the `&` of `.q#{&}`
under an extended placeholder, and the raw argument of
an unknown pseudo-class, `.a:foo(%p)`.

Covered by `packages/jess/test/placeholder-selectors.test.ts`.

## 11. Reference-mode (`@import (reference)`) visibility

`@import (reference)` hides the imported sheet's own rules from output. An extend
that matches a referenced target pulls the matched declarations into the
EXTENDER's selector only — the referenced target header never surfaces on its own
(`extend-cross-import.test.ts`, reference = less@4):

```
// ref-main.less extends a target in a (reference)-imported sheet
.ext { color: red; }        // pulled-in referenced declaration under .ext
.ext { background: blue; }  // .ext's own body
// `.target` never appears in output
```

Declarations in an at-rule written in the target are the target's (§8), so the extender
takes them too: `.target { @media print { color: red; } }` gives
`@media print { .ext { color: red; } }`. The target's own declarations in an at-rule stay
hidden where only a rule inside it is extended.

Hiding follows the import placement, not the rule. Each `(reference)` or `(multiple)`
import is its own placement of the sheet's rules, so an extend inside one `@media` block
reaches only that block's copy — a `(reference)` import inside a sheet imported
`(multiple)` twice is placed once per copy. Import-once counts only a copy placed in the
same output context — the chain of rule selectors and at-rule preludes the copy renders
into, a mixin call or loop iteration counting in the context it runs in and an imported
sheet's root in its importer's (J14 as amended; owner 2026-10-09: once counts per scope,
if the output would be different). An import of a sheet an
enclosing import is still placing is a no-op in every scope, so a sheet that imports
itself through a nested scope ends. Import-once drops a `(reference)` import of a sheet any `@import`
already placed in its scope — plain, `(multiple)` or `(reference)` — (ledger J14,
jess#359; X18, orchestrator judgment under owner delegation 2026-10-06):
`@import "t.less"; @import (reference) "t.less";` places the sheet once, visibly, and
`@import (multiple) "t.less"; @import (reference) "t.less";` places only the `(multiple)`
copy. A `(reference)` import that comes first does not stop a later plain import, which
renders the sheet the author asked to see as its own visible copy; the earlier hidden
copy is a placement of its own, so it still writes what an extend reveals there
(`@import (reference) "t.less"; @import "t.less"; .x:extend(.sm) {}` → `.x { … }` then
`.sm, .x { … }`). A `(multiple)` import places its own copy outside import-once, so a later
plain import of the sheet is its first `once` import and renders it too, wherever the
`(multiple)` copy landed (`@media print { @import (multiple) "t.less"; } @import "t.less";`
keeps the root copy). Every import other than `(multiple)` and `(reference)` is import-once,
`(once)`, `(optional)` and `(less)` included (X18, orchestrator judgment under owner
delegation 2026-10-07: a sheet the author asked to see is never hidden). A copy in
another scope never makes an import a no-op: after `.wrap { @import "t.less"; }` or
`@media print { @import "t.less"; }`, a root `@import "t.less";` renders the sheet at the
root and makes its mixins callable there, and a root `@import (reference) "t.less";` places
its hidden copy there. The
other way round, a scoped import after a root one places its own copy too. A sheet a `(reference)` sheet imports is
referenced too, and a reference sheet's rule called as a mixin from outside the import
renders as normal. A hidden rule that an extend in a mixin or loop body (recorded by the
render walk) may still reveal renders as a reserved block, which the deferred fold
rewrites to the extender, or blanks when nothing reveals it; a hidden at-rule around it
renders as a reserved container that goes with it when nothing in it is revealed.

---

## 12. OPEN / needs owner confirmation

Points that are unsettled, engine-diverges-from-reference, or not directly gated by
a fixture. These are the owner questions:

1. **Exact-extender-into-children (alpha expected-output bug).** When an EXACT extender
   targets a rule that HAS nested children, alpha's hand-converted NESTED expected output
   folds the extender into the block header, wrongly leaking it into the children
   (`.aa, .cc { .dd … }` → `.cc .dd`). The owner-confirmed rule
   (`proposed-alpha-corrections/README.md`): an exact extender folds into a block
   header ONLY if the block has no child rules; if it has children, emit the
   extender as a SEPARATE sibling carrying only the block's DIRECT declarations
   (dropped if empty). `all`-extend DOES propagate into sub-parts and stays
   folded. tree2 emits the corrected form; `extend` and `extend-exact` are gated
   against the corrections, NOT alpha's bytes. **STATUS: owner-confirmed in the
   corrections README; still pending the owner applying it on alpha.**

2. **`extend-selector` full render is DEFERRED.** The interpolated-attribute
   extend target (`[data=@{attr-data}]` participating in an extend) and the
   NESTED-mode `:is()` extend-composition for the subject-scoped `statement:Rules`
   shape are not yet byte-identical; the bridge accepts the shape but the full
   render is a tracked engine gap (`extend-byte-identity.test.ts`, R4). Confirm
   the intended output matches `extend-selector.css` on alpha.

3. **Exact-match strictness cases (star / pseudo-order / `nth`) are documented
   from `extend.md` (Less 4.x) but are NOT individually fixture-gated in the
   tree2 suite.** Confirm v5 keeps Less's byte-exact matching (no normalization)
   for these; only attribute-quote normalization is asserted (via
   `extend-selector`).

4. **"Last-occurrence anchor" is a MERGE (`+`/`+_`) concept, not extend.** The
   v5 last-occurrence line anchor (`spine-merge-last-occurrence-anchor`,
   `proposed-alpha-corrections/merge.css`) governs `+`/`+_` merge groups, not
   `:extend`. For extend, the target rule keeps its document position and
   extenders append in instruction order. Flagging in case the umbrella task
   intended to fold merge-anchoring in here — confirm it stays out of the extend
   surface.

5. **Cross-`@import` extend routing (ledger X9).** No longer eval-routed: the import
   planner records each imported sheet's statically-placed rules and extends from
   their selector shapes (`planImportedStaticExtend`), and the one render walk records
   loop/mixin-body placements (§1a). Extend across `@compose` follows ledger X14 (§6).

6. **`div.ext5` / duplicated-extender dedup.** `extend.md` "Duplication
   Detection" notes Less 4.x has NONE (`.alert:extend(.alert-info, .widget)`
   emits `.alert` twice). The v5 engine dedups extender branches (SOLVE "value
   dedup"). Confirm v5 intentionally dedups where 4.x duplicated.

## Cross-links

- Engine: `packages/core/src/ast/extend/` (clean-room `ir`/`compose`/`match`/`plan`/`solve`/`emit`; barrel `packages/core/src/ast/extend.ts`).
- Reference plumbing: `docs/architecture/core/REFERENCE.md`.
- Byte-identity gates: `packages/jess/test/less/all-less.test.ts`, `packages/jess/test/less/extend-exact-oracle.test.ts` (pending golden edits: `packages/jess/test/less/pending-golden-edits.ts`).
- Corrections: `docs/architecture/core/proposed-alpha-corrections/{README.md,extend.css,extend-exact.css}`.
- Handoff / status: `docs/architecture/core/R1-EXTEND-HANDOFF.md`.
- User-facing pages (canonical source `packages/docs-content/`):
  - Less: `docs/less/features/extend.md` (syntax), `docs/less/advanced/extend-is-wrapping.md` (`:is()` grafting), `docs/less/advanced/extend-semantics.md` (full behavior + nuances).
  - Jess: `docs/jess/02-Language/05a-advanced-extend.mdx`, `docs/jess/06-Advanced/05-extend.md`.
