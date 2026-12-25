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

/**
 * `run` with every hold lifted, for work placed before the read this is called
 * in. The map stays the same one, which {@link heldLater} keeps. The holds are
 * back once `run` returns or throws, as a read releases its own.
 */
export function unheld<F, T>(excluded: Exclusion<F>, run: () => T): T {
  if (excluded.size === 0) {
    return run();
  }
  const lifted = [...excluded];
  excluded.clear();
  try {
    return run();
  } finally {
    for (const [value, held] of lifted) {
      excluded.set(value, held);
    }
  }
}

/** Whether an entry of an {@link Exclusion} (`excluded.get(value)`) holds `frame`. */
export function holds<F>(held: F | F[] | undefined, frame: F): boolean {
  return held !== undefined && (held === frame || (Array.isArray(held) && held.includes(frame)));
}

/**
 * `run`, to call later under the holds `excluded` has now: work deferred past
 * the reads it was placed in still runs inside them. A hold `excluded` has
 * then is not taken twice, so holds do not compound through nested deferrals;
 * each one taken is released once `run` returns or throws. With no hold, `run`
 * itself.
 */
export function heldLater<F, T>(excluded: Exclusion<F>, run: () => T): () => T {
  if (excluded.size === 0) {
    return run;
  }
  let count = 0;
  let onlyValue: CallValue | undefined;
  let onlyFrame: F | undefined;
  for (const [value, held] of excluded) {
    if (Array.isArray(held)) {
      count += held.length;
      onlyValue = value;
      onlyFrame = held[0];
    } else {
      count += 1;
      onlyValue = value;
      onlyFrame = held;
    }
  }
  if (count === 1) {
    return heldOnce(excluded, onlyValue!, onlyFrame!, run);
  }
  const values = new Array<CallValue>(count);
  const frames = new Array<F>(count);
  let at = 0;
  for (const [value, held] of excluded) {
    if (Array.isArray(held)) {
      for (const frame of held) {
        values[at] = value;
        frames[at++] = frame;
      }
    } else {
      values[at] = value;
      frames[at++] = held;
    }
  }
  return heldAll(excluded, values, frames, run);
}

/** `run` under the one hold of `value` in `frame`. */
function heldOnce<F, T>(excluded: Exclusion<F>, value: CallValue, frame: F, run: () => T): () => T {
  return () => {
    if (holds(excluded.get(value), frame)) {
      return run();
    }
    exclude(excluded, value, frame);
    try {
      return run();
    } finally {
      release(excluded, value, frame);
    }
  };
}

/** `run` under the holds of each `values[i]` in `frames[i]`. */
function heldAll<F, T>(excluded: Exclusion<F>, values: readonly CallValue[], frames: readonly F[], run: () => T): () => T {
  return () => {
    let taken: number[] | null = null;
    for (let i = 0; i < values.length; i++) {
      if (!holds(excluded.get(values[i]!), frames[i]!)) {
        exclude(excluded, values[i]!, frames[i]!);
        (taken ??= []).push(i);
      }
    }
    try {
      return run();
    } finally {
      if (taken !== null) {
        for (const i of taken) {
          release(excluded, values[i]!, frames[i]!);
        }
      }
    }
  };
}
