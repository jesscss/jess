/**
 * [R5 binding order] A live `$a` read resolves to the binding most recently
 * made before its position (ledger R5), however lazily the value holding the
 * read is evaluated.
 *
 * Every live binding takes the next number of one counter when it is written,
 * and every frame when it is made, so the numbers order them as execution made
 * them. Only their order within a render matters; the counter restarts once no
 * render is in flight ({@link inRender}).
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

import { afterSettled, type MaybePromise } from '@jesscss/awaitable-pipe';
import type { ResolvedOptions } from '../context.js';
import { DocumentContext } from '../document-context.js';
import { holds, type Exclusion } from './exclusion.js';
import type { CallValue, VariableDeclaration } from './nodes.js';
import type { BindingCell, Frame } from './serialize.js';
import type { ValueGroup } from './value-eval.js';

/**
 * A span of binding order hidden from live reads that encloses the current one:
 * the bindings written after `from` and up to `to`, held by frames made by
 * `from`. `outer` is the next enclosing span.
 */
export interface HiddenBindings {
  readonly from: number;
  readonly to: number;
  readonly outer: HiddenBindings | null;
}

/**
 * What a render session holds while a deferred value evaluates: the current
 * hidden span, `hiddenFrom` to `hiddenTo` (`hiddenTo` 0 when there is none), and
 * the spans it is nested in. A gateway saves the three and puts them back
 * ({@link restoreHidden}); only a span nested in another allocates.
 */
export interface BindingOrderState {
  hiddenFrom: number;
  hiddenTo: number;
  hiddenOuter: HiddenBindings | null;

  /**
   * The cell whose value the current hidden span was opened to read, while
   * its first read computes it ({@link lookupLiveCell} starts a walk of its own
   * name there), else `null`. Valid only while `hiddenFrom` is its `at`.
   */
  hiddenCell: BindingCell | null;

  /** The first read in progress ({@link ReadState}). */
  reading: ReadState;
}

/**
 * The first read in progress (`first-read.ts`), one per render: a scratch
 * session made inside it shares it, so a binding skipped while a mixin guard or
 * a capture evaluates there still counts against the read that reached it.
 */
export interface ReadState {
  /**
   * How many times a lookup has skipped a binding only because a read it is
   * inside holds it, other than `value` in `frame` ({@link excludedRead}). A
   * first read whose evaluation moved it read the value as of the reads around
   * it, so it is not kept.
   */
  skips: number;

  /** The value the innermost first read is computing, in the frame it is held in, or `null`. */
  value: CallValue | null;
  frame: Frame | null;
}

/**
 * Whether the binding of `value` in `frame` is skipped because a read holds it
 * (`held` is `excluded.get(value)`), counting the skip ({@link skipped}).
 */
export function excludedRead(s: BindingOrderState, held: Frame | null | Array<Frame | null> | undefined, value: CallValue, frame: Frame | null): boolean {
  return holds(held, frame) && skipped(s, value, frame);
}

/**
 * Count a skip of the binding of `value` in `frame`, which a read holds, in
 * {@link ReadState.skips}, unless it is the binding the innermost first read is
 * computing. Always `true`, for a caller that already knows the binding is held.
 */
export function skipped(s: BindingOrderState, value: CallValue, frame: Frame | null): true {
  const r = s.reading;
  if (value !== r.value || frame !== r.frame) {
    r.skips++;
  }
  return true;
}

let order = 0;
let renders = 0;

/** The next number in binding order, for a live binding or a frame made now. */
export function nextBindingOrder(): number {
  return ++order;
}

/**
 * `run`, a render (or its import preparation). When the last render in flight
 * settles, binding order restarts at 0, so it stays a small integer: no frame or
 * cell a render makes is read by a later one (a built-in's cached CSS form takes
 * binding order 0). ponytail: renders that always overlap never let it restart;
 * give each session its own counter if a long-running host renders that way.
 */
