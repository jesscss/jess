/**
 * [R5 binding order] A live `$a` read resolves to the binding most recently
 * made before its position (ledger R5), however lazily the value holding the
 * read is evaluated.
 *
 * Every live binding takes the next number of one counter when it is written,
 * and every frame when it is made, so the numbers order them as execution made
 * them. Only their order matters, so one counter serves every render.
 *
 * A read executed where it is written gets its binding from the head of the
 * cell chain. A read inside a variable's value runs later, when the value is
 * first read, so {@link hideSince} hides the bindings written between the
 * value's own binding and that moment: `$a: 1; $b: $a; $a: 2` gives `$b` the
 * first `$a`. A binding written while the value evaluates (a function's own
 * locals) stands after the span and stays visible, as does every binding of a
 * frame made after the value's position (an activation a read built and kept).
 * Nested deferred values keep every enclosing span, so a function called inside
 * one still reads as of the value's position. A mixin, function or lambda
 * called where it is written has no span, so its body reads the binding current
 * at the call.
 */

import { holds, type Exclusion } from './exclusion.js';
import type { CallValue, VariableDeclaration } from './nodes.js';
import type { BindingCell, Frame } from './serialize.js';
import type { ValueGroup } from './value-eval.js';

/**
 * A span of binding order hidden from live reads: the bindings written after
 * `from` and up to `to`, held by frames made by `from`. `outer` is the next
 * enclosing span that still applies.
 */
export interface HiddenBindings {
  readonly from: number;
  readonly to: number;
  readonly outer: HiddenBindings | null;
}

/** What a render session holds while a deferred value evaluates: the spans hidden from live reads, or none. */
export interface BindingOrderState {
  hidden: HiddenBindings | null;
}

let order = 0;

/** The next number in binding order, for a live binding or a frame made now. */
export function nextBindingOrder(): number {
  return ++order;
}

/**
 * Whether the binding written at `at`, held by a frame made at `bornAt`, is
 * made after the position the current read stands at. With no span this is a
 * null check.
 */
export function hiddenBinding(s: BindingOrderState, at: number, bornAt: number): boolean {
  for (let w = s.hidden; w !== null; w = w.outer) {
    if (at > w.from && at <= w.to && bornAt <= w.from) {
      return true;
    }
  }
  return false;
}

/**
 * Hide the bindings made since `at` ({@link hiddenBinding}), for reading the
 * value of the binding written at `at`, and return the spans hidden before,
 * which the caller restores when the read is done. `at` 0 (a binding with no
 * place in binding order) and a binding nothing was made after hide nothing.
 * A span that starts at or before the enclosing one covers it; a later one (a
 * binding a function wrote while the enclosing value evaluated) is added to it.
 */
export function hideSince(s: BindingOrderState, at: number): HiddenBindings | null {
  const hidden = s.hidden;
  if (at === 0 || at >= order || (hidden !== null && at >= hidden.from && hidden.to === order)) {
    return hidden;
  }
  s.hidden = { from: at, to: order, outer: hidden !== null && at > hidden.from ? hidden : hidden?.outer ?? null };
  return hidden;
}

/**
 * `run`, which reads the value of the binding written at `at`, with the
 * bindings made since then hidden from its live reads ({@link hideSince}). The
 * span is held for the sync span of `run`, as an exclusion is.
 */
export function inBindingOrder<T>(s: BindingOrderState, at: number, run: () => T): T {
  const hidden = hideSince(s, at);
  try {
    return run();
  } finally {
    s.hidden = hidden;
  }
}

/** A binding a lookup reached: its value, the frame that value is evaluated in, and what it evaluated to, if it has been. */
export interface BindingHit {
  value: CallValue;
  frame: Frame;
  evaluated: ValueGroup | null;

  /** The binding order of the cell the hit came from, or 0 when it came from none. */
  at: number;
}

/** What a live read needs of the lane it is made on. */
export interface LiveReadLane {
  readonly excluded: Exclusion<Frame | null>;
  readonly allowCallerScope: boolean;
  readonly s: BindingOrderState;
}

/**
 * The nearest last-wins binding for `name` (top of the nearest non-empty stack).
 * Used by the value-block / namespace paths that need the CURRENT value node
 * (e.g. to test for an `AnonymousMixin` / `Collection`); it does not honor exclusion
 * because those callers resolve a name to a concrete ruleset binding, not a lazy
 * self-referential value. The regular value read uses `resolveVarRef` instead.
 */
export function lookupLiveCell(frame: Frame | null, name: string, e?: LiveReadLane): BindingHit | undefined {
  let fb: Frame | null | undefined;
  for (let f = frame; f; f = f.parent) {
    /* Newest binding first, then the ones it shadowed — the live-store twin of
     * `lookupScopedBinding`'s backward walk over the per-name declaration stack. */
    for (let hit: BindingCell | null | undefined = f.cells?.get(name); hit; hit = hit.prev) {
      if (!holds(e?.excluded.get(hit.value), hit.valueFrame ?? f) && (e === undefined || !hiddenBinding(e.s, hit.at, f.bornAt))) {
        return { value: hit.value, frame: hit.valueFrame ?? f, evaluated: hit.evaluated, at: hit.at };
      }
    }
    if (f.fallback && !fb && (e === undefined || e.allowCallerScope || f.callerFallback !== true)) {
      fb = f.fallback;
    }
  }
  if (fb) {
    return lookupLiveCell(fb, name, e);
  }
  return undefined;
}

/**
 * The same-activation binding a new live write for `node.name` SHADOWS.
 *
 * This is the live-store equivalent of v1's `declarationBucketsByName`
 * (the deleted legacy scope frame), the per-name source-order history v1 kept
 * ALONGSIDE its current-value map. v2 collapsed the live store to one slot per
 * name, which is what left the exclusion walk with nothing to fall back onto.
 *
 * A re-executed declaration in a SHARED frame (a control block re-entered by a
 * loop) presents the SAME value node again. Chaining a node to itself would only
 * add a link the exclusion walk skips anyway — identity is what exclusion tests —
 * so an unchanged head is not stacked. That keeps the chain bounded by the
 * DISTINCT declarations of a name, exactly as v1's buckets were, rather than by
 * iteration count.
 */
export function liveCellPredecessor(
  cells: Map<string, BindingCell> | null,
  node: VariableDeclaration
): BindingCell | null {
  const existing = cells?.get(node.name);
  if (existing === undefined) {
    return null;
  }
  return existing.value === node.value ? existing.prev : existing;
}
