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

/**
 * `run`, to call later under the holds `excluded` has now: work deferred past
 * the reads it was placed in still runs inside them. A hold `excluded` still
 * has then, or a repeat of one, adds nothing; what `run` throws is thrown as
 * `rethrow` makes it, before the holds are released.
 */
export function heldLater<F, T>(excluded: Exclusion<F>, run: () => T, rethrow: (error: unknown) => unknown): () => T {
  const taken: Array<[CallValue, F]> = [];
  for (const [value, held] of excluded) {
    for (const frame of Array.isArray(held) ? held : [held]) {
      taken.push([value, frame]);
    }
  }
  if (taken.length === 0) {
    return () => {
      try {
        return run();
      } catch (error) {
        throw rethrow(error);
      }
    };
  }
  return () => {
    const added = holdAgain(excluded, taken);
    try {
      return run();
    } catch (error) {
      throw rethrow(error);
    } finally {
      releaseHolds(excluded, added);
    }
  };
}

/** Hold each of `taken` that `excluded` does not hold now, and return those. */
function holdAgain<F>(excluded: Exclusion<F>, taken: ReadonlyArray<[CallValue, F]>): Array<[CallValue, F]> {
  const added: Array<[CallValue, F]> = [];
  for (const hold of taken) {
    if (!holds(excluded.get(hold[0]), hold[1])) {
      exclude(excluded, hold[0], hold[1]);
      added.push(hold);
    }
  }
  return added;
}

/** Release each of `taken` once. */
function releaseHolds<F>(excluded: Exclusion<F>, taken: ReadonlyArray<[CallValue, F]>): void {
  for (const [value, frame] of taken) {
    release(excluded, value, frame);
  }
}
