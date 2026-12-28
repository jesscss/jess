# V8 Architecture Invariants — the perf-architecture checklist

Canonical, tool-neutral checklist for anyone (human or agent) writing or
reviewing Jess hot paths: parsing, evaluation/render, and extend/selector
algorithms. The `perf-architecture` skill, `perf-architecture-reviewer`,
`AGENTS.md`, and Cursor guidance point here rather than restating the rules.

Every entry is a reviewer question that needs evidence, not a verdict:
**RULE** · *why (V8 mechanism)* · **INCIDENT** · **DETECTOR**. The enforcement
design is in
[`docs/architecture/llm-quality-enforcement-design.md`](../architecture/llm-quality-enforcement-design.md);
the active queue and cutting protocol are
[`HANDOFF.md`](../architecture/core/HANDOFF.md) and
[`AGGRESSIVE-CUTTING-REVIEW.md`](../architecture/core/AGGRESSIVE-CUTTING-REVIEW.md).

Named gates are available through `pnpm run <script>` and are exercised by
`.github/workflows/pr-quality-gate.yml`. That workflow currently reports its
result but is not yet a branch-protection required check. A gate is a backstop,
not a substitute for the up-front review; some real regressions passed all
tests and gates that existed when they landed.

---

## 1. Monomorphic node shapes (the single biggest cost)

**RULE:** every AST node of a given `type` is built with the same field set, in
the same order, through one factory. Never conditionally add or omit a field,
`delete` a field, or spread `{ ...node }` to reshape it.

*Why:* V8 assigns a hidden class per object shape; a second shape for one type
makes property access megamorphic and causes `KeyedStoreIC`/`UncheckedCast`
misses. This was about half of the observed C++ time.

**INCIDENT:** polymorphic AST node shapes across parsers/eval.

**DETECTOR:** `pnpm verify:shape-stability` (`test/ast-shape/`), in two halves.
`shape-stability.test.ts` parses a less/scss/jess corpus and records each AST
node `type`'s ordered field-key signature, failing on any signature outside
`SHAPE_DEBT_ALLOWLIST`. `cst-shape-stability.test.ts` does the same for the CST
across all four dialects plus the diagnostic artifact, asserting NAMED signature
sets for the node / leaf / span families — the diagnostic parse is included
because it is the only mode that populates line/column, so it is the only mode
in which the conditional-span builders' line branch runs at all. Both report
members, never counts. `pnpm audit:shape-stability` prints the full inventory.

Any new bypass must be fixed structurally, not waived by making the node
loosely typed.

*Status — read before trusting this:* the gate is **advisory**. It is green on
clean `dev` and it is collected by the root vitest project, so `pnpm test` runs
it; it is deliberately NOT wired into `prepush-dispatch.mjs` or `verify:pr`.
There is **no ESLint reshape rule** — an earlier version of this line claimed
one, and none exists (`no-node-keyed-side-map` is a side-table rule, not a
reshape rule). Enabling it as a blocking gate is an owner decision:

1. `pnpm verify:shape-stability` — confirm green on an untouched checkout.
2. Decide the debt policy. One AST type is allowlisted-polymorphic today
   (`Ruleset`). Blocking mode pins them; it
   does not fix them. Monomorphizing is separate (Phase B).
3. Add it to `scripts/prepush-dispatch.mjs` under the tier that already covers
   `packages/core/src/ast/**` and `packages/syntax/**`.
4. Note the corpus is the coverage boundary — see "what this does NOT catch".

*What this does NOT catch.* The gate sees only shapes its corpus REALIZES, and
six factories in `ast/nodes.ts` author arms the corpus never reaches: `decl`
(`valueOnNewLine`), `collectionEntry` (same), `collection` (`base`), `block`
(`escaped`) together with `boundaryBlock` (`boundary`) for three `Block` arms,
`rawInline` (`media`), and `anonymousMixin` (`params`). Each shows as
monomorphic here purely because no corpus source takes the other branch.
`rule()` authors FOUR arms from two independent conditional spreads and the
corpus realizes two. Widening the corpus narrows this gap; a green run is
evidence about the corpus, not a proof about the factories.

