# Variable Resolution Semantics

This is the reader-facing companion to
[`RESOLVER-SHAPE-SPEC.md`](./RESOLVER-SHAPE-SPEC.md).

## The two lookup modes

- `$foo` reads the live/current binding.
- `$^foo` reads through the scoped/final declaration lookup.
- Less `@foo` is the dialect spelling of the scoped/final lookup.
- `$!` and `$$` are retired and must not be documented as fallback spellings.

Both `$foo: value` and `$^foo: value` create or update the live and scoped
bindings. The reference sigil affects lookup only; it never selects a different
declaration kind.

## Assignments

`$foo?: value` tests the live map and creates/updates both bindings only on a
miss; `$^foo?: value` does the same against the scoped/final map. `$foo :=`
updates the live/current binding; `$^foo :=` updates the scoped/final binding.

## Scoped behavior

Scoped lookup is lazy, order-independent, and last-wins. An active declaration
is excluded while its RHS evaluates, which makes self-reference fall back and
terminates mutual cycles. A missing strict lookup throws `ReferenceError`.

## Live behavior

Live lookup reads in binding order: the binding most recently made before the
read's position, however lazily the value holding the read is evaluated (R5;
the owner: "lazy or not doesn't change lookup order", "$a reads in binding
order"). In `$a: 1; $b: $a; $a: 2`, `$b` is `1`; `$^b` is `1` too, as the
final `$b` reads the `$a` before it. The exception, confirmed by the owner: a
mixin, function or lambda body reads an outer binding as bound when it is
called. A call written inside a variable's value is not a further rule; it
follows from the two: the call is made at the value's position in binding
order, so its body reads as of there (derivation in
[`DESIGN-DECISIONS-NOTES.md`](DESIGN-DECISIONS-NOTES.md) § R5). Live lookup
never falls back to a scoped declaration, and scoped lookup never falls back
to a live cell.

## When a value is computed

A variable's value is computed on its first read, not where it is written: a
variable no read reaches is never computed, and a branch no read takes never
errors. Once computed it is reused by every later read of that binding in the
same activation (owner, 2026-12-02, asked whether a variable should "be
computed once on its first read and reused within that mixin call or block,
replacing 're-evaluated per reference'": *"yeah why not?"*). Each activation
has its own bindings, so a mixin called twice computes its variables twice.
How many times a function with a side effect runs is not part of this
(owner: *"side effect functions are not our concern"*).

The engine keeps the value with the context the read was made in (the math a
paren or a `calc()` around the read opens, an `isdefined` probe, the
document's policy) and computes it again for a read in another context. A
value that read a scoped binding is computed again once any scoped store has
been written since, as a scoped read is last-wins and a later write can change
it; a live read reads as of its position, so a value of live reads only is
kept for the activation. Reads of an exported (`@expose`) variable are
computed every time, as each read is recorded. Implementation:
`first-read.ts` `readBinding`; notes in
[`DESIGN-DECISIONS-NOTES.md`](DESIGN-DECISIONS-NOTES.md) § R1.

Implementation shape and performance invariants live in the resolver spec.
