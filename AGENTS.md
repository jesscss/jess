# Agent Guidelines

## Read this first — Less 4.x is never the reason

> **Owner, 2026-10-09:** *"Less v5 is NEW. Jess is a NEW ENGINE. The fact it acts different IS. THE. POINT. (usually)"*

A difference from Less 4.x is not evidence of a bug, and sameness with Less 4.x
is not a goal or a reason: each behaviour stands on its ledger row
(`docs/architecture/core/DESIGN-DECISIONS.md`), the CSS spec, or an owner ruling.

- lessc / Less 4.x / less.js output is **never a reason and never a correction
  source**. Do not run lessc to decide what jess should emit.
- When lessc differs from a ledger row or an owner ruling, **the ruling wins**.
  Never edit the ruling, its conformance test
  (`packages/jess/test/owner-rulings.test.ts`), a `.css` golden or the docs to
  match lessc, or to match the code: when code disagrees with a ruling, the code
  is the defect.
- A genuine conflict (the ruling looks wrong, or there is no ruling) goes to the
  owner. Mark it `UNRESOLVED` and escalate; do not decide it.
- **Well-formed input never stops the pipeline** (ledger **P45**, owner
  2026-10-09). Every parser accepts every well-formed shape (CSS Syntax 3); what
  a dialect rejects or cannot give meaning to is a diagnostic at its span, and
  parsing and evaluation continue. A new hard rejection of well-formed input is a
  defect.

Enforced by `pnpm check:guardrails` (CI and pre-push): Less 4.x-as-reason
phrasing fails; owner-ruled ledger rows and the conformance tests are
hash-locked in `docs/architecture/core/owner-rulings.lock.json`, regenerated
(`pnpm rulings:lock`) only with the owner's explicit approval; and
`packages/jess/test/migration-docs.test.ts` executes the migration guides'
examples.

---

This file is the stable cross-tool contract for working in this repo. **It is
the front door.** It assumes you have the repository, a shell, and nothing else
— no conversation history, no memory of prior sessions, no access to the owner.

Use it as the default guidance for any agent system. Tool-specific rule
directories (`.cursor/`, `CLAUDE.md`) are one system's routing layer and may add
workflow details; **nothing load-bearing lives only there**, and you are not
required to read them.

---

## Read this first — performance first, a good API second

> **Owner, 2026-12-25:** *"we are ruled by PERFORMANCE first, and GOOD DX second"* / *"any other guideline is at best, 3rd after those considerations"*

- **Never make code slower, bigger or harder to use to satisfy a rule.** A
  wrapper added to get under a parameter limit costs a call and bytes and gives
  nothing back. *"do not add function wrappers and fucking damage performance
  because of a parameter rule"*
- **A rule needs evidence that it gives better UX or DX, or a reason with no
  flaw in it.** *"if it does NOT, then you don't blindly follow it"*. When one
  asks for worse code, keep the better code and say so in the pull request, with
  the measurement; if the rule itself is wrong, fix the rule there too.
- **Speed and size limits are performance** (parser speed, parser file and page
  sizes): they are the first consideration, not a guideline below it.
- **Never shorten, delete or downgrade documentation to meet a size.** *"Cutting
  documentation to meet a size goal is fucking insane and obviously not the
  intent"* The parser builds strip comments, so a comment costs no shipped byte.
  Where one does, fix the build.

---

## Read this first — the Less 5 beta means `.less` is feature complete

> **Owner, 2026-12-24:** *"i need feature completeness for .less, you completely misunderstood when i said i wanted to get to beta, i needed you to completely audit what is intended to ship as feature complete"*

- **The bar is a full inventory, run.** Every feature intended for `.less` has a
  row in the tables of [`docs/state/LESS5-FEATURE-AUDIT.md`](docs/state/LESS5-FEATURE-AUDIT.md),
  run against a build of the packages we publish; a row that was not run says so. Green tests,
  a merged PR or "code complete" is not feature complete.
- **A missing or partly working intended feature blocks the beta.** A bug that
  needs an input nobody would write does not: record it, ranked by how likely
  someone is to write it.