## 2. Never re-derive structure or materialize it into bytes early

**RULE:** never serialize a structured node and then parse, regex, or scan it
back into structure. Do not write `eval(...).toString()` or
`resolve(...).toTrimmedString(...)` on a hot path when the structured node can
be rendered directly.

*Why:* the parser already produced the structure. Re-derivation wastes work and
allocations, couples evaluation to serialization format, and destroys the
structure the renderer needs.

**INCIDENT:** `serialize.ts` rendered a compound selector then regex-tokenized
it back into atoms, un-memoized, per mixin match.

**DETECTOR:** the materialization-frontier gate pins eval/resolve-to-string
chains; the serialize-to-scan lint is a regression pin. Both are evidence aids,
not permission to introduce an equivalent indirect scan.

## 3. Never full-tree-walk in a hot path; lookups are occurrence reads

**RULE:** do not walk the document per render/eval to rediscover a fact the
parser or placement already knows. Use a parse-time flag or O(1) bitset
fast-reject. Binding lookup must use an occurrence read, cache once/read many,
and short-circuit an empty case before any scan.

*Why:* an O(n) document walk to answer a boolean is linear waste on every
render. Re-deriving declaration sets during a reference lookup has the same
failure shape.

**INCIDENT:** `documentHasExtend` walked the entire document every render to
discover `:extend()`.

**DETECTOR:** operation-counter budgets require an extend-free fixture to do
zero extend-discovery work. The O(1)-shaped binding-lookup contract has no
mechanical gate (`verify:binding-lookup-hot-paths` pinned the legacy `tree/`
helpers and was retired with them); it is a reviewer obligation.

## 4. Complexity class is an invariant, including clean-room rewrites

**RULE:** a rewrite may change code, but it preserves the subsystem's design
principles and complexity class. Consult the tuned implementation and its
design document first; clean-room does not mean constraint-free.

*Why:* an O(n) to O(n*m) regression is a disaster byte identity cannot see.

**INCIDENT:** extend matching was rewritten with `.includes()` O(n*m)
substring comparisons and recomputed selector string keys, abandoning the
tuned structural fast-reject/bitset design.

**DETECTOR:** scaling budgets measure the core operation at N and 2N and reject
super-linear growth. A required `design/NNN.md` citation for tuned-subsystem
changes is planned; until then this remains an explicit reviewer obligation.

## 5. Allocation discipline and one canonical source tree

**RULE:** no `[...spread]`, `Array(n).fill()`, `{ ...clone }`, or fresh
`Set`/`Map` per iteration in hot reducers or the evaluation spine. Put
single-value fast paths before `filter`/`map`, reuse buffers, and do not
deep-copy a subtree merely to isolate evaluation. Prefer one canonical source
tree plus lazy per-placement state.

*Why:* allocation and GC churn appear as C++ time (`CloneObjectIC`,
`SymmetricDifference`, boilerplate) rather than obvious JavaScript self time.

**INCIDENT:** spread/slice expression folding in hot reducers, and cloned sets
in the extend transitive-closure fixpoint.

**DETECTOR:** `verify:node-copy-frontier` rejects `.copy(`/`.clone(` sites in
production source. A deterministic
allocation-count budget is planned; until it exists, reviewers must supply a
path-specific allocation argument.

## 6. Render through the canonical buffer

**RULE:** do not build a parallel output path with ad-hoc string concatenation
or a bespoke `renderNodeTo*` helper. Render in one pass through the canonical
buffer.

*Why:* parallel string assembly duplicates output state, allocations, and
source-map accounting.

**DETECTOR:** none mechanical; a reviewer obligation. (`verify:render-buffer-frontier`
pinned the legacy `tree/` render helpers and was retired with them.)

