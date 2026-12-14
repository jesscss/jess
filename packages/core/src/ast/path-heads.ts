import { isValueSlotArray } from './css-grammar-helpers.js';
import { holds } from './exclusion.js';
import { isLiteralNode, type CallValue, type SelectorBranch } from './nodes.js';
import type { Frame } from './serialize.js';

/** An interpolated path head, the frame its interpolation resolves in, and the scoped variables it reads. */
export interface PathHead {
  readonly branch: SelectorBranch;
  readonly frame: Frame;
  readonly reads: readonly string[];
}

/** A frame's path heads ({@link Frame.pathHeads}). */
export interface PathHeads {
  readonly frame: Frame;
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

  /** A head reads a computed value, so every lookup scans the frame until a write drops this. */
  computed: boolean;
}

/**
 * [mixin-match] May a path starting with `first` start at one of the scoped
 * interpolated heads ({@link PathHeads.scoped})? They answer from `resolved`.
 * With none (at first, and after a write they could read), one lookup scans
 * the frame instead (`true`); the next resolves them unless the frame's own
 * scoped stores were written in between, so a lookup that hits never resolves
 * them twice, and a frame written between every two lookups is scanned each
 * time as it would be without heads. A head added since is resolved on its own.
 *
 * A resolution is kept only while every variable a head reads is bound to a
 * plain value: a literal, keyword or the evaluated text of a call argument
 * ({@link isLiteralNode}). Its atoms then depend only on which binding the
 * scoped name walk finds, and every frame that walk visits is watched
 * ({@link watchScopedRead}). A computed value (`@x: @y`, `@x: @m[@y]`, a call)
 * is read wherever it reaches, so a head reading one makes every lookup scan
 * the frame, re-resolving it, until a write to a visited frame lets the next
 * resolution look again. So does a resolution whose walk skipped a binding
 * for an exclusion. `firstAtoms` and `binding` are the evaluator's
 * `resolvedBranchAtoms` and `lookupScopedBinding`.
 */
export function scopedHeadsMayStart<E>(
  heads: PathHeads,
  first: string,
  e: E,
  firstAtoms: (branch: SelectorBranch, frame: Frame, e: E) => string[],
  binding: (frame: Frame, name: string, e: E, watch: ResolvedPathHeads) => { readonly value: CallValue } | undefined
): boolean {
  if (heads.resolved === undefined) {
    heads.resolved = { heads, atoms: null, done: 0, computed: false };
    watchScopedRead(heads.frame, heads.resolved);
    return true;
  }
  const at = heads.resolved;
  const atoms = at.atoms ??= new Set<string>();
  for (; !at.computed && at.done < heads.scoped.length; at.done++) {
    const head = heads.scoped[at.done]!;

    /* `binding` also marks `at` computed when an exclusion skipped a binding ({@link holdsFor}) */
    at.computed = head.reads.some((name) => {
      const value = binding(head.frame, name, e, at)?.value;
      return value === undefined || isValueSlotArray(value) || value.type === 'MixinCall' || !isLiteralNode(value);
    }) || at.computed;
    if (!at.computed) {
      atoms.add(firstAtoms(head.branch, head.frame, e)[0] ?? '');
    }
  }

  /* a write during the resolution leaves it unusable */
  return heads.resolved !== at || at.computed || atoms.has(first);
}

/**
 * [mixin-match] Records that a scoped read for `at` visited `frame`, so a write
 * to its scoped stores drops `at`. The scoped name walk (`lookupScopedBinding`)
 * calls this for each frame it visits, up to the one holding the binding and
 * through a caller fallback only when the chain missed: under the plain-value
 * rule of {@link scopedHeadsMayStart} those frames are everything `at` read.
 */
export function watchScopedRead(frame: Frame, at: ResolvedPathHeads): void {
  (frame.headWatchers ??= new Map()).set(at.heads, at);
}

/**
 * [mixin-match] {@link holds} for a scoped read made for `watch`: a binding the
 * read skips because an exclusion holds it (a value read inside its own
 * evaluation) makes `watch` computed, since an ordinary read lands elsewhere.
 */
export function holdsFor<F>(watch: ResolvedPathHeads | undefined, held: F | F[] | undefined, frame: F): boolean {
  const skipped = holds(held, frame);
  if (skipped && watch) {
    watch.computed = true;
  }
  return skipped;
}

let scopedWrites = 0;

/**
 * How many writes to a scoped binding store have been made ({@link scopedWrite},
 * {@link leakedWrite}). A variable's kept value that read a scoped binding is
 * reused only while this stands where it was when the value was computed
 * (`first-read.ts` `readBinding`): a scoped read is last-wins, so a later write
 * can change what it reads.
 */
export const scopedWriteCount = (): number => scopedWrites;

/** A mixin call leaked a variable into its caller's store, which a scoped read reaches ({@link scopedWriteCount}). */
export function leakedWrite(): void {
  scopedWrites++;
}

/**
 * [mixin-match] Every write to one of `frame`'s scoped binding stores after it
 * is built (its `reassign`, `cells`, `declIndex` or selected index) passes here,
 * so the path heads whose reads visited it resolve again ({@link watchScopedRead}),
 * and the kept values that read a scoped binding are computed again ({@link scopedWriteCount}).
 */
export function scopedWrite(frame: Frame): void {
  scopedWrites++;
  const watchers = frame.headWatchers;
  if (watchers !== null && watchers.size > 0) {
    for (const at of watchers.values()) {
      if (at.heads.resolved === at) {
        at.heads.resolved = undefined;
      }
    }
    watchers.clear();
  }
}