export function inRender<T>(run: () => MaybePromise<T>): MaybePromise<T> {
  renders++;
  return afterSettled(run, () => {
    if (--renders === 0) {
      order = 0;
    }
  });
}

/**
 * Whether the binding written at `at`, held by a frame made at `bornAt`, is
 * made after the position the current read stands at. With no span this is one
 * compare.
 */
export function hiddenBinding(s: BindingOrderState, at: number, bornAt: number): boolean {
  if (s.hiddenTo === 0) {
    return false;
  }
  if (at > s.hiddenFrom && at <= s.hiddenTo && bornAt <= s.hiddenFrom) {
    return true;
  }
  for (let w = s.hiddenOuter; w !== null; w = w.outer) {
    if (at > w.from && at <= w.to && bornAt <= w.from) {
      return true;
    }
  }
  return false;
}

/**
 * Hide the bindings made since `at` ({@link hiddenBinding}), for reading the
 * value of the binding written at `at`, and return the enclosing spans as they
 * were. The caller saves `hiddenFrom` and `hiddenTo` first and puts all three
 * back when the read is done ({@link restoreHidden}). `at` 0 (a binding with no
 * place in binding order) and a binding nothing was made after hide nothing. A
 * span that starts at or before the current one covers it; a later one (a
 * binding a function wrote while the enclosing value evaluated) nests in it, and
 * only then is the current span kept as an object.
 */
export function hideSince(s: BindingOrderState, at: number): HiddenBindings | null {
  const from = s.hiddenFrom;
  const to = s.hiddenTo;
  const outer = s.hiddenOuter;
  if (at === 0 || at >= order || (to !== 0 && at >= from && to === order)) {
    return outer;
  }
  if (to !== 0 && at > from) {
    s.hiddenOuter = { from, to, outer };
  }
  s.hiddenFrom = at;
  s.hiddenTo = order;
  return outer;
}

/** Put back the span a gateway saved around {@link hideSince}. */
export function restoreHidden(s: BindingOrderState, from: number, to: number, outer: HiddenBindings | null): void {
  s.hiddenFrom = from;
  s.hiddenTo = to;
  s.hiddenOuter = outer;
}

/**
 * `run`, which reads the value of the binding written at `at`, with the
 * bindings made since then hidden from its live reads ({@link hideSince}). The
 * span is held for the sync span of `run`, as an exclusion is.
 */
export function inBindingOrder<T>(s: BindingOrderState, at: number, run: () => T): T {
  const from = s.hiddenFrom;
  const to = s.hiddenTo;
  const outer = hideSince(s, at);
  try {
    return run();
  } finally {
    restoreHidden(s, from, to, outer);
  }
}

/** A binding a lookup reached: its value, the frame that value is evaluated in, and what it evaluated to, if it has been. */
export interface BindingHit {
  value: CallValue;
  frame: Frame;
  evaluated: ValueGroup | null;

  /** The binding order of the cell the hit came from, or 0 when it came from none. */
  at: number;

  /** The cell the hit came from, which keeps its value once read, or `null`. */
  cell: BindingCell | null;
}

/** What a live read needs of the lane it is made on. */
export interface LiveReadLane {
  readonly excluded: Exclusion<Frame | null>;
  readonly allowCallerScope: boolean;
  readonly s: BindingOrderState;
}

/** The frame of the document or composed module `f` is in. */
function outermost(f: Frame): Frame {
  let frame = f;
  while (frame.parent !== null) {
    frame = frame.parent;
  }
  return frame;
}

/**
 * [R16/R19/R20] The hermetic caller-read gate, the one place a NAME read (a
 * variable or a mixin) decides whether it may continue from `f` into its
 * `fallback`: a `callerFallback` frame's fallback is the ambient call site (mixin
 * body / detached ruleset / value-lambda / dispatch overlay), and a read reaches
 * it only under `allowCallerScope` (the legacy Less two-pass read), and never
 * across a `@compose`, whose module and importer see none of each other's names. Reads WITHOUT
 * a `Lane` (the `lookupVarIn`/path/chain walks) keep traversing, and so does
 * `parentExcludes` (R8), so member access and namespace descent are untouched.
 */
