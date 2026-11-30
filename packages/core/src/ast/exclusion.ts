import type { CallValue } from './nodes.js';

/**
 * The bindings reads are evaluating, each as its value node IN THE FRAME a
 * lookup reached it in. A lookup skips a binding held here and walks on to an
 * earlier one, so `@a: @a + 1` reads the `@a` before it, and a cycle ends when
 * the walk finds none.
 *
 * Every activation of a mixin or detached ruleset binds the same nodes in a
 * frame of its own, so the frame is part of the binding: excluding one
 * activation's `@x` leaves the next activation's `@x` free, and a recursive
 * call reads its own. A value excluded in one frame maps to that frame; in
 * several, to each of them, once per exclusion.
 *
 * A miss is one map lookup; the frame is compared only for a value that is
 * held. An entry is added before its value is evaluated and released in a
 * `finally`, so the exclusions of a read are exactly the reads it is inside.
 */
export type Exclusion<F> = Map<CallValue, F | F[]>;

/** An empty {@link Exclusion}: a lane that starts a read of its own. */
export function noExclusions<F>(): Exclusion<F> {
  return new Map();
}

/** Hold `value` in `frame` until {@link release}. */
export function exclude<F>(excluded: Exclusion<F>, value: CallValue, frame: F): void {
  const held = excluded.get(value);
  if (held === undefined) {
    excluded.set(value, frame);
  } else if (Array.isArray(held)) {
    held.push(frame);
  } else {
    excluded.set(value, [held, frame]);
  }
}

/** Release one {@link exclude} of `value` in `frame`. */
export function release<F>(excluded: Exclusion<F>, value: CallValue, frame: F): void {
  const held = excluded.get(value);
  if (!Array.isArray(held)) {
    if (held === frame) {
      excluded.delete(value);
    }
    return;
  }
  const at = held.lastIndexOf(frame);
  if (at !== -1) {
    held.splice(at, 1);
  }
  if (held.length === 0) {
    excluded.delete(value);
  }
}

/** Whether an entry of an {@link Exclusion} (`excluded.get(value)`) holds `frame`. */
export function holds<F>(held: F | F[] | undefined, frame: F): boolean {
  return held !== undefined && (held === frame || (Array.isArray(held) && held.includes(frame)));
}
