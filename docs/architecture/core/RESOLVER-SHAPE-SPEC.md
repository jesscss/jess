# Jess AST v2 — Variable Lookup + Binding Shape

Status: active owner direction. This replaces prior `$!`-based sigil language.

## Public sigil contract

| Source form | Meaning |
| --- | --- |
| `$foo` | Live/current reference: consult cells only. |
| `$^foo` | Scoped/final reference: consult the declaration stack only. |
| `@foo` | Less dialect spelling for scoped/final lookup. |
| `$foo:` or `$^foo:` | Create or update **both** the live cell and scoped declaration binding. The spelling does not choose what is created. |
| `$foo?:` | Test the live map, then create/update both bindings only on a miss. |
| `$^foo?:` | Test the scoped/final map, then create/update both bindings only on a miss. |
| `$foo :=` | Update the live/current binding. |
| `$^foo :=` | Update the scoped/final binding. |

`$!` and `$$` are retired. They have no compatibility recommendation or parser
fallback. `$^name` is a scoped/final lookup, not a third binding store.

## Frame shape

```
Frame {
  parent
  kind: 'scope' | 'transparent'
  declIndex: DeclIndex | null       // shared, immutable stack index
  cells: Map<name, BindingCell> | null // per-activation mutable current values
  reassign: Map<name, VarDeclaration> | null
  callables: Map<name, MixinDef[]> | null
  propIndex: PropIndex | null
  pending: VarDeclaration[] | null
  importFallback: Frame | null
  closureFrame: Frame | null
}
DeclIndex { byName: Map<name, VarDeclaration[]> }
PropIndex { byName: Map<name, Declaration[]> }
```

The two stores are deliberately separate. A live read never falls through to
`declIndex`; a scoped/final read never falls through to `cells`.

## Scoped lookup

A scoped/final read (`$^foo`, or Less `@foo`) walks `declIndex` from the
current frame toward its parent. Each name bucket is walked backwards and skips
declarations in the active exclusion set. This supplies lazy, last-wins,
order-independent resolution without a depth cap. The index is built once per
body and shared by reference; it is never mutated.

When a scoped declaration RHS is evaluated, that declaration is added to the
active exclusion set for the synchronous evaluation span. This lets a
self-reference fall back to an earlier or outer declaration and terminates
mutual cycles without a `MAX_VAR_DEPTH` limit.

An exclusion entry is the binding in its frame: the value node with the frame
the lookup reached it in (`packages/core/src/ast/exclusion.ts`). Every
activation of a mixin or detached ruleset binds the same nodes in a frame of its
own, so excluding a declaration in one activation leaves the next activation's
binding free, and recursion (`.fact(@n)`, a loop, a block passed down a
recursive mixin) reads its own activation's bindings. These reads that follow
a binding's value go through the set: a variable's value, a map member's base
and the member itself, the chain probes that ask what a value is, a callee
alias chain, and a detached-ruleset call while its body is spliced. The walk
that asks whether a parenthesized value computes (`slotComputation`) does not:
it follows references for at most 32 hops. Through the set it would read an
earlier binding where it now gives up, and some groups would print differently
(`@a: 1 + 1; @a: (@a); .x { v: (@a); }` prints `(2)`, and would print `2`). A map read of a
body (`@m[k]` of `@m: { … }`, `#ns[k]`) evaluates the body's members in one
frame per body and activation (`mapBodyFrame`), whatever is excluded, so a
member is one binding however many reads build the map and a cycle through
members ends without the DeclMap memo, which is only a cache. That frame is
made by the first read and kept, so what a member read does to it as a caller
(a mixin call's leaked variables, a published ruleset) stays for every later
read of the body in that activation.

A call in a value (`.m()[r]`, `$f()`, a Sass function) gives each call a fresh
activation, so exclusion does not end a call whose value calls it again with
nothing changed. Its body frame is one call deeper than the frame the call is
evaluated in, and the value it yields is read in that body frame, so a call
reached again from its own value is deeper each time. A runaway one ends as
R8's does: past the depth backstop, or on a native stack overflow, it is
`eval/mixin-recursion-limit` at the call (`mixin-recursion.ts`
`activationDepth`). The depth is how deeply a call is nested, carried on the
frame (`Frame.callDepth`), not a count of calls open in the render: calls that
await side by side are each as deep as their caller.

## Live lookup

A live read (`$foo`) walks only `cells` from the current frame outward and
resolves in binding order: to the binding most recently made before the read's
position (ledger R5). A live write pushes a new cell onto the name's chain
(`BindingCell.prev`); a live lookup never promotes, creates, or reads a scoped
stack entry by accident.

Values are still evaluated lazily, when first read, so a read inside a
variable's value runs after its position. Binding order keeps the lookup where
the read is written:

- Every live cell takes the next number of one counter when it is written
  (`BindingCell.at`), and every frame when it is made (`Frame.bornAt`); a hit
  carries its cell's number (`BindingHit.at`). The counter restarts at 0 once
  no render is in flight (`inRender`, around `serialize` and
  `prepareStaticImports`), so the numbers stay small integers; no frame or cell
  one render makes is read by a later one.
- Evaluating or following a binding's value (`withExcluded`, `following`,
  `withMemberExcluded`, a callee alias) hides, for that span, the cells written
  after the binding and before the evaluation began, in frames that already
  stood at the binding (`hideSince`, `hiddenBinding`, `inBindingOrder` in
  `binding-order.ts`). So `$a: 1; $b: $a; $a: 2` gives `$b` the first `$a`,
  and a map's `k: $a` reads the `$a` before the map.