export function readsCaller(f: Frame, e: { readonly allowCallerScope: boolean } | undefined): boolean {
  return e === undefined || f.callerFallback !== true || (e.allowCallerScope && outermost(f) === outermost(f.fallback!));
}

/**
 * [R9/R16] The other direction: whether a mixin body or detached ruleset written
 * in `owner`'s document (the active one when it has none) gives its caller the
 * variables and mixins it declares. That is `allowLeakyScope`, and the file that
 * defines the body decides, as it does for `allowCallerScope`. A consumer with
 * no document policy leaks.
 */
export function leaksToCaller(owner: object | null | undefined, e: { readonly policy: Readonly<ResolvedOptions> | undefined }): boolean {
  return (owner instanceof DocumentContext ? owner.options : e.policy)?.allowLeakyScope !== false;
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
  const self = e?.s.hiddenCell ?? null;
  for (let f = frame; f; f = f.parent) {
    /*
     * Newest binding first, then the ones it shadowed — the live-store twin of
     * `lookupScopedBinding`'s backward walk over the per-name declaration stack.
     * A read made while a cell's first read computes its value (an accumulator
     * `$x: $x + 1` reading the `$x` before it) starts at that cell rather than
     * stepping past every later write of the name, which its span hides
     * (`jump`): a chain of N writes read from its newest costs N steps, not N².
     */
    const jump = self !== null && self.owner === f && self.at === e?.s.hiddenFrom && f.bornAt <= self.at && self.declaration.name === name ? self : null;
    const hiddenTo = jump === null ? 0 : e?.s.hiddenTo ?? 0;
    for (let hit: BindingCell | null | undefined = f.cells?.get(name); hit; hit = hit.prev) {
      if (jump !== null && hit.at > jump.at && hit.at <= hiddenTo) {
        hit = jump;
      }
      if (e === undefined
        ? true
        : !hiddenBinding(e.s, hit.at, f.bornAt) && !excludedRead(e.s, e.excluded.get(hit.value), hit.value, hit.valueFrame ?? f)) {
        return { value: hit.value, frame: hit.valueFrame ?? f, evaluated: hit.evaluated, at: hit.at, cell: hit };
      }
    }
    if (f.fallback && !fb && readsCaller(f, e)) {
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

/**
 * The variables whose values are being read, each spelled `sigil` + name, from
 * the missed `name`'s own to the one that read it (`@a`, `@b` for
 * `@a: @b; @b: @a`), when a read of `name` missed only because `hit`, the
 * binding it reaches with no exclusion, is one of them: a variable is left out
 * of its own value while it computes. Else `undefined`. Called only on a miss,
 * so a read that resolves pays nothing.
 */
export function readCycle(hit: BindingHit | undefined, sigil: string, name: string, frame: Frame | null, excluded: Exclusion<Frame | null>): string[] | undefined {
  if (hit === undefined || !excluded.has(hit.value)) {
    return undefined;
  }
  const cycle: string[] = [];
  for (const value of excluded.keys()) {
    if (cycle.length > 0 || value === hit.value) {
      const held = value === hit.value ? name : heldName(frame, value);
      if (held === undefined) {
        return [sigil + name];
      }
      cycle.push(sigil + held);
    }
  }
  return cycle;
}

/** The name `value` is bound to in `frame` or a frame it reads, for {@link readCycle}. */
function heldName(frame: Frame | null, value: CallValue): string | undefined {
  for (let f = frame; f; f = f.parent ?? f.fallback ?? null) {
    for (const [name, stack] of f.declIndex?.byName ?? []) {
      if (stack.some(declaration => declaration.value === value)) {
        return name;
      }
    }
    for (const [name, cell] of f.cells ?? []) {
      for (let c: BindingCell | null = cell; c; c = c.prev) {
        if (c.value === value) {
          return name;
        }
      }
    }
  }
  return undefined;
}