- **A limit needs an owner's words behind it.** When a spec, a doc or a
  diagnostic says "not supported" and no ruling says so, or it narrows a ruling,
  it is an unfinished feature. Do not repeat it to a user or in the docs as a
  rule. If the record does not say whether the feature is intended, ask the owner. (`@less.if()` over an `@expose`d variable was documented as an error for
  weeks, against ledger row A4: *"Every value that uses this variable or relies
  on it"*.)
- **Finished means a user can reach it.** The feature works from the packages we
  publish, in legacy and modern mode, together with the features it is used with,
  and its user docs exist.
- A change that adds, removes or limits a `.less` feature updates its audit row
  in the same PR. Use the `less-feature-auditor` agent to re-run rows.

---

## Read this first — owner requirements are not yours to close

**An agent may not redefine, narrow, or close an owner requirement.** When a
requirement conflicts with a tool constraint, a technical limit, or an
implementation difficulty, **STOP AND ESCALATE**. Record the constraint, the
evidence, the options and a recommendation. Do NOT record the decision.
(`CLOSURE-QUOTED:`) Writing "settled" / "do not re-propose" / "do not revisit"
about an owner requirement is itself the violation — it removes every later agent's permission
to reopen it. Only the owner closes an owner requirement. Corollary: a commit
that removes a shared mechanism must say so in its body.

- `docs/OWNER-REQUIREMENTS.md` — every standing owner requirement, verbatim,
  with a stable `OR-*` ID. **Owner-owned. Do not edit it.**
- `pnpm check:guardrails` enforces both halves: the file is hash-frozen, and any
  closure directive in `docs/`, `.cursor/rules/`, `CLAUDE.md` or `AGENTS.md`
  must carry an attribution marker. It runs on every push and in `verify:pr`.
- Full statement and the live overruled instances:
  `docs/architecture/parser/GRAMMAR-REVIEW-STANDARD.md`; ledger row **E8**.

---

## Start Here — the parseman table lowering, and what "done" means

**If you are working on parseman's table lowering (`src/table/`), or on anything
downstream of it, read this before the section below.**

The table is **not** a second lowering that lives alongside codegen. It is meant to
**replace** it — `DESIGN-DECISIONS` **G4**, *one input grammar, one compiled output*.
Several lanes drifted into treating it as an opt-in prototype and fixing it piecemeal.

**Owner, 2026-08-01:** *"why would i accept ANY PR until you PROVE ./table works, has
acceptable speed trade-offs, and is finalized as working, and if so, all other parsing /
codegen paths are deleted and replaced with table paths."* And: *"we CAN'T TELL IF WE KEEP
THIS WHOLE ARCHITECTURE YET because you haven't FINISHED it to where it's PROVEN against
all Jess grammars."*

So:

- **The deliverable is a WORKING, FAST table design — not a verdict.** *(Corrected
  2026-08-01.)* Nothing merges until the design is proven against all four jess grammars,
  and fixes land as branches until then — but a disappointing measurement is the problem
  statement, not an answer. Owner: *"we're close enough that you have to make this right.
  if we're on the wrong side of speed, you work night and day until we fix it"* — and the
  fix must be **within the table design**, not a pivot away from it.
- **Proven means, in order:** every combinator emits · all four grammars emit as modules ·
  an emitted module parses **identically to the interpreter on the real corpora** ·
  per-dialect speed and size the owner accepts. Only then is codegen deleted.
- **A limitation is not a scope decision.** `balanced()`/`scanTo()` non-emission was
  written up as a documented limitation; that framing is withdrawn. It is what makes the
  design unmeasurable — no shipping grammar can be written to a module at all.
- **Report unfavourable results early and loudly.** If a construct genuinely cannot be
  data, or a cost cannot come down, that is the most valuable finding available. An
  approach is withdrawn only when proven impossible or its premise proven false.

Current state, so nobody quotes a friendlier number: the table **loses 41 of 111** all-less
cases against the interpreter on identical combinators, **throws on 40 of 136** corpus
files where the interpreter succeeds, **differs silently in bytes on 2 more**, and
**mis-parses jess wholesale**. `113 B/rule` and `~2.65×` are 16-rule-ladder and json
figures — not evidence about real grammars, and not to be quoted as if they were.

Full state and the ordered next steps: `docs/architecture/core/HANDOFF.md`, the
**THE GOAL** and **NEXT UP** sections.

---

## Start Here — the largest active project

**The four-grammar rewrite.** Each of the four dialect parsers (`css`, `less`,
`scss`, `jess`) started with two hand-maintained grammars — `src/grammar.ts`
(positioned CST, consumed by the language service) and `src/ast/grammar.ts` (the
shipping compile path). **The physical eight-to-four fold has landed:** each
dialect now ships AST and CST from one host-mode grammar source. The active work
is polishing the surviving grammars so they are small, readable, spec-shaped,
well documented, and idiomatic Parseman (the floor is `^0.47.1` as of 2026-08-12;
re-check `package.json` rather than trusting a version written here).

**The spec is [`docs/design/GRAMMAR-REBUILD-SPEC.md`](docs/design/GRAMMAR-REBUILD-SPEC.md).
Read its §0 first** — it states the goal in the owner's own words, the current
status, the plan, what gates what, and how to re-verify every time-sensitive
claim in it. The per-`const` review checklist that governs any grammar edit is
[`docs/architecture/parser/GRAMMAR-REVIEW-STANDARD.md`](docs/architecture/parser/GRAMMAR-REVIEW-STANDARD.md).

Two things to know before you plan anything:

- **The parseman hostMode floor is paid.** The mechanism that lets one grammar
  file serve both the AST and the CST is parseman's `hostMode`, and the repo
  resolves registry `parseman@0.47.1` through `^0.47.1` ranges
  (`pnpm-lock.yaml` has a sole parseman entry). Publishing
  future parseman releases is still owner-only. Spec §0.2 says exactly what to
  check and how.
- **Order is `css` → `less` → `scss` → `jess`.** CSS is the base; the dialects
  link back to it rather than restating it; no copy-paste from the old grammars.
- **Use Parseman `dispatch(...)` narrowly and deliberately.** It is the right
  shape when one routed same-family opener has already been consumed, such as
  `url(`/generic `name(`, pseudo-functions, or known/generic at-keywords. Keep
  `choice(...)` for body/list item families, closed keyword/operator tables,
  and context decisions whose delimiter has not been consumed yet. The quick
  reference is
  [`docs/architecture/parser/PARSEMAN-COMBINATOR-CHEAT-SHEET.md`](docs/architecture/parser/PARSEMAN-COMBINATOR-CHEAT-SHEET.md).
- **Comments are trivia.** Do not preserve grammar-level `Comment` nodes,
  value-comment leaves, or repeated `many(blockComment)` plumbing as the target
  parser architecture. Those shapes are migration debt unless a scanner-local
  `scanTo(...)` / `balanced(...)` skip needs to avoid terminating inside a
  comment. Opaque unknown at-rules and custom-property values still should not
  capture comments as semantic bytes; the parser should extract comment trivia
  once into the source/document trivia index, and render/language-service
  consumers should query that index by source offsets. Less's block-comment-only
  rulesets still need to render; implement that as a trivia-backed
  empty/renderability check, not by keeping `Comment` children in grammar
  bodies.

## The Failure Class This Repo Pays For

**A check that reports success because it cannot see the failure mode.** Nearly
every expensive defect in this repo's history is an instance. Each rule below has
its reason attached, because a prohibition without one gets optimised away.

- **Build in dependency order, `parser-shared` FIRST**, before trusting any test
  number. All four parsers depend on it; build them first and they link against a
  stale recognition library and **the suite goes green** while masking real
  failures. `pnpm run build:release` builds every package in dependency order
  (`parser-shared` and `core` before `css-parser`, `css-parser` before the
  Less, SCSS and .jess parsers). To build one package with what it depends on,
  use `pnpm --filter <package>... build`: a package's own `build` script builds
  only that package. A bare `pnpm --filter <parser> build` no longer rebuilds
  `parser-shared`; it links against whatever `parser-shared/lib` is on disk.
- **The config package is named `styles-config`, not `@jesscss/config`.** A
  `pnpm --filter` on the wrong name matches nothing — **and a filter that matches
  nothing exits 0.** Check what a filter actually selected before trusting a
  count taken through it.
- **Tests run from `lib/`, not `src/`.** A stale build silently measures an older
  commit and reports it as today's number. A fresh worktree has no
  `node_modules` at all.
- **Stale artifacts fail silently and cleanly** — stale `dist/`, stale `lib/`,
  stale `.cache/` worktrees, and `link:` overrides that dangle and resolve *up*
  into a parent checkout's `node_modules`. **Report the resolved path and
  resolved version per package as evidence, ahead of any numbers. If a run
  cannot show what it loaded, its numbers are unfalsifiable.**
- **Capture baselines as NAMED SETS before changing anything, and compare names,
  not counts.** A matching count hides "one fixed and one broken" perfectly.
- **`git grep` cannot see every file.** `scripts/lint-violation-report.mjs`
  contains literal NUL bytes, so git treats it as binary and `git grep -I` skips
  it — while it holds the grammar-lint scope list. Use `grep -r` when a negative
  result is load-bearing.
- **Perf harnesses are not verdicts.** The grammar/workload perf gates (which
  live in the **parseman** repo, not here) have produced confident FAILs on
  byte-identical inputs. Noise floor ≈ ±1.9%. Treat a perf run as
  confirmation-only **in both directions** — a PASS certifies nothing.
- **`check:macro` and `verify:compose-integrity` are CORRECTNESS gates, not perf
  gates.** A build that degrades to the parseman interpreter **emits a different
  tree**. They must show **0 interpreter fallbacks**. A green test suite does not
  clear a fallback — the suite can pass on the interpreted tree while the shipped
  compiled tree differs, and a red run invalidates any differential taken on that
  build.

## Hard Prohibitions

- **Never `git stash`, `git restore`, `git checkout -- .`, or `git reset --hard`
  without explicit permission.** `git stash` has silently destroyed work here.
  Back up first (`git diff > /tmp/backup.patch`) and record where. **Commit
  before measuring** — that is the supported way to compare two states.
- **Never `as any`, `: any`, `@ts-ignore`, or `@ts-nocheck`.** `pnpm
  lint:absolute` detects these. It reports **hundreds of pre-existing violations
  and is deliberately not wired to a blocking gate** — that is a backlog, not a
  dead rule. Do not add to it.
- **Never add `await` to a test assertion to silence a lint warning.** Hundreds
  of assertions deliberately omit `await` on `MaybePromise`-returning calls;
  `Node.eval()` and `Node.render()` are not `async`, and the omission is what
  pins the synchronous fast path under test. Adding `await` silently deletes that
  coverage and the suite still passes. Use `test/expect-sync.ts` where synchrony
  should be asserted explicitly.
- **`.css` fixtures are Less v5 alpha expected output and are owner-maintained.**
  A top-level diff against one is **a jess bug by default**, not a fixture to
  update.
- **Agents may merge or release parseman only when the owner explicitly authorizes
  that action in the active task.** A general request to fix, review, or green a
  Parseman change does not itself authorize merging or publishing it.

Tests are imperfect encodings of the documented design, and the design is the
source of truth — but the less-compat bridge is a real external contract.

---

## Canonical Sources

**Start at the Record Map: [`docs/RECORD-MAP.md`](docs/RECORD-MAP.md).** It is the
topic → authoritative-document index: for any area (grammar, semantics, perf,
core, release) it names the one doc that is the **method of record** and what it
owns, with per-area sub-maps. Before proposing a plan on a topic, open its
method-of-record doc from the map and cite it — do not plan from memory or a
recon summary when a record exists. Keep the map current: `pnpm check:record-map`
fails on a broken link and warns on an unindexed method-of-record doc.

Use guidance in this order:

1. `docs/RECORD-MAP.md` to find the method-of-record doc for the topic, then that doc
2. `AGENTS.md` for repo-wide operating rules
3. Area architecture docs for design intent and constraints
4. Tool-specific rules for execution details
5. Transient state files for current baselines, recent failures, and next steps

If a permanent rule and a transient note disagree, prefer the permanent rule unless the transient note clearly says it supersedes it for the active task.

An explicit owner decision in the active task supersedes both prior plans and
these default operating preferences. Treat design documents as evidence and
plans to revise, not immutable law. In particular, an internal consumer,
compatibility adapter, or old node shape must not block replacing it with the
chosen canonical architecture; delete or intentionally break that internal
surface in the cutover, then repair only the consumers still in scope.

## Capability Contracts (COD)

A shared rule written out again elsewhere drifts from the first copy, and both
copies keep passing their tests. Capability-Oriented Development
([cod-kit](https://github.com/matthew-dean/cod-kit)) makes the owner of such a
rule explicit and checks that its consumers really follow it.

- **One contract per shared responsibility:** `capabilities/<id>/capability.json`
  (cod-kit's unified format). It names the responsibility, the reuse decision
  (need, candidates inspected, rationale), the owner, every consumer, what each
  side owns, how the owner grows, the normative values, and a native checker.
  `pnpm cod catalog . capabilities` prints the map.
- **Before adding or moving a shared rule, read the catalog.** A contract that
  covers it names the owner and its `rules.extend` path: use or extend that
  owner. A local copy beside it is the defect the contract exists to catch.
- **After editing a covered file** (owner, consumer or checker) run
  `pnpm verify:capabilities`, which runs each contract's checker; CI runs the
  same command. A review record is not needed (owner 2026-12-25): the 13 times
  it failed in our last 40 failed CI runs, it was out of date and nothing else.
- **A checker observes values through the real consumers**, never a pass label
  or an import: `behavior` checks today's values, `ownership` changes the owner
  and requires every consumer to follow, `changes` proves a contract-only and
  an implementation-only disagreement both fail. Every consumer declares a
  `wrapper` (must pass), a behavior-correct `copy` and an `unusedImport` decoy
  (must fail ownership); `cod verify` runs them all.
- **Add a contract** when a rule has more than one real consumer and a copy is a
  realistic mistake. Workflow: the cod-kit
  [`cod-workflow` skill](https://github.com/matthew-dean/cod-kit/blob/eacab7d752916bf119be171de8dd4789f1c75c1b/skills/cod-workflow/SKILL.md)
  at the pinned revision.
- **Feature intent stays where it lives** (spec-driven): owner requirements,
  the decision ledger and `docs/design/*-SPEC.md` say what to build; a contract
  carries the lasting ownership of what was built and links to them. Do not copy
  a spec into a contract. `check:guardrails` assertion 7 (one owner per
  predicate) is the same principle as a lexical inventory.

## Core Naming Boundaries

Name public production operations for the stable concept (`parse`, `build`,
`render`, `Document`, `RenderOptions`), not a temporary migration (`Ast`) or
an input dialect (`Less`, `Scss`, `Jess`). The module/package path identifies
the dialect; every dialect should expose the same operation vocabulary. Thus
`parseLess`/`renderLess` are transitional names to remove, not an API pattern
to spread. Test-only bridge labels may remain descriptive until that bridge is
deleted. When replacing a transitional seam, remove its name rather than
carrying it forward as an alias.

For AST construction, do not introduce a replacement `BuilderHost`,
`ParseHost`, generic action registry, or host-dispatch abstraction. The grammar
reduction in each parser owns construction and calls parser-local AST factory
functions directly. Move shared syntax only into explicit shared grammar
combinators or core node factories; never into a new runtime construction host.
This prohibition is about AST construction hosts. It does not ban a Parseman
grammar-level routing combinator such as `dispatch(combinator, when(...),
otherwise(...))`, whose job is recognition and macro-compilable branch
selection.

## Parser-Owned Shape Rules

Parsers own AST validity. Core nodes are cheap value objects that assume their
inputs are already right. View every parser/AST shape decision through the
repo's performance pressure: prefer grammar-time decisions, macro-compilable
Parseman structure, simple value objects, and typed construction over runtime
branching. Do not push parser-shape enforcement into hot-path runtime
constructors, node methods, eval/render visitors, or compatibility facades. If
a shape can be made invalid only by parser construction, fix the parser
reduction and pin it with parser AST tests. Diagnostics may optionally audit or
report invalid shapes, but diagnostics are not the source of truth that makes
nodes valid.

Selector parsers must emit the smallest authored selector shape:

- A selector-list branch with no combinator is a selector term, not a
  `ComplexSelector`.
- A `CompoundSelector` is only for multiple adjacent simple selector tokens. A
  single simple, basic, pseudo, or parent selector remains that selector.
- A `ComplexSelector` is only for selector-term/combinator/selector-term
  sequences and must contain at least one combinator. It must never wrap one
  selector term.
- A `RelativeSelector` is only for combinator-leading relative selector branches
  and must contain that leading combinator followed by at least one selector
  term.
- Combinators remain primitive strings in selector sequences; do not wrap them
  in objects.
- Do not admit leading-combinator branches through a generic selector
  production. Contextualize the grammar so relative selectors are accepted only
  where the language permits them, such as nested selector position or selector
  function arguments that allow relative selectors.
- Do not enforce these invariants with runtime shape rejection in core nodes.
  Parser reductions should coalesce into legal shapes, and parser AST tests
  should assert that one-item compounds, one-term complex selectors, and
  out-of-context relative selectors are not produced.

## Parser Runtime Boundary

In `packages/syntax/css/css-parser`, `packages/syntax/less/less-parser`,
`packages/syntax/scss/scss-parser`, and
`packages/syntax/jess/jess-parser`, runtime recognition belongs exclusively to
Parseman grammar combinators and their macro-compiled output. No handwritten
runtime `RegExp`, regex literal, `.exec`/`.test`/`.match`, `charCodeAt` scanner,
character-by-character recognizer, or recovery re-parser may survive in parser
package source. Move the recognition into Parseman grammar structure, or delete
it. This does not prohibit generated macro output or Parseman internals; it
prohibits handwritten runtime scanner/regex logic in the parser packages.

Imports obey the same rule: Parseman parses each source file exactly once into
typed import facts. Resolution may load an imported file and parse that new
file once, but must never re-parse already-read source for variables, options,
or splice boundaries. No import-specific parser, variable-sniff pass, or
text-splice protocol is allowed.

Interpolation is grammar structure, never a recognized string shape. For every
interpolation-bearing context—quoted strings, import specifiers, at-rule
preludes, selectors, property names, values, and paths—use Parseman
combinators, normally `many(choice(literalChunk, interpolation))`, or a
strictly better equivalent that retains the same typed segments. Do not scan,
sniff, regex-match, split, or re-parse text to find `@{…}`, `${…}`, `#{…}`, or
their exact-shape variants after grammar recognition.

Reparsing is rejected parser architecture. A grammar may recurse through its own
Parseman rules, but it must not recognize a broad source region and then parse
that same region again through a second rule, helper, lookahead route, or
post-processing pass. Broad lookahead is also a finding by default; keep
lookahead as small and local as possible, and require a const-level review to
prove that no clearer Parseman structure (`dispatch`, `routed`,
context-parameterized rules, separator helpers, or explicit recursion) can own
the same language. In particular, Less `:extend(...)` must be collected as a
contextual selector tail while parsing the selector once, not by reparsing
selector branches through an inline-extend route.

When sibling arms re-recognize the same broad token family, and the
already-consumed routed value itself decides exact known cases plus a same-family
generic fallback, use Parseman's `dispatch(combinator, when(...),
otherwise(...))` shape. The first combinator parses once; `when()` handles exact
or matcher cases; `otherwise()` owns the generic continuation; `routed()` lets
the selected branch place the already-consumed value/span inside its CST/AST
node. Keep `choice(...)` or left-factor/context-helper shapes when the real
decision is a later delimiter, caller context, closed table, or body/list
construct family.
Use one `makeWhen(...)` / `makeWord(...)` helper per real matching policy in the
actual grammars; avoid separate helper names for pseudos, functions, at-rules, or
words when the case-sensitivity and boundary policy are the same.

## Keep Guidance Durable

Permanent guidance should avoid information that goes stale quickly:

- do not hard-code current stage numbers, pass counts, or failure counts
- do not duplicate active branch status if a canonical status doc already exists
- do not copy long command lists into multiple places

When information is volatile, point to the canonical source instead of restating it.

## Core Working Rules

- Work from repo evidence first. Read the code and the relevant docs before asking questions.
- Cite file paths when explaining decisions or tradeoffs.
- Preserve Jess behavior unless the task explicitly requires a behavior change.
- Do not weaken tests, lower baselines, or redefine expected semantics just to make a refactor appear complete.
- Prefer small, verifiable changes over broad speculative rewrites.
- If a fix depends on undocumented behavior, stop and ask instead of inventing semantics.
- Before adding or exporting a canonical-AST visitor/traversal API, write the
  design and get an adversarial review against the materialization/eval/render
  story and the historical Less/Jess visitor surfaces. Do not introduce
  diagnostics-only object crawls as a substitute for a reviewed traversal shape.

## Branch And Sync Model

- `dev` is the single leading branch. It carries the current consolidated work (alpha readiness + the single-eval-emit cutover).
- Agents branch their worktrees from `origin/dev`, not from feature/backup branches.
- Sync work back to `dev` only when it is stable and tested. The sync gate is: core tests green, jess `ast-v2-production-ratchet` green, and jess `all-less` byte-identical (render corpus fully green).
- Agents do not push `dev` directly. The orchestrator (or a designated integration agent) performs the merge + push after the gate is confirmed green — never push red.
- **Release cadence runs as its own track, in parallel with roadmap work.** Foundation work (grammar cleanup → normalize AST → bug fixes → feature gaps) and alpha releases do not block each other; both land on `dev` continuously. A release ships whenever `dev` accumulates a meaningful batch of **user-facing** change. The release track pulls only user-facing work **independent of the grammar surface currently being cleaned** (rework-risk rule). Operating model: `docs/process/less-v5-release-plan.md` (§Operating model); mechanics: `docs/process/releasing-alpha.md`.

## AST And Runtime Safety

- Maintain valid parent/child relationships at all times.
- Fix structural bugs where they are created, not by filtering around them later.
- Do not use `as any` to bypass node/runtime invariants.
- Do not attach ad-hoc properties to nodes unless the repo already treats that property as part of the runtime model.

## Performance Direction

Performance work in this repo is primarily about runtime architecture, not micro-style changes.
Optimize for fastest real-world Less evaluation/render first and lowest memory
second. Fewer objects and fewer function calls are useful only when they
improve speed, memory, parse/execute size, or the canonical-tree runtime model.

When working in the evaluation engine, optimize for:

- one canonical source tree
- lazy per-placement runtime state
- sparse shadow or patch state
- reduced object creation during eval/render, including AST nodes,
  state/tracking records, `WeakMap` side maps, and helper arrays
- reduced recursive node walks and repeated source/placement rediscovery
- smaller hot-path function-call ladders where they show up in real eval/render
  work

Errors are for exceptional failure, not routine control flow. Do not throw,
catch, allocate, or return `Error` instances to represent expected misses,
ordinary branch results, negative lookup results, failed candidate matches, or
other hot-path control states. Use typed result objects, booleans, sentinels, or
diagnostic records instead; only create real `Error` objects when the caller is
actually expected to handle an exceptional failure.

Avoid treating these as acceptable end states:

- cloning as routine eval isolation
- materialization as a normal internal eval strategy
- helper or wrapper growth that does not map to the target runtime model
- trading one deleted node for more expensive state graphs, recursive walks, or
  function-call overhead
- local green slices presented as architectural completion

For active architecture queues, a "full pass" is a swath of adjacent queue work,
not one tiny cleanup. Keep working within the active lane until one of these is
true: the lane is drained, the next step has materially different semantics,
the next step needs user/product judgment, evidence says the approach is wrong,
or a failing test/debugging thread needs focused investigation. This applies to
binding/scope work and to broader performance/cutting work. Use small focused
tests while iterating, then run the expensive review/build/benchmark gates once
at the batch boundary. Commit and push the batch, not each trivial deletion.

During active unreleased architecture refactors, do not treat a method or
helper as protected API merely because it is currently exported, public on a
class, or reachable from tests. If the surface was introduced as transitional
refactor machinery, is undocumented, unreleased, or was not explicitly approved
as API, prefer deleting it over preserving no-op compatibility shims. Check
repo usage and downstream workspace consumers, but do not keep public-looking
registry/fallback wrappers solely because they exist today.

If two approaches both pass tests, prefer the one with better measured or
well-supported runtime speed. Use memory pressure as the next tiebreaker, and
use object-count reduction only as a proxy when it covers total runtime objects
and supports those goals.

## Performance Architecture

Before writing or reviewing code on a hot path (core tree/eval/render,
grammar/parser, extend/selector algorithms), work from the canonical perf
checklist:

- **`docs/perf/BENCHMARKS.md` — the command-first index of the standard perf
  tests and old perf data.** To measure anything (jess vs Less 4.x, render
  hot-path, jess vs an older commit) or find historical/baseline numbers, start
  there instead of searching the tree. Never invent a benchmark harness.
- `docs/perf/V8-ARCHITECTURE.md` — the **numbered invariants** (1-11 at `facb641dd`;
  count them in the file rather than trusting a number here) ("before you write X,
  check Y") plus the regression-fixture catalogue of real incidents
  (`selectorAtoms` re-derivation, the `documentHasExtend` tree-walk, extend
  `.includes()` `O(n·m)`, polymorphic node shapes, the 20×7 `choice` fan-out,
  compose-integrity / stale-build degrade). Each invariant is backed by a
  mechanical gate where one exists; the gates run in
  `.github/workflows/pr-quality-gate.yml`.
- `docs/architecture/llm-quality-enforcement-design.md` — design of the enforcement
  layer (the `perf-architecture` skill, the `perf-architecture-reviewer` agent,
  and this cross-tool contract).

Load the `perf-architecture` skill before editing those paths; dispatch the
`perf-architecture-reviewer` before landing, and require **evidence per
invariant** from it — a bare "Approved" is not a valid review result. These
docs are the single source of truth; do not restate the invariant list in
tool-specific rules — point at `docs/perf/V8-ARCHITECTURE.md`.

## Semantics Architecture

Before deciding or changing **what Jess emits** — value serialization, selector
composition, dialect recognition, or any behavior visible in output CSS — work
from the canonical semantics checklist:

- `docs/architecture/SEMANTIC-INVARIANTS.md` — the **8 invariants** plus the
  incident catalogue (`emitValueInterp` precision split, the merge anchor
  flipped to less.js 4.x, parser-side selector joins, SCSS text-valued pseudo
  arguments). Each invariant carries a STATUS saying whether it is a gate, a
  buildable detector, a migration, or a reviewer obligation.
- `docs/architecture/core/DESIGN-DECISIONS.md` — the owner decision
  ledger. **A behavior with no ledger row is not a decided behavior.** Cite the
  SETTLED row a change relies on, or add an OPEN row.

Dispatch the `semantics-reviewer` before landing and require **evidence per
invariant**. A bare "Approved", "tests pass", or "matches less.js" is not a
valid review result — the last is forbidden as a justification by ledger rows
E1/E2/E5.

## Core Architecture Handoff

When working on the active evaluation-model refactor, use these docs as the canonical source:

- `docs/architecture/core/HANDOFF.md` for current architecture lanes,
  completion gates, the active queue, and verification
- `docs/architecture/core/AGGRESSIVE-CUTTING-REVIEW.md` and
  `pnpm run verify:aggressive-cutting-review` before committing queue passes
  that touch eval/render/lookup/traversal/copying paths

Use the handoff to understand the direction. Do not add broad status trackers
or stale architecture documents that mostly describe machinery the repo does
not currently have; update the bounded lane gates or node-family tracker
instead.

## Testing And Verification

- Run the smallest relevant test first while iterating.
- Before claiming completion, run the appropriate baseline or verification command for the affected area.
- **Done means landed on `origin/dev`, not "committed on my branch."** An agent
  finishes its own work: gates run and reported by name, an adversarial review
  passed, then rebase onto `origin/dev`, verify the fast-forward, and push. A
  branch that stops at "ready for someone else to merge" is unfinished, and the
  context needed to finish it dies with the agent that had it. The definition of
  done is:
  1. **Gates green, named.** Not a count, not "tests pass" — the specific gates
     for the touched surface, each named with its result, and any red one
     explained against its known baseline.
  2. **Adversarially reviewed.** Use the reviewer that matches the surface —
     `.cursor/agents/grammar-reviewer.md` (evidence per `const`),
     `perf-architecture-reviewer.md` (evidence per invariant),
     `semantics-reviewer.md`. A bare verdict, "tests pass", or a sampled review
     is an invalid result.
  3. **Landed.** `git fetch`, rebase or merge `origin/dev`, confirm the push is
     a fast-forward, push, then confirm `HEAD..origin/dev` is 0.
  A coordinator may sequence merges when lanes genuinely interact — but
  sequencing is an exception that must be stated with its reason, not the
  default. Defaulting to "hand it back" converts every finished lane into
  someone else's unfinished one.
- **Never push a red `dev`.** If landing would break it, say so and stop with
  the specific failure — that is the one legitimate reason not to finish.
- **On hot paths the reference class is a compiler, not an application.** Hot
  paths are `packages/core/src/ast/**` (`serialize.ts`, `provenance.ts`,
  `extend/**`), `packages/syntax/*/*-parser/src/**`, and `packages/parser-shared/**`.
  Idiomatic general-purpose JavaScript is not
  the bar: restarting a scan at index 0 inside a per-item loop over ordered
  data, allocating an array or string only to test `.length` or emptiness,
  per-node `WeakMap` side tables, and per-entry objects holding two integers are
  all defects here no matter how ordinary or readable they look. The bad version
  usually looks *better*, which is why it must be caught by counts rather than
  by reading. Full statement and incidents: `docs/perf/V8-ARCHITECTURE.md`
  invariant 11.
- **None of that class changes emitted bytes**, so correctness gates,
  byte-identity, and the full corpus stay green while the work is quadratic.
  Prove hot-path changes with counts — allocations, `indexOf` calls, iterations
  per render — not with timings; the timing harnesses currently cannot resolve
  small effects.
- **If a scope glob in `CLAUDE.md`, a `.cursor/rules/**` header, or a skill no
  longer resolves, fix it in the same change.** A guardrail pointed at a deleted
  directory is indistinguishable from a guardrail that passed. The `e96d1035d`
  regroup left every parser rule pointing at `packages/*-parser/**` and left
  `packages/core/src/ast/**` uncovered entirely; real invariant violations
  landed in that window.
- Before committing a parser-grammar change, run its parse-performance gate on
  the built artifact. Capture a named before/after comparison using the same
  fixture, Node runtime, warm-up, and timed samples; record the resolved parser
  and Parseman paths/versions with the result. The gate is mandatory even for a
  readability or cleanup change: grammar routing can change hot-path work
  accidentally. Treat a difference inside the documented harness noise as
  inconclusive, not a win or regression; investigate a material regression
  before committing. The parser review standard names the dialect harnesses and
  required correctness gates.
- **A before/after against your parent commit is not enough.** "Sub-noise means
  inconclusive" plus a reference point that moves every commit means a `+2%`
  change lands as noise and becomes the new baseline; twenty of those compound
  to `+49%` with every gate green. Also measure against the oldest cleanup-era
  commit you can build, record both deltas, and treat a *consistently positive
  direction* across consecutive commits as a real regression even when each
  magnitude is inside the band. Do not let the grammar cleanup slowly degrade
  parse performance. See the drift gate in
  `docs/architecture/parser/GRAMMAR-REVIEW-STANDARD.md`.
- If package B depends on package A, build A first when the workspace layout requires built outputs.
- When debugging, record what was tried, what happened, and the next step in the repo’s transient state files instead of expanding permanent guidance.

## Tool-Specific Rules

Tool-specific rule systems should stay thin:

- point back to `AGENTS.md` for repo-wide goals
- keep only the workflow details unique to that tool
- avoid copying branch summaries, active stage snapshots, or large architectural explanations

When a tool-specific rule becomes stale, replace it with a pointer to the canonical source instead of refreshing a duplicate summary.
