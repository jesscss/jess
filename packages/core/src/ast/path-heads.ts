import type { SelectorBranch } from './nodes.js';
import type { Frame } from './serialize.js';

/** An interpolated path head and the frame its interpolation resolves in. */
export interface PathHead {
  readonly branch: SelectorBranch;
  readonly frame: Frame;
}

/** A frame's path heads ({@link Frame.pathHeads}). */
export interface PathHeads {
  readonly atoms: Set<string>;
  readonly scoped: PathHead[];
  readonly live: PathHead[];

  /**
   * The scoped heads' resolution: `undefined` until a lookup the plain `atoms`
   * miss, and again after a write {@link scopedWrite} reports.
   */
  resolved: ResolvedPathHeads | undefined;
}

/** One resolution of a frame's scoped heads; current while it is `heads.resolved`. */
export interface ResolvedPathHeads {
  readonly heads: PathHeads;

  /** The first atoms of `heads.scoped[0, done)`; `null` while one lookup has scanned the frame instead. */
  atoms: Set<string> | null;
  done: number;
}

/**
 * [mixin-match] May a path starting with `first` start at one of the scoped
 * interpolated heads ({@link PathHeads.scoped}) of `frame`? They answer from
 * `resolved`. With none (at first, and after a write they could read), one
 * lookup scans the frame instead (`true`); the next resolves them unless a
 * scoped store of `frame` or a frame its reads reach was written in between,
 * so a lookup that hits never resolves them twice, and a frame written
 * between every two lookups is scanned each time as it would be without
 * heads. A head added since is resolved on its own. `firstAtoms` is the
 * evaluator's `resolvedBranchAtoms`.
 */
export function scopedHeadsMayStart<E>(heads: PathHeads, frame: Frame, first: string, e: E, firstAtoms: (branch: SelectorBranch, frame: Frame, e: E) => string[]): boolean {
  if (heads.resolved === undefined) {
    heads.resolved = { heads, atoms: null, done: 0 };
    watchScopedReads(frame, heads.resolved);
    return true;
  }
  const at = heads.resolved;
  const atoms = at.atoms ??= new Set<string>();
  for (; at.done < heads.scoped.length; at.done++) {
    const head = heads.scoped[at.done]!;
    atoms.add(firstAtoms(head.branch, head.frame, e)[0] ?? '');
    watchScopedReads(head.frame, at);
  }

  /* a write during the resolution leaves it unusable */
  return heads.resolved !== at || atoms.has(first);
}

/**
 * [mixin-match] Records that `at` read scoped bindings from `frame`: every frame
 * a scoped read starting there can reach, by parent and by caller fallback
 * whatever the lane allows (`lookupScopedBinding`), watches `at` until a write
 * to it. A frame keeps one record per heads, so the list stays as short as the
 * number of heads resolved through it.
 */
export function watchScopedReads(frame: Frame | null | undefined, at: ResolvedPathHeads): void {
  for (let f = frame; f; f = f.parent) {
    const watchers = f.headWatchers ??= [];
    let i = 0;
    while (i < watchers.length && watchers[i]!.heads !== at.heads) {
      i++;
    }
    if (watchers[i] === at) {
      return;
    }
    watchers[i] = at;
    watchScopedReads(f.fallback, at);
  }
}

/**
 * [mixin-match] Every write to one of `frame`'s scoped binding stores after it
 * is built (its `reassign`, `cells`, `declIndex` or selected index) passes here,
 * so the path heads resolved through it resolve again ({@link watchScopedReads}).
 */
export function scopedWrite(frame: Frame): void {
  const watchers = frame.headWatchers;
  if (watchers !== null && watchers.length > 0) {
    for (const at of watchers) {
      if (at.heads.resolved === at) {
        at.heads.resolved = undefined;
      }
    }
    watchers.length = 0;
  }
}