## 7. Leanest path only

**RULE:** no node field, helper, wrapper, or compatibility shim unless it is
on the leanest path to the target runtime model. Transitional and undocumented
surfaces are deleted in the cutover rather than retained as no-op adapters.

*Why:* trading a deleted node for a more expensive state graph, recursive walk,
or call ladder is a net loss.

**DETECTOR:** `verify:aggressive-cutting-review`, using
`docs/architecture/core/AGGRESSIVE-CUTTING-REVIEW.md`.

## 8. Dispatch once; do not re-scan a shared prefix

**RULE:** read a leading token or `@keyword` once, then switch. Do not list N
alternatives that re-scan the same prefix or copy a large choice across
contexts.

*Why:* per-arm re-scan is O(arms) on the common path — BUT `choice()` in
`grammar.ts` is an authored parseman macro; the parseman COMPILER (output in
`lib/`) decides dispatch, first-character-gating disjoint arms into a switch
jump-table or one integer compare each (no re-lex), with reference arms kept in
parity by the fixpoint first-set recipe. So arm count on the authored declaration
is NOT a cost signal; a real re-scan only exists where arms share a leading char
(the `@`-keyword cluster tried sequentially), and even that is bounded + fail-fast.
Prove a re-scan is real before optimizing it.

**INCIDENT:** a 20-arm statement choice copied seven times, plus overfit split
nodes (`AtRuleBlock`/`Statement`). The perf premise was wrong (already gated); the
real defect was the *duplication* (e.g. scss copy-pastes a statement-body choice
26×) — a code-size/warmup/memory + structure concern, not throughput.