- A cell written during the evaluation (a function's own locals and
  parameters) stands after the span, and a frame made after the binding (an
  activation) is never hidden. A nested deferred value nests its span in the
  enclosing one.
- A mixin, function or lambda called where it is written (in a rule, at a
  statement) has no span, so its body reads the binding current at the call.
  This is the owner-confirmed exception to reading in binding order.
- A call written inside a variable's value is made at the value's position in
  binding order, so its body reads as of there: `$a: 1; @function f() {
  @return $a; } $b: f(); $a: 2` gives `$b` `1`. This is derived from the R5
  wording and the exception above, not a rule of its own
  ([`DESIGN-DECISIONS-NOTES.md`](DESIGN-DECISIONS-NOTES.md) § R5).
- A built-in's CSS form rebinds its parameter cells in place on every call
  (`css-form.ts` `bindSlot`), so they stand outside binding order (`at` 0). An
  `as *` compose forwards its members to the module's final binding (ledger
  J6(e)), so the module frame is stamped after the forwarding cells.
- A scoped/final read (`$^foo`, `@foo`) is unchanged: last wins. A live read in
  the value it reaches still reads as of that value's binding.

Cost: one counter increment and one field per live write and per frame. A live
read with no span open pays one compare per cell it visits, and three compares
per open span otherwise. A gateway saves the session's current span (two
integers and one pointer) and puts it back; it allocates a three-field object
only when a span nests in another one. Each read made inside a deferred value
steps past every later write of the name in its frame, so N writes each read
that way cost N² steps; caching a variable's value on its first read per
activation makes that linear.

## Writes

Both declaration spellings create or update both stores. Assignment operators
use the target lookup mode exactly:

- `$foo?:` tests the live map and creates/updates both only when it misses;
  `$^foo?:` performs the same conditional operation against the scoped/final map.
- `$foo :=` updates the live/current binding; `$^foo :=` updates the scoped/final
  binding. The scoped path writes a per-activation `reassign` overlay.
- `!global` lowers to the live `:=` (`$foo :=`, ledger R6) at the SCSS boundary; it is not a
  separate root-write operation.

The exact SCSS lowering is recorded in
[`spec/R6-plugins-compat-modules.md`](./spec/R6-plugins-compat-modules.md).

## Other resolution facts

- Parameters and loop synthetic declarations participate in the scoped stack.
- `closureFrame` and `importFallback` stay distinct.
- Property/member lookup uses a lazy, body-cached `PropIndex`; bare variable
  reads do not consult it.
- Strict misses throw `ReferenceError`; explicitly optional operations receive a
  miss sentinel.

## Invariants and review gates

1. Shared `DeclIndex` is never mutated.
2. A `$` read touches only `cells`; a `$^`/`@` read touches only `declIndex`.
3. `reassign` is per activation and is read before the owning shared stack.
4. No parser or evaluator re-parses source to discover a variable, import, or
   interpolation boundary.
5. Tests cover self and mutual exclusion, live/scoped separation, current and
   outer `:=`, `?:`, unbound assignment, member ambiguity, and async exclusion
   release timing.