**DETECTOR:** NOT an arm-count lint (retired — parseman owns dispatch, so line
count is not a cost signal on the authored macro; see eslint.config.mjs #6). The
duplication is surfaced by the grammar audit and fixed by extracting a shared
production (the `directLessBlockStatement` pattern), byte-identity-gated. Overfit
node families are caught by node-schema review.

## 9. Grammar codegen integrity

**RULE:** every grammar rule reference must exist in the composed set. Verify
from a clean build; never accept a silent fallback to the runtime interpreter.

*Why:* an incremental build can retain a stale generated library whose grammar
resolves a rule that a fresh rebuild would find missing.

**INCIDENT:** the `DetachedRuleset` to `AnonymousMixin` rename left
`Call`/`functionCallArgs` referencing a missing `AnonymousMixin` rule; stale
SCSS output passed while a clean rebuild failed.

**DETECTOR:** `verify:compose-integrity` scans a clean serial parser build for
missing-rule and runtime-fallback output. It is also part of the PR-quality
workflow.

"Fully compiled" is not the same as "fast". A table artifact with no
precompiled assembly (`a: []`) has no interpreter fallback, and every parse
still runs on the closure table engine (R9). Three CI gates cover this:

- `check:grammar-artifacts` counts each artifact's precompiled assembly and its
  bytes per source byte against `scripts/grammar-artifacts.baseline.json`.
- `check:grammar-speed` gates marginal instructions per parse for each grammar
  against `scripts/grammar-speed.baseline.json`.
- `check:macro` says which grammars run on tables only.

## 10. Source-derived facts are constructed once, then read

**RULE:** every fact derived from source bytes—line starts, code-frame lines,
token classes, selector atoms, import boundaries, lookup keys—has one owner and
one construction point. All later consumers read that fact. They do not scan,
split, re-parse, or rediscover the same source region. Policy must reject a
diagnostic before constructing it; surviving line/frame diagnostics use a lazy,
file-owned index and only slice the lines their display tier needs.

*Why:* compiler work that can be determined once must not scale with every
consumer or every recoverable event. Repeated source derivation is hidden
O(consumers × source length) time plus allocation, often mislabeled as general
evaluation or GC cost.

**INCIDENT:** suppressed preserved-function warnings scanned a 288 KB source
and split it into every line per call, consuming 39.3% of samples in a
CSS-heavy Less workload.

**DETECTOR:** `verify:diagnostic-cold-path` enforces the incident's
policy-before-normalization, capping, indexed frame, and display-tier contracts;
the PR workflow runs it. Reviewers must extend the same one-owner proof to any
new source-derived runtime fact rather than adding a one-off cache afterward.

## 11. The reference class is a compiler, not an application

**RULE:** on these paths, judge code against what a compiler engineer considers
table stakes — not against idiomatic general-purpose JavaScript. Specifically,
all four of the following are defects here regardless of how ordinary they look
elsewhere:

- **Restarting a scan at index 0 inside a per-item loop** over source-ordered
  data. Carry a monotonic cursor, or binary-search once. This is invariant 8 at
  a smaller scale, and it is the most common instance.
- **Allocating to evaluate a predicate** — building an array, string, or object
  only to test `.length`, emptiness, or membership. Answer the question without
  materializing the answer.
- **Per-node weak side tables.** V8 backs `WeakMap` with an
  `EphemeronHashTable`; every live entry is individually tracked and resolved by
  a fixed-point iteration during marking, which V8 documents as able to degrade
  to quadratic. When keys die with the document, weak semantics buy nothing and
  the ephemeron cost is pure loss. Prefer indices into flat arrays, or a
  document-scoped map dropped wholesale.
- **Per-entry objects for fixed small tuples.** A `{ start, end }` pair per node
  is an object header and a hash slot to hold two integers. Prefer flat parallel
  arrays behind a lazy view.

*Why:* the bad version usually looks *better* — shorter, more readable, more
idiomatic. That is exactly why review does not catch it and why it must be
countable. None of these change emitted bytes, so correctness gates,
byte-identity gates, and the full corpus all pass while the work is quadratic
or allocating.

**INCIDENT:** `emitBlockCommentTriviaBetween` re-iterated `commentRuns()` from
index 0 once per emitted statement — O(statements × runs) — while
`blockCommentsIn()` re-scanned source with `indexOf('/*')` and allocated a
fresh `string[]` *inside conditions that only tested `.length`*. In the same
file, four module-global `WeakMap`s keyed by AST node stored
`Readonly<{start,end}>` objects: 18,628 individually GC-tracked entries per
render. Every gate was green throughout.

**DETECTOR:** counts, not timings — `indexOf` calls, allocations, and
inner-loop iterations per render against a committed named baseline. Counts
have no noise floor, which matters because the timing harnesses cannot resolve
small effects (eleven identical processes on the CSS gate corpus spanned
−11.8% to +26.4%). Reviewers apply the `AGGRESSIVE-CUTTING-REVIEW.md` tokens
(**[loop/traversal]**, **[array spread/materialization]**,
**[materialized array/object]**) to core hot-path diffs, not only to grammar
work.

> **Scope is part of the invariant.** These rules bind
> `packages/core/src/ast/**` — including `serialize.ts`, `provenance.ts`, and
> `extend/**` — as much as they bind the grammars. That was not true in
> practice for five days after the `e96d1035d` regroup: the routing globs in
> `CLAUDE.md` and the `perf-architecture` skill still named
> `packages/*-parser/**` (moved to `packages/syntax/`) and
> `packages/core/src/tree/**` (the legacy engine) while omitting
> `packages/core/src/ast/**`. The incident above landed in that window. **A
> guardrail pointed at a deleted directory is indistinguishable from a
> guardrail that passed** — when a path here stops resolving, fix it in the same
> change.

## 12. A node a parse keeps is constructor-built, never a literal

**RULE:** every typed node, call argument and reference step an AST keeps is built by
its shape's constructor in `packages/core/src/ast/node-ctors.js`, through the core
factory. It is never built by an object literal, in a factory or a reducer, and never
copied by spread (`{ ...node, key }`):
a changed node is rebuilt through its constructor (`withMixinPath`, `withWrite`,
`withParens`, `withFields`, `copyNode`). The values `value-factory.ts` builds for
eval and render follow the same rule. Each shape has ONE constructor, and the module
is loaded once per process. The arrays measured as load-bearing are the factory's own
copy (`[...xs]` or `xs.slice()`), never the caller's array, because an array literal has an
allocation site too. These are the rules of `rule` and `atRuleBlock`, the selector values
of `compoundSelectorOf`, `complexSelector` and `relativeSelector`, the steps of
`reference`, the args of `referenceCall`, and the mixin path. The one shared array is the
frozen empty mixin path, `NO_PATH`, which allocates nothing.

*Debt (TODO, jesscss/jess#575):* none of the items below has been measured on its own,
and none split in the padding matrix.
- Untyped objects a node keeps are still literals: the `{ mode }` and `{ mode, scope }`
  writes, interpolation parts, mixin params, extend targets, the `{ guard, value }` and
  `{ guard, rules }` branches, `{ kind, ... }`, `{ name, alias }`, `{ ambient }`,
  `{ item, written, recoveredValue }` and `Stylesheet._trivia`.
- Some factories keep the caller's array: `anonymousMixin`, `forNode`, `whileNode`,
  `mixinDef`, `stylesheet`, `interpolation`, `spaced`, `list`, `funcCall`, `collection`
  and `apply`.
- The constructor module ships twice, once in the ESM build and once in the CJS build.
  A process that loads both gets two maps per shape.

*Why:* V8 keeps an allocation site per object or array literal and decides per site
whether to allocate straight into old space (pretenuring), from where scavenges
happen to fall during warm-up. Sites in the parse path then flip per process. The
same `.jess` parse of `benchmark.css` ran 1 mark-compact in one process and 6 in the
next, and appending dead code to parseman's bundle re-rolled which processes were
slow. A `new` call has no allocation site. A copy made by spread or `slice()` has
none either. An AST constructor's `prototype` is `Object.prototype`, so those nodes stay
plain objects (DESIGN-DECISIONS C3). The value constructors share one prototype, which
holds the node mark and `toString` (A23).

*Why never a spread:* a constructor's map is not a literal's map, and not a spread's,
even with the same keys in the same order. One spread-built copy of a converted type
gives that type a second map, and every read of the type turns polymorphic.

*Why one copy:* each constructor defines its own hidden class. Two copies of one
constructor give one shape two maps. parseman bundled a copy of its own constructors
into each entry, and Jess's SCSS parse ran +6.7% on Node 26 from the polymorphic
reads until the copies were merged (parseman#230).

*Cost:* a constructor-built tree is never pretenured, so a tree that survives several
scavenges is copied by the scavenger. Measured as marginal instructions against the
literal-built tree, on Node 24 / Node 26:

- Real SCSS (Bootstrap 5, Foundation, the sass-spec fixtures): −0.1% to −1.8% on both.
- The synthetic single-file SCSS `gen-workload`, about 1G instructions per parse:
  −0.5% / **+3.7%**.
- Rendering `benchmark.less`, collapseNesting false (the default): **+1.9% / +2.9%**.
  With collapseNesting true: −1.4% / +0.9%.

These costs have one cause. The literal-built tree was pretenured, and the
constructor-built one is promoted by the scavenger instead. Over 40 renders on Node 26,
245 MB is promoted against 215 MB, at the same scavenge time. Wall time is unchanged or
better: 1.52–1.55 s against 1.56 s. To win that back, allocate less short-lived garbage.
Adding a literal back would bring the split back, and so would passing a caller's array
through a factory: without the copies, the `.jess` parse of `benchmark.css` ran 7
mark-compacts in every Node 26 process.

**INCIDENT:** R10 below.

**DETECTOR:** parseman's `pnpm perf:pretenure` pads parseman's bundle and fails on a
process that leaves the fast mode. On the Jess side, run the four parsers with dead
code appended to parseman's `dist/index.js`, one parse workload per process, on Node
24 and 26. No process may fall back to the slow mode: with this rule the parse
workloads ran 1–3 mark-compacts per process where literal-built trees ran up to 7, and
total instructions varied at most 0.9% across processes, against 11.5%.

---

## Regression-fixture catalogue (reviewer must always catch)

These are real incidents. Every review must say, with evidence, whether its
diff reintroduces each applicable shape.

| # | Incident | Invariant | Shape to catch |
|---|----------|-----------|----------------|
| R1 | **`selectorAtoms` re-derivation** | 2 | Recomputing selector-atom arrays/sets per predicate instead of deriving decision-time scratch once. |
| R2 | **`documentHasExtend` tree-walk** | 3 | A per-eval whole-document walk to answer a boolean that needs a cached flag or O(1) bitset reject. |
| R3 | **extend `.includes()` O(n*m)** | 4 | Nested linear membership over selectors and targets where a keyed structure is linear or constant. |
| R4 | **polymorphic node shapes** | 1 | A sometimes-present field or branch-varying shape that de-optimizes a hot call site. |
| R5 | **20x7 choice fan-out** | 8 | Shared-prefix alternatives re-parsing the same prefix. Prefer factoring or first-set guards. |
| R6 | **compose-integrity / stale-build degrade** | 9 | A grammar/macro change that falls back to the runtime interpreter or references a missing rule, masked by stale generated output. |
| R7 | **repeated source derivation / eager suppressed diagnostics** | 10 | Constructing a warning, locating its source, splitting its code frame, or otherwise rediscovering a source-derived fact after an owner could have carried it. |
| R8 | **speculative lookahead CST publication** | 5, 11 | A positive parser assertion whose terminals publish captured leaves/spans and then roll them back. Inspect the exact generated AST and CST functions; prefer parent-owned delimiter consumption or a proven capture-free recognizer. |
| R9 | **lost precompiled assembly** (2026-08-31, [#508](https://github.com/jesscss/jess/issues/508)) | 9 | A grammar change that keeps its artifact a "fully compiled" table but drops the precompiled assembly (`a: [{ factory }]` → `a: []`). In `385c8b300` (Less), `dc96a98a7` (SCSS) and `ba25f5c92` (`.jess`), each grammar's entry moved from `composeLeaf()` to `compose()`, and parseman precompiles only a terminal `composeLeaf()`. Less AST parse of `benchmark.less` went from 16.9 to 27.6 ms, and its `ast.js` went from 1,217 precompiled functions to 0. Every gate missed it. `check:macro` counts only interpreter fallbacks, and a closure-only table is not one. The perf drift gate is disabled and has no baseline. Nothing counted the assembly or gated per-grammar parse cost. The artifacts also got smaller, which reads as a win. Detectors: `check:grammar-artifacts` and `check:grammar-speed`. |
| R10 | **pretenuring split** (2026-11, parseman#224, parseman#230) | 12 | A node, a kept array or a parseman tree object built by a literal. V8 pretenures literal allocation sites per process, so identical processes split into a fast and a slow parse, and a bundle-layout change re-rolls it. On Node 26 the `.jess` parse of `benchmark.css` ran 7 mark-compacts in every process, against 1 once nodes were constructor-built. Also catch a second copy of a constructor module, or a `{ ...node }` copy of a constructor-built node: one shape under two maps. And catch a factory that keeps its caller's array instead of copying it. |

When a new performance regression is fixed, add a row and, where possible, a
deterministic detector. The catalogue and detector set must remain grounded in
lived incidents rather than generic style preference.

---

## How to use this doc

- **Writing hot-path code:** load the `perf-architecture` skill before making
  the change.
- **Reviewing a diff or design:** use the `perf-architecture-reviewer`; it must
  report evidence per applicable invariant and catalogue row, never only
  “Approved”.
- **Extending enforcement:** add the invariant here first, then its gate or
  reviewer-only justification, then wire the implemented gate into the PR
  workflow.
