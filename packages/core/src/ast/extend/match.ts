/**
 * Match / construct — applies one extend instruction to a selector list.
 *
 *   - whole-branch match (exact & all): append the extender branches (dedup).
 *   - `all` sub-match: substitute the matched span in place with `:is(span, ext)`.
 *   - recurse into `:is()` grafts (transitive chaining lives inside them).
 */

import {
  branchHasAtom,
  branchSharesAtom,
  branchText,
  cloneBranch,
  cloneSeg,
  cloneSimple,
  compoundCovers,
  deepBnd,
  descendantBranch,
  isOrPlainSimpleTokens,
  leadingWrapperSegs,
  mkBranch,
  multisetEqual,
  multisetSubset,
  nearBnd,
  opaqueCompound,
  simpleTexts,
  textSimpleTokens
} from './ir.js';
import type { Branch, Compound, SelectorPart, Simple } from './ir.js';
import { compoundHasAmp } from './compose.js';
import { mergeCompound, NO_SIMPLES, wouldConflict } from './conflict.js';
import { recordAstExtendProfile } from './plan.js';
import type { PlanInstruction, PlanSubject } from './plan.js';
import { sharedContext } from './relative.js';

/**
 * Apply one instruction to a selector list (a rule's branches OR an `:is()`
 * arg). Returns a new list when it changed, else null. `extenderKeys` are the
 * extenders' texts (self-avoidance: never wrap a branch that IS an extender
 * contribution).
 */
export function applyInstruction(
  list: Branch[],
  target: Branch,
  extenders: Branch[],
  partial: boolean,
  extenderKeys: Set<string>,
  targetAtoms: Set<string>,
  extenderHidden = false,

  /*
   * The plain-text simple tokens around the `:is()` graft this list sits inside — non-empty
   * only when the fixpoint re-enters an instruction into a graft (`div:is(<list>).k` threads
   * `['div']` before and `['.k']` after). A member of the list is written with the simples
   * before the graft joining its FIRST compound and those after it its LAST (the Less 4.x
   * placement, ledger X3), so the element/id guard checks each side there (an extender that
   * would form `div ∧ span` is rejected even when `span` is re-tried through the graft).
   */
  outerBefore: readonly string[] = NO_TEXT,
  outerAfter: readonly string[] = NO_TEXT
): Branch[] | null {
  /*
   * `out` is the rewritten list, allocated at the first branch a sub-match rewrites (or
   * once appends need deduping); until then every branch is the input's own. Most
   * applications change nothing, and then nothing is allocated.
   */
  let out: Branch[] | null = null;
  let appends: Branch[] | null = null;
  let changed = false;
  let exactSelfExtender: boolean | undefined;

  /*
   * When this list sits INSIDE an `:is()` graft, a whole-branch append adds a NEW arm
   * that distributes over the enclosing compound — so an extender forming an invalid
   * two-type / two-id compound with the simples around the graft must be dropped here as
   * well (the append path, unlike the sub-wrap, has no matched compound of its own to
   * reason about). At the top level an append is a rule-level comma sibling that can never
   * conflict, so the input array is used verbatim — byte-identical, no allocation.
   */
  const appendExtenders = outerBefore.length > 0 || outerAfter.length > 0
    ? nonConflictingExtenders(outerBefore, outerAfter, extenders)
    : extenders;

  for (let index = 0; index < list.length; index++) {
    const b = list[index]!;

    /*
     * Core matcher comparison: one candidate branch tested against the target.
     * Opt-in, import-time-captured counter (undefined in production → no call, no
     * allocation); the sum across the fixpoint is the O(subjects·instructions·
     * branches) surface the extend-op-budget gate ceilings.
     */
    recordAstExtendProfile?.('astExtend.match.branchComparisons');
    const bKey = branchText(b);

    /*
     * [import:reference] chaining an extend off a branch that was itself an extend
     * PRODUCT from a hidden rule (`b.ext && b.hidden`) yields a hidden result — the
     * less.js per-chain `visibilityInfo`. An extend off an ORIGINAL hidden seed
     * (`!b.ext`) keeps the extender's own visibility, so the seed's `hidden` does
     * NOT force the append hidden. `effHidden` folds both into one decision.
     */
    const chainHidden = b.hidden === true && b.ext === true;
    const effHidden = extenderHidden || chainHidden;

    /*
     * Whole-branch EXACT match → append extenders as siblings. Matches by selector
     * EQUIVALENCY (EXTEND_RULES §0), not serialization: `.b.c` ≡ `.c.b`, and a target
     * may match THROUGH a base's crossable `:is()` graft — in a single compound
     * (`.x:is(.a, .b)` matched by `.x.a`), alongside trailing value (`.x:is(.a, .b).c`
     * by `.x.a.c`), across ANY number of segments (`.x:is(.a, .b) .y` by `.x.a .y`), or
     * as a lone-graft segment expanding (`:is(.a .b, .c) .d` by `.a .b .d`).
     */
    if (branchWholeMatch(b, target, false)) {
      out?.push(b);
      for (const e of appendExtenders) {
        pushExtender(appends ??= [], e, chainHidden);
      }
      continue;
    }

    /*
     * ATOM FAST-REJECT: every remaining (`all`) match — whole-branch subset,
     * sub-compound substitution, and `:is()`-graft chaining — requires the branch
     * to share at least one individual simple atom with the target (the matcher's
     * multiset-subset / graft-recurse can only fire on a common atom). A branch
     * disjoint from `targetAtoms` (graft-recursive, same extraction both sides)
     * provably yields `rewriteBranchPartial === null`, so skip the clone + double
     * `branchText` + substitute. ~98% of partial candidates on real fixtures are
     * atom-disjoint (measured), so this reject is the fixpoint's dominant lever.
     */
    const isExtender = partial && extenderKeys.has(bKey);
    if (isExtender && b.hidden === true && !effHidden && branchSharesAtom(b, targetAtoms)) {
      /* [import:reference] A hidden selector its own extender names (`.s .a` by `.s { .a, .q { &:extend(.a all); } }`) is shown as written, and the others take its place. */
      const self: Branch[] = [];
      const others: Branch[] = [];

      /* One pass, as each rewrite below makes over the same extenders. */
      for (const e of extenders) {
        (branchText(e) === bKey ? self : others).push(e);
      }
      const taken = (by: Branch[]): Branch | null =>
        rewriteBranchPartial(b, target, by, partial, extenderKeys, targetAtoms, outerBefore, outerAfter, false, true);
      if (taken(self) !== null) {
        const visible = cloneBranch(b);
        visible.hidden = false;
        out ??= list.slice(0, index);
        out.push(visible);
        const rewritten = others.length === 0 ? null : taken(others);
        if (rewritten !== null) {
          out.push(rewritten);
        }
        changed = true;
        continue;
      }
    }
    if (partial && !isExtender && branchSharesAtom(b, targetAtoms)) {
      /*
       * `all` whole-branch match: a multi-segment target whose every segment matches the
       * aligned branch compound across the WHOLE span with nothing left over (the
       * leading combinator aside). The matched span is the entire selector, so it
       * degenerates to a plain comma-append, NOT an `:is()`-wrap of the whole branch.
       * A compound with simples beyond the target's (`.a.b > .c.d` for `.a > .c`) is a
       * span substitution instead, which keeps those simples on the extender
       * (`substituteMultiCompound`).
       */
      if (branchWholeMatch(b, target, true) && sameCompoundSizes(b, target)) {
        out?.push(b);
        for (const e of appendExtenders) {
          pushExtender(appends ??= [], e, chainHidden);
        }
        continue;
      }

      /*
       * [import:reference] a HIDDEN sub-part `all` match adds only invisible copies
       * (less.js comma-expands the extender with the extender's hidden visibility),
       * which the serializer drops — so the VISIBLE base branch must be left EXACTLY
       * as authored (never rewritten into `:is(span, hidden-ext)`, which would leak
       * the hidden extender's text). Skip the in-place substitution for this branch;
       * the net visible effect of a hidden extender's sub-match is nothing.
      */
      if (!effHidden) {
        const retainMatched = b.hidden !== true;
        if (!retainMatched && exactSelfExtender === undefined) {
          exactSelfExtender = false;
          for (const extender of extenders) {
            if (branchWholeMatch(extender, target, false)) {
              exactSelfExtender = true;
              break;
            }
          }
        }
        const rewritten = rewriteBranchPartial(
          b,
          target,
          extenders,
          partial,
          extenderKeys,
          targetAtoms,
          outerBefore,
          outerAfter,
          retainMatched,
          exactSelfExtender === true
        );
        if (rewritten) {
          out ??= list.slice(0, index);
          if (!retainMatched) {
            /* Keep the authored hidden seed for chaining, beside its visible product. */
            out.push(b);
          }

          /* An extender a chained extend rewrites is still an extender, placed as one. */
          rewritten.ext = b.ext;
          out.push(rewritten);
          changed = true;
          continue;
        }
      }
    }
    out?.push(b);
  }

  if (appends !== null) {
    out ??= list.slice();

    /*
     * Build the presence index ONCE per apply (i.e. once per group per pass — the
     * fold collapses a target's N instructions into one call), not once per queued
     * extender. `appendDeduped` then folds every whole-branch append through it.
     */
    if (appendDeduped(out, appends, presenceIndex(out))) {
      changed = true;
    }
  }
  return changed ? out : null;
}

/** Each branch text of `out`, mapped to its index: the presence index {@link appendDeduped} reads. */
function presenceIndex(out: readonly Branch[]): Map<string, number> {
  const present = new Map<string, number>();
  for (let index = 0; index < out.length; index++) {
    present.set(branchText(out[index]!), index);
  }
  return present;
}

/** True when `b` and `target` have compounds of the same sizes, segment by segment. */
function sameCompoundSizes(b: Branch, target: Branch): boolean {
  if (b.segments.length !== target.segments.length) {
    return false;
  }
  for (let k = 0; k < b.segments.length; k++) {
    if (b.segments[k]!.compound.value.length !== target.segments[k]!.compound.value.length) {
      return false;
    }
  }
  return true;
}

/**
 * Append `appends` onto `out`, skipping any branch whose text already occurs in
 * `out` (the whole-branch self-avoidance dedup). `present` is the caller-owned
 * text-to-output-index map, seeded once from `out` so a folded group's appends
 * dedup in a single pass and can replace an identical hidden survivor with a
 * visible clone. Mutates `out`/`present`; returns whether output or visibility
 * changed. */
export function appendDeduped(out: Branch[], appends: Branch[], present: Map<string, number>): boolean {
  let changed = false;
  for (const e of appends) {
    const k = branchText(e);
    const existingIndex = present.get(k);
    if (existingIndex === undefined) {
      out.push(e);
      present.set(k, out.length - 1);
      changed = true;
    } else if (out[existingIndex]!.hidden === true && e.hidden !== true) {
      /* A visible extender identical to a hidden seed makes the survivor visible. */
      const visible = cloneBranch(out[existingIndex]!);
      visible.hidden = false;
      out[existingIndex] = visible;
      changed = true;
    }
  }
  return changed;
}

/**
 * [import:reference] Queue an extender branch for appending. `forceHidden` (a chain
 * off a hidden extend product) overrides an otherwise-visible extender to hidden via
 * a clone (the shared contrib branch is never mutated); a branch already carrying its
 * extender rule's hidden bit is queued as-is (no allocation on the common path).
 */
function pushExtender(appends: Branch[], e: Branch, forceHidden: boolean): void {
  if (forceHidden && e.hidden !== true) {
    const c = cloneBranch(e);
    c.hidden = true;
    appends.push(c);
  } else {
    appends.push(e);
  }
}

/**
 * True when `target` matches the WHOLE of `b` — the append condition
 * `applyInstruction` uses for a whole-branch (exact/all) hit. This is the "the
 * extender becomes a SIBLING of the whole complex" signal the nested re-projection
 * reads to decide a cross-`&` flatten (a foreign whole-complex sibling cannot be
 * expressed as a local own-local rewrite). Delegates to the single `branchWholeMatch`:
 * the exact whole-branch equivalence/graft-cross for any instruction, plus the
 * multi-segment `all` subset for a partial one. A single-compound `all` sub-match
 * (which rewrites a compound IN PLACE, never appends a whole sibling) is deliberately
 * NOT a whole match (`branchWholeMatch`'s ALL-mode P<2 gate).
 */
export function branchWholeMatches(b: Branch, target: Branch, partial: boolean): boolean {
  return branchWholeMatch(b, target, false) || (partial && branchWholeMatch(b, target, true));
}

/** Sentinel for a find cursor that could not consume a graft arm. Distinct from
 *  `-1` (a legitimately exhausted find cursor). */
const NO_MATCH = -2;

/**
 * [&-boundary] The ampersand-boundary class of an instruction match against a
 * COMPOSED branch (its per-segment `bnd` origin, `compose.ts`): the structural
 * replacement for the emit-layer text heuristics.
 *
 *   - `'none'`     — the target does not match this branch at all.
 *   - `'local'`    — the matched span is ENTIRELY own-local (`bnd === 0`): the rule
 *                    keeps the match in place; no `&`-boundary is crossed.
 *   - `'within'`   — the matched span is ENTIRELY inherited from an ancestor `&`
 *                    (`bnd > 0`): the match is on the parent context, not this
 *                    ruleset's own selector.
 *   - `'crossing'` — the matched span straddles the boundary (some `bnd === 0` and
 *                    some `bnd > 0`): it cannot be expressed as a local rewrite.
 *
 * The span is located exactly as `applyInstruction` locates it (whole-branch append
 * vs sub-compound / sub-segment rewrite), then classified from `b.bnd`. `undefined`
 * `bnd` (a branch that never went through an `&`-compose) reads as all own-local.
 */
export type MatchBoundary = 'none' | 'local' | 'within' | 'crossing';

/**
 * [&-boundary] A boundary verdict PLUS the deepest ancestor `&`-hop the matched span
 * reaches (`maxBnd` = the largest `bnd` over the span; `0` for a purely own-local
 * span). `maxBnd` is the per-boundary HOIST LEVEL: a `'crossing'` match hoists out of
 * exactly `maxBnd` enclosing rule blocks (the nesting levels its span reaches into),
 * leaving strictly-outer ancestors (`bnd > maxBnd`) as wrappers — not blindly one
 * level, not always root. `'none'`/`'local'` carry `maxBnd = 0`.
 */
export interface SpanBoundary {
  boundary: MatchBoundary;
  maxBnd: number;
}

function classifySpan(bnd: Int32Array | undefined, start: number, len: number): SpanBoundary {
  if (!bnd) {
    return { boundary: 'local', maxBnd: 0 };
  }
  let hasOwn = false;
  let hasAncestor = false;
  let maxBnd = 0;
  for (let i = start; i < start + len && i < bnd.length; i++) {
    const v = bnd[i]!;
    if (nearBnd(v) === 0) {
      hasOwn = true;
    } else {
      hasAncestor = true;
    }
    maxBnd = Math.max(maxBnd, deepBnd(v));
  }
  const boundary: MatchBoundary = hasOwn && hasAncestor
    ? 'crossing'
    : hasAncestor ? 'within' : 'local';
  return { boundary, maxBnd: hasAncestor ? maxBnd : 0 };
}

/**
 * Locate the matched span exactly as `applyInstruction` does, then classify it from
 * `b.bnd` and report the deepest ancestor hop it reaches (`{@link SpanBoundary}`).
 * `undefined` `bnd` (a branch that never went through an `&`-compose) reads as all
 * own-local.
 */
export function matchBoundarySpan(b: Branch, target: Branch, partial: boolean): SpanBoundary {
  // Whole-branch (exact/all) append: the span is the ENTIRE branch.
  if (branchWholeMatch(b, target, false) || (partial && branchWholeMatch(b, target, true))) {
    return classifySpan(b.bnd, 0, b.segments.length);
  }
  if (!partial) {
    return { boundary: 'none', maxBnd: 0 };
  }

  // Single-compound `all` sub-match: the first segment the target compound subsets.
  if (target.segments.length === 1) {
    const need = textSimpleTokens(target.segments[0]!.compound);
    for (let i = 0; i < b.segments.length; i++) {
      if (multisetSubset(need, textSimpleTokens(b.segments[i]!.compound))) {
        return classifySpan(b.bnd, i, 1);
      }
    }
    return { boundary: 'none', maxBnd: 0 };
  }

  // Multi-segment `all` sub-match: the first aligned span (mirrors substituteMultiCompound).
  const P = target.segments.length;
  for (let start = 0; start + P <= b.segments.length; start++) {
    if (spanAt(b, target, start)) {
      return classifySpan(b.bnd, start, P);
    }
  }
  return { boundary: 'none', maxBnd: 0 };
}

/**
 * [&-boundary] The furthest ancestor a compound of `b` comes from that an `&` joined to the
 * rule's own (`.e.c` of `.e { &.c {…} }`), where `target` matches it: one of several
 * compounds, or one that neither side has every simple of. 0 when there is none. `own` is
 * the rule's selector `b` was composed from, which ends as `b` does.
 */
function joinedReach(b: Branch, target: Branch, own: Branch): number {
  let reach = 0;
  const several = target.segments.length > 1;
  const need = target.segments[0]!.compound;
  for (let i = 0; b.bnd && i + target.segments.length <= b.segments.length; i++) {
    const origin = b.bnd[i]!;
    const at = own.segments[own.segments.length - b.segments.length + i];
    if (nearBnd(origin) !== 0 || deepBnd(origin) === 0 || at === undefined) {
      continue;
    }
    const { compound } = b.segments[i]!;
    if (several
      ? spanAt(b, target, i)
      : compoundCovers(compound, need) && !compoundCovers(at.compound, need) && !compoundCovers({ value: extraSimples(compound, at.compound) }, need)) {
      reach = Math.max(reach, deepBnd(origin));
    }
  }
  return reach;
}

/** Whether `target`'s compounds match those of `b` from segment `start` on, joined alike. */
function spanAt(b: Branch, target: Branch, start: number): boolean {
  for (let k = 0; k < target.segments.length; k++) {
    const ts = target.segments[k]!;
    const bs = b.segments[start + k]!;
    if (!compoundCovers(bs.compound, ts.compound) || (k > 0 && ts.combinator !== bs.combinator)) {
      return false;
    }
  }
  return true;
}

/** Whether a rule's own selector holds the whole of a target of several compounds, none joined to its parent's ({@link joinedReach}). */
export function spanHitsLevel(target: Branch, level: readonly Branch[]): boolean {
  return level.some(b => b.segments.some(({ compound }, start) =>
    start + target.segments.length <= b.segments.length && !compoundHasAmp(compound.value) && spanAt(b, target, start)));
}

export function classifyMatchBoundary(b: Branch, target: Branch, partial: boolean): MatchBoundary {
  return matchBoundarySpan(b, target, partial).boundary;
}

/**
 * The invariant CONTEXT of one whole-branch walk, passed BY REFERENCE so the recursion
 * threads only the two `(segIdx, findIdx)` cursors by value (no cloned cursor objects,
 * invariant 5). `base`/`target` are the two branches' segments; `partial` selects EXACT
 * vs ALL semantics; `memo` caches `(si, fi)` results (non-null only for a lone-graft
 * base, the sole forking source); `guard`/`guardMax` bound total visits (mirrors
 * solve.ts's `guardMax`) so a pathological graft nesting can never spin.
 */
interface Walk {
  base: readonly SelectorPart[];
  target: readonly SelectorPart[];
  partial: boolean;
  memo: Map<number, boolean> | null;
  guard: number;
  guardMax: number;
}

/**
 * The SINGLE whole-branch matcher. Decides whether `target` matches the WHOLE of `b`
 * — the append condition `applyInstruction` uses for a whole-branch (exact/all) hit —
 * crossing the base's structured `{ t: 'is' }` grafts. It REPLACES the four ad-hoc
 * predicates the whole-branch condition used to OR together (order-independent exact
 * equivalence, `:is()`-graft segment expansion, the single-compound dual-cursor graft
 * cross, and the multi-segment `all` subset), generalized to MULTI-segment selectors:
 *
 *   - `partial === false` (EXACT, EXTEND_RULES §0 — same elements): every aligned
 *     segment's compound is MULTISET-EQUAL (order-independent, consume-ALL: `.b.c` ≡
 *     `.c.b`, but `.b.b.c` ≢ `.b.c`), OR — when the base compound carries a graft —
 *     matched THROUGH it (`compoundCross`); a base segment that is a LONE graft expands
 *     its OR-arms into a segment span (`segSpanMatch`, e.g. `:is(.a .b, .c) .d` matched
 *     by `.a .b .d`). Combinators align at EVERY segment, including the head.
 *   - `partial === true` (ALL): a MULTI-segment (≥2) target whose every compound is a
 *     multiset SUBSET of the aligned base compound with internal combinators aligned
 *     (grafts dropped). A single-compound `all` target is deliberately NOT a whole
 *     match — it is a sub-compound rewrite (`substituteSingleCompound`) — so this
 *     returns false for it.
 *
 * A memoized `branchText` fast-ACCEPT runs FIRST (equal serializations ⇒ match,
 * allocation-free — reuses the cached `Branch.key`, and preserves interp-empty parity
 * like `.a@{x}` vs `.a`). For a graft-bearing base an ATOM SUBSET reject precedes any
 * fork: a target text atom no base branch can supply (grafts walked) makes the match
 * impossible, so it bails before a single OR-path is explored. The walk recurses BY
 * VALUE — numeric `(segIdx, simpleIdx)` cursors on the JS call stack, no cloned cursor
 * objects, no `valueOf()` — and is memoized on `(segIdx, findIdx)` so segment-graft
 * expansion stays polynomial.
 */
export function branchWholeMatch(b: Branch, target: Branch, partial: boolean): boolean {
  if (branchText(b) === branchText(target)) {
    return true;
  }

  /*
   * A single-compound `all` target is a sub-compound rewrite, never a whole-branch
   * append (the former `matchesWholeBranchSubset` P<2 guard). Exact mode still matches
   * a single compound by order-independent equality, so this gate is ALL-mode only.
   */
  if (partial && target.segments.length < 2) {
    return false;
  }

  /*
   * GRAFT-FREE FAST PATH (the overwhelmingly-common candidate): with no crossable graft
   * anywhere in the base there is nothing to fork, so no atom Set, no memo Map, no `Walk`
   * and no recursion — a flat per-segment multiset compare (the former inline
   * `branchExactEquivalent` / `matchesWholeBranchSubset` loops), allocation-identical to
   * dev. The recursive cross-through machinery is reserved for the rare grafted base.
   */
  if (!branchHasGraft(b)) {
    return flatWholeMatch(b.segments, target.segments, partial);
  }

  /*
   * ATOM FAST-REJECT (grafted base): every atom the target REQUIRES (its plain-text
   * value across all segments) must be suppliable by the base — its bare text value
   * plus every atom reachable inside a crossable graft. A required atom no branch
   * supplies is unmatchable, so bail before exploring any OR-path. Each required atom
   * is looked up in the base directly: a target holds a handful, so building the
   * base's atom set per comparison costs more than it saves.
   */
  for (const seg of target.segments) {
    for (const s of seg.compound.value) {
      if (s.t === 'text' && !branchHasAtom(b, s.text)) {
        return false;
      }
    }
  }

  /*
   * Memoize on (segIdx, findIdx) ONLY when the base has a lone-graft segment — the sole
   * source of segment-level forking. Without one the walk advances both cursors in
   * lockstep (linear), so no memo Map is allocated on that path either.
   */
  const walk: Walk = {
    base: b.segments,
    target: target.segments,
    partial,
    memo: hasLoneGraftSeg(b) ? new Map<number, boolean>() : null,
    guard: 0,
    guardMax: (b.segments.length + 2) * (target.segments.length + 2)
  };
  return segMatch(walk, 0, 0);
}

/**
 * Flat whole-branch compare for a graft-FREE base: same segment count, every aligned
 * compound EXACT multiset-equal (or, ALL-mode, a multiset subset) with combinators
 * aligned (EXACT includes the head; ALL ignores the leading combinator). No fork, so no
 * allocation beyond the per-segment `multiset*` the compare already needs.
 */
function flatWholeMatch(base: readonly SelectorPart[], target: readonly SelectorPart[], partial: boolean): boolean {
  if (base.length !== target.length) {
    return false;
  }
  for (let k = 0; k < base.length; k++) {
    const bs = base[k]!;
    const ts = target[k]!;
    if (!combAligned(k, bs.combinator, ts.combinator, partial) || !compoundMatch(bs.compound, ts.compound, partial)) {
      return false;
    }
  }
  return true;
}

/**
 * Walk `base`/`target` segments together from the head. A base segment that is a LONE
 * crossable graft forks its OR-arms into a segment span (`segSpanMatch`, exact only);
 * every other base segment consumes exactly ONE target segment (combinator-aligned
 * compound match). Success is BOTH cursors exhausted. Recurses BY VALUE (only the
 * `(si, fi)` numeric cursors vary; `w` is invariant, passed by reference); memoized on
 * `(si, fi)` when `w.memo` is non-null so segment-graft expansion stays polynomial.
 */
function segMatch(w: Walk, si: number, fi: number): boolean {
  if (si === w.base.length) {
    return fi === w.target.length;
  }
  if (fi === w.target.length || w.guard++ > w.guardMax) {
    return false;
  }
  const key = w.memo ? si * (w.target.length + 1) + fi : 0;
  if (w.memo) {
    const cached = w.memo.get(key);
    if (cached !== undefined) {
      return cached;
    }
  }
  const bSeg = w.base[si]!;
  const graft = w.partial ? null : loneGraftSimple(bSeg.compound);
  let result: boolean;
  if (graft) {
    result = false;
    for (const arm of graft.branches) {
      if (segSpanMatch(w, si, bSeg.combinator, arm, fi)) {
        result = true;
        break;
      }
    }
  } else {
    const fSeg = w.target[fi]!;
    result =
      combAligned(fi, bSeg.combinator, fSeg.combinator, w.partial)
      && compoundMatch(bSeg.compound, fSeg.compound, w.partial)
      && segMatch(w, si + 1, fi + 1);
  }
  if (w.memo) {
    w.memo.set(key, result);
  }
  return result;
}

/**
 * Consume a lone-graft base segment's OR-arm as a segment SPAN: the arm's segments
 * graft in at `fi` (the arm's first segment takes the parent graft segment's `headComb`,
 * the rest their own), each an EXACT combinator-aligned compound match. On success the
 * outer walk resumes past the consumed span. Exact-mode only (the caller gates it).
 */
function segSpanMatch(w: Walk, si: number, headCombinator: SelectorPart['combinator'], arm: Branch, fi: number): boolean {
  const armSegs = arm.segments;
  if (fi + armSegs.length > w.target.length) {
    return false;
  }
  for (let k = 0; k < armSegs.length; k++) {
    const aSeg = armSegs[k]!;
    const fSeg = w.target[fi + k]!;
    const combinator = k === 0 ? headCombinator : aSeg.combinator;
    if (combinator !== fSeg.combinator || !compoundMatch(aSeg.compound, fSeg.compound, false)) {
      return false;
    }
  }
  return segMatch(w, si + 1, fi + armSegs.length);
}

/** Head-combinator rule: EXACT aligns every combinator including the leading one; ALL
 *  ignores the leading combinator (`fi === 0`) and aligns only internal ones. */
function combAligned(fi: number, bCombinator: SelectorPart['combinator'], fCombinator: SelectorPart['combinator'], partial: boolean): boolean {
  return partial && fi === 0 ? true : bCombinator === fCombinator;
}

/**
 * Match one target compound against one base compound. EXACT: order-independent
 * multiset EQUALITY of the serialized value (grafts as opaque tokens), OR — when the
 * base carries a graft — a positional cross THROUGH it (`compoundCross`). ALL: the
 * target's plain-text simple tokens are a multiset SUBSET of the base's (grafts dropped, as
 * the former `matchesWholeBranchSubset`).
 */
function compoundMatch(baseC: Compound, findC: Compound, partial: boolean): boolean {
  if (partial) {
    return multisetSubset(textSimpleTokens(findC), textSimpleTokens(baseC));
  }
  if (multisetEqual(simpleTexts(baseC), simpleTexts(findC))) {
    return true;
  }
  return compoundHasGraft(baseC)
    && compoundCross(baseC.value, baseC.value.length - 1, findC.value, findC.value.length - 1);
}

/**
 * EXACT positional cross of one base compound's value through its crossable grafts.
 * Two cursors walk `base`/`find` back-to-front: a base TEXT simple must equal the
 * aligned find text simple; a base GRAFT forks over its single-segment OR-arms
 * (`consumeArm`), the first that lets the remaining cursors exhaust winning (a
 * descendant span cannot fit inside a compound, so multi-segment arms are skipped —
 * they are the lone-graft SEGMENT case handled by `segSpanMatch`). Success is BOTH
 * cursors exhausted. Recurses BY VALUE (the two numeric cursor indices).
 */
function compoundCross(base: readonly Simple[], bi: number, find: readonly Simple[], fi: number): boolean {
  if (bi < 0) {
    return fi < 0;
  }
  if (fi < 0) {
    return false;
  }
  const bs = base[bi]!;
  if (bs.t === 'text') {
    const fs = find[fi]!;
    return fs.t === 'text' && fs.text === bs.text && compoundCross(base, bi - 1, find, fi - 1);
  }
  for (const arm of bs.branches) {
    if (arm.segments.length !== 1) {
      continue;
    }
    const nf = consumeArm(arm.segments[0]!.compound.value, find, fi);
    if (nf !== NO_MATCH && compoundCross(base, bi - 1, find, nf)) {
      return true;
    }
  }
  return false;
}

/**
 * Consume a single-segment graft arm's `inner` value against `find` back-to-front
 * from `fi`, returning the new find cursor (may be `-1` when fully consumed) or
 * `NO_MATCH`. Text-only positional match; a non-text inner simple bails.
 */
function consumeArm(inner: readonly Simple[], find: readonly Simple[], fi: number): number {
  let f = fi;
  for (let j = inner.length - 1; j >= 0; j--) {
    const innerSimple = inner[j]!;
    if (f < 0 || innerSimple.t !== 'text') {
      return NO_MATCH;
    }
    const fs = find[f]!;
    if (fs.t !== 'text' || fs.text !== innerSimple.text) {
      return NO_MATCH;
    }
    f--;
  }
  return f;
}

/** True when any of a compound's value is a crossable `:is()` graft. */
function compoundHasGraft(c: Compound): boolean {
  for (const s of c.value) {
    if (s.t === 'is') {
      return true;
    }
  }
  return false;
}

/** True when any segment of a branch carries a crossable `:is()` graft. */
function branchHasGraft(b: Branch): boolean {
  for (const seg of b.segments) {
    if (compoundHasGraft(seg.compound)) {
      return true;
    }
  }
  return false;
}

/** The lone `:is()` graft when a compound is exactly one crossable graft simple, else
 *  null — the segment-level expansion case (`:is(.a .b, .c) .d`). */
function loneGraftSimple(c: Compound): Extract<Simple, { t: 'is' }> | null {
  return c.value.length === 1 && c.value[0]!.t === 'is' ? c.value[0]! : null;
}

/** True when a branch has a segment that is exactly one crossable graft — the only
 *  source of segment-level forking, so the memo is allocated only for these bases. */
function hasLoneGraftSeg(b: Branch): boolean {
  for (const seg of b.segments) {
    if (loneGraftSimple(seg.compound)) {
      return true;
    }
  }
  return false;
}

/**
 * Rewrite ONE branch for an `all` sub-match: substitute the matched span in
 * place, and recurse into any `:is()` grafts. Returns a new branch if changed.
 */
function rewriteBranchPartial(
  b: Branch,
  target: Branch,
  extenders: Branch[],
  partial: boolean,
  extenderKeys: Set<string>,
  targetAtoms: Set<string>,
  outerBefore: readonly string[],
  outerAfter: readonly string[],
  retainMatched: boolean,
  promoteIdentical: boolean
): Branch | null {
  const before = branchText(b);
  let work = cloneBranch(b);

  // (1) recurse into `:is()` grafts (transitive chaining lives inside them).
  work = recurseIntoGrafts(
    work,
    target,
    extenders,
    partial,
    extenderKeys,
    targetAtoms,
    outerBefore,
    outerAfter
  );

  // (2) span substitution against the (possibly graft-updated) branch.
  const beforeSubstitution = work;
  if (target.segments.length === 1) {
    work = substituteSingleCompound(
      work,
      target.segments[0]!.compound,
      extenders,
      outerBefore,
      outerAfter,
      retainMatched
    );
  } else {
    work = substituteMultiCompound(work, target, extenders, retainMatched);
  }

  const changedText = branchText(work) !== before;
  if (changedText || (work !== beforeSubstitution && promoteIdentical)) {
    return work;
  }
  return null;
}

/** Recurse an instruction into every `:is()` graft simple in the branch. A graft
 * `:is(<inner>)` distributes back over its compound's BARE text value: the simples before
 * it join an inner member's first compound and those after it its last, so they (plus the
 * outer context, where this branch's own first or last compound holds the graft) are the
 * conflict context threaded into the inner apply — keeping the element/id guard aware of
 * the full enclosing compound one level down. When a hidden reference seed produces a
 * visible rewrite, discard only the hidden arms from that rewritten graft; the caller
 * retains the untouched hidden seed separately for chaining. */
function recurseIntoGrafts(
  b: Branch,
  target: Branch,
  extenders: Branch[],
  partial: boolean,
  extenderKeys: Set<string>,
  targetAtoms: Set<string>,
  outerBefore: readonly string[],
  outerAfter: readonly string[]
): Branch {
  const last = b.segments.length - 1;
  const hidden = b.hidden === true;

  return mkBranch(b.segments.map((seg, k) => {
    const simples = seg.compound.value;
    const value: Simple[] = [];
    for (let index = 0; index < simples.length; index++) {
      const s = simples[index]!;
      if (s.t !== 'is') {
        value.push(s);
        continue;
      }
      const inner = applyInstruction(
        hidden ? hiddenArms(s.branches) : s.branches, target, extenders, partial, extenderKeys, targetAtoms, false,
        sideText(simples, 0, index, k === 0 ? outerBefore : NO_TEXT, true),
        sideText(simples, index + 1, simples.length, k === last ? outerAfter : NO_TEXT, false)
      );
      if (inner === null) {
        value.push(s);
        continue;
      }
      if (!hidden) {
        value.push({ t: 'is', branches: inner, fold: s.fold, authored: s.authored });
        continue;
      }
      let visibleCount = 0;
      for (let branchIndex = 0; branchIndex < inner.length; branchIndex++) {
        const branch = inner[branchIndex]!;
        if (branch.hidden !== true) {
          inner[visibleCount++] = branch;
        }
      }
      inner.length = visibleCount;
      if (visibleCount === 1 && inner[0]!.segments.length === 1) {
        const visibleValue = inner[0]!.segments[0]!.compound.value;
        for (let simple = 0; simple < visibleValue.length; simple++) {
          value.push(visibleValue[simple]!);
        }
      } else if (visibleCount > 0) {
        value.push({ t: 'is', branches: inner, fold: s.fold, authored: s.authored });
      }
    }
    return { combinator: seg.combinator, compound: { value } };
  }));
}

/**
 * The arms of a graft in a hidden seed, marked hidden: they are the seed's own selectors,
 * so an extend shows only what it appends to them or substitutes into them, never an arm
 * itself (`:is(.sm, .p) .k` + `.x:extend(.sm all)` → `.x .k`; ledger X13).
 */
function hiddenArms(arms: Branch[]): Branch[] {
  return arms.map((arm) => {
    const out = mkBranch(arm.segments, arm.key);
    out.bnd = arm.bnd;
    out.hidden = true;
    out.ext = arm.ext;
    return out;
  });
}

const NO_TEXT: readonly string[] = [];

/**
 * The plain-text simples of `simples[from..to)` that `skip` does not hold, with the outer
 * context on the far side: `outer` precedes them on the side before a slot (`leading`)
 * and follows them on the side after it. Returns `outer` itself when the range adds
 * nothing, so a lone graft or match allocates no array.
 */
function sideText(
  simples: readonly Simple[],
  from: number,
  to: number,
  outer: readonly string[],
  leading: boolean,
  skip?: ReadonlySet<string>
): readonly string[] {
  let out: string[] | null = null;
  for (let index = from; index < to; index++) {
    const s = simples[index]!;
    if (s.t === 'text' && skip?.has(s.text) !== true) {
      (out ??= leading ? [...outer] : []).push(s.text);
    }
  }
  if (out === null) {
    return outer;
  }
  if (!leading) {
    for (const text of outer) {
      out.push(text);
    }
  }
  return out;
}

/**
 * ELEMENT/ID CONFLICT GUARD. The matched compound is about to be wrapped as
 * `<before>:is(<matched>, <extenders…>)<after>`. `before` and `after` describe the same
 * element as the matched simple (owner 2026-10-09: same element ⇒ same compound), the
 * one an extender's LAST compound names (ledger X3), so an extender whose last compound
 * there would hold a SECOND distinct element type or a SECOND distinct id matches no
 * element and must NOT be wrapped. Returns the extenders that survive. The authored
 * simples are valid on their own.
 *
 * The rejection is PER EXTENDER, not all-or-nothing: a folded group can pair a benign
 * extender (`.b`) with a conflicting one (`span`), and only the conflicting one is
 * dropped — the tree-v1 `partialWrapMayConflict` reject applied at extender
 * granularity. When nothing conflicts the input array is returned as-is (no
 * allocation on the common path). See `./conflict.ts`.
 */
function nonConflictingExtenders(before: readonly string[], after: readonly string[], extenders: Branch[]): Branch[] {
  let kept: Branch[] | null = null;
  for (let i = 0; i < extenders.length; i++) {
    const e = extenders[i]!;
    const n = e.segments.length;
    const last = n > 0 ? textSimpleTokens(e.segments[n - 1]!.compound) : NO_TEXT;
    if (wouldConflict(after.length === 0 ? before : before.length === 0 ? after : [...before, ...after], last)) {
      // First conflict: materialize the survivors seen so far, then skip this one.
      kept ??= extenders.slice(0, i);
    } else if (kept !== null) {
      kept.push(e);
    }
  }
  return kept ?? extenders;
}

/** Substitute a single-compound target inside every matching compound. */
function substituteSingleCompound(
  b: Branch,
  targetCompound: Compound,
  extenders: Branch[],
  outerBefore: readonly string[],
  outerAfter: readonly string[],
  retainMatched: boolean
): Branch {
  const need = textSimpleTokens(targetCompound);
  const needSet = new Set(need);
  let matched = false;
  const last = b.segments.length - 1;
  const segments = b.segments.map((seg, k) => {
    const have = textSimpleTokens(seg.compound);
    if (!multisetSubset(need, have)) {
      return seg;
    }

    /*
     * Drop any extender whose wrap would form an invalid two-type / two-id compound with
     * the simples left on either side of the slot the group takes (the first matched
     * atom), the graft-inherited outer context included where this is the branch's first
     * or last compound. If none survive, leave this segment — and, if nothing else
     * changes, the branch — as authored.
     */
    const simples = seg.compound.value;
    let slot = 0;
    while (slot < simples.length) {
      const s = simples[slot]!;
      if (s.t === 'text' && needSet.has(s.text)) {
        break;
      }
      slot++;
    }
    const kept = nonConflictingExtenders(
      sideText(simples, 0, slot, k === 0 ? outerBefore : NO_TEXT, true, needSet),
      sideText(simples, slot + 1, simples.length, k === last ? outerAfter : NO_TEXT, false, needSet),
      extenders
    );
    if (kept.length === 0) {
      return seg;
    }
    matched = true;
    if (need.length > 1) {
      return {
        combinator: seg.combinator,
        compound: collapseMatchedAtoms(seg.compound, needSet, targetCompound, kept, retainMatched)
      };
    }

    /*
     * single-simple target: wrap each matched slot individually (deduping a
     * self-extend's `:is(x, x)` down to `x`).
     */
    return {
      combinator: seg.combinator,
      compound: {
        value: seg.compound.value.flatMap((s): Simple[] =>
          s.t === 'text' && needSet.has(s.text)
            ? isOrPlainSimpleTokens(retainMatched
                ? [descendantBranch([cloneSimple(s)]), ...kept]
                : kept)
            : [cloneSimple(s)])
      }
    };
  });
  return matched ? mkBranch(segments) : b;
}

/** Collapse contiguous matched atoms into one `:is(<matched>, ext)`, keep the rest. */
function collapseMatchedAtoms(
  compound: Compound,
  needSet: Set<string>,
  targetCompound: Compound,
  extenders: Branch[],
  retainMatched: boolean
): Compound {
  const matchedBranch = descendantBranch([opaqueCompound(targetCompound)]);
  const out: Simple[] = [];
  let placed = false;
  for (const s of compound.value) {
    if (s.t === 'text' && needSet.has(s.text)) {
      if (!placed) {
        out.push(...isOrPlainSimpleTokens(retainMatched ? [matchedBranch, ...extenders] : extenders));
        placed = true;
      }

      // subsequent matched atoms are subsumed by the :is()
    } else {
      out.push(cloneSimple(s));
    }
  }
  return { value: out };
}

/**
 * Substitute a multi-compound (P>1) target span in place. Finds a contiguous
 * segment run whose compounds each superset the target compounds and whose
 * internal combinators align; collapses the span into one `:is(span, ext)`.
 *
 * The span keeps its authored compounds as the matched member. The simples its first
 * compound has beyond the target join each extender's first compound, and those its
 * last compound has join the extender's last (the Less 4.x replacement:
 * `.header .header-nav:before` + `.footer .footer-nav:extend(.header .header-nav all)`
 * gives `.footer .footer-nav:before`); an extender they would give two element types or
 * two ids is dropped. An inner compound of the span must hold exactly the target's
 * simples, since an extra simple there has no place on the extender.
 */
function substituteMultiCompound(
  b: Branch,
  target: Branch,
  extenders: Branch[],
  retainMatched: boolean
): Branch {
  const P = target.segments.length;
  const segments = b.segments;
  for (let start = 0; start + P <= segments.length; start++) {
    let ok = true;
    for (let k = 0; k < P; k++) {
      const ts = target.segments[k]!;
      const bs = segments[start + k]!;
      if (!multisetSubset(textSimpleTokens(ts.compound), textSimpleTokens(bs.compound))
        || (k > 0 && k < P - 1 && bs.compound.value.length !== ts.compound.value.length)) {
        ok = false;
        break;
      }
      if (k > 0 && ts.combinator !== bs.combinator) {
        ok = false;
        break;
      }
    }
    if (!ok) {
      continue;
    }
    const before = extraSimples(segments[start]!.compound, target.segments[0]!.compound);
    const after = extraSimples(segments[start + P - 1]!.compound, target.segments[P - 1]!.compound);
    let placed = extenders;
    if (before.length > 0 || after.length > 0) {
      placed = [];
      const beforeText = textSimpleTokens({ value: before });
      const afterText = textSimpleTokens({ value: after });
      for (const e of extenders) {
        const p = placeAroundExtender(e, before, after, beforeText, afterText);
        if (p !== null) {
          placed.push(p);
        }
      }
      if (placed.length === 0) {
        return b;
      }
    }

    // Build the matched span text (segments start..start+P-1, internal combinators).
    const spanSegs: SelectorPart[] = [];
    for (let k = 0; k < P; k++) {
      const bs = segments[start + k]!;
      spanSegs.push({ combinator: k === 0 ? ' ' : bs.combinator, compound: { value: bs.compound.value.map(cloneSimple) } });
    }
    const matched = mkBranch(spanSegs);

    /*
     * The span is written back as authored (`ext` false), with every ancestor it repeats.
     * A rule that extends itself under its own context is its own extender too, written
     * without the context twice.
     */
    matched.ext = placed.some(e => branchText(e) === branchText(matched)) && sharedContext(b, start, matched, true) > 0;
    const isSeg: SelectorPart = {
      combinator: start === 0 ? ' ' : segments[start]!.combinator,
      compound: {
        value: isOrPlainSimpleTokens(retainMatched ? [matched, ...placed] : placed)
      }
    };
    const outSegs: SelectorPart[] = [];
    for (let i = 0; i < segments.length; i++) {
      if (i < start || i >= start + P) {
        outSegs.push(cloneSeg(segments[i]!));
      } else if (i === start) {
        outSegs.push(isSeg);
      }
    }
    return mkBranch(outSegs);
  }
  return b;
}

/** The simples of `base` beyond the plain-text simples `target` names (one each). */
function extraSimples(base: Compound, target: Compound): Simple[] {
  const need = textSimpleTokens(target);
  const out: Simple[] = [];
  for (const s of base.value) {
    const at = s.t === 'text' ? need.indexOf(s.text) : -1;
    if (at === -1) {
      out.push(cloneSimple(s));
    } else {
      need[at] = need[need.length - 1]!;
      need.length--;
    }
  }
  return out;
}

/** Extender `e` with `before` joined to its first compound and `after` to its last, or
 * null when either would hold two element types or two ids. Keeps `e`'s provenance.
 * `beforeText`/`afterText` are the two sides' text simples, read once per match. */
function placeAroundExtender(
  e: Branch,
  before: readonly Simple[],
  after: readonly Simple[],
  beforeText: readonly string[],
  afterText: readonly string[]
): Branch | null {
  const n = e.segments.length;
  const first = e.segments[0]!;
  const last = e.segments[n - 1]!;
  const firstText = textSimpleTokens(first.compound);
  if (wouldConflict(beforeText, firstText)
    || wouldConflict(afterText, n === 1 ? firstText : textSimpleTokens(last.compound))) {
    return null;
  }
  const head = mergeCompound(before, first.compound.value, n === 1 ? after : NO_SIMPLES);
  const tail = n === 1 ? head : mergeCompound(NO_SIMPLES, last.compound.value, after);
  if (head === null || tail === null) {
    return null;
  }
  const segments: SelectorPart[] = [{ combinator: first.combinator, compound: { value: head } }];
  for (let k = 1; k < n - 1; k++) {
    segments.push(cloneSeg(e.segments[k]!));
  }
  if (n > 1) {
    segments.push({ combinator: last.combinator, compound: { value: tail } });
  }
  const out = mkBranch(segments);
  if (e.ext) {
    out.ext = true;
  }
  if (e.hidden) {
    out.hidden = true;
  }
  return out;
}

/** How far a rule rises whose match crosses the `&`, and the leading selector segments the blocks it lands in supply ({@link crossHoist}). */
export interface CrossHoist {
  bubble: number;
  drop: number;
}

/**
 * Trigger C (EXTEND-SEMANTICS §7a), a structural ampersand-CROSSING sub-span: a
 * `all` sub-span match of rule `s` (composed `raw`) whose span straddles the `&` — some
 * segments own-local and some an ancestor's, or one an `&` joined ({@link joinedReach}) —
 * which triggers P (the whole parent) and X (whole branch) do not cover. `bubble` is the deepest ancestor
 * `&` the span reaches (`maxBnd`): the rule rises out of that many enclosing blocks;
 * `drop` is the leading wrapper-ancestor segments (`bnd > maxBnd`) the blocks left
 * around it supply and its header strips. `risenBy` — how far an ancestor rose itself.
 */
export function crossHoist(s: PlanSubject, raw: readonly Branch[], reaching: readonly PlanInstruction[], risenBy: (ancestor: PlanSubject) => CrossHoist | undefined): CrossHoist | null {
  if (s.parent === null) {
    return null;
  }
  let bubble = 0;
  let crosses = false;
  for (const inst of reaching) {
    if (!inst.partial) {
      continue;
    }
    for (let i = 0; i < raw.length; i++) {
      const b = raw[i]!;
      const span: SpanBoundary = inst.target.segments.length > 1 ? matchBoundarySpan(b, inst.target, true) : { boundary: 'none', maxBnd: 0 };
      const reach = raw.length === s.ownLocal.length ? joinedReach(b, inst.target, s.ownLocal[i]!) : 0;

      /* Whole-branch matches stay with trigger X, which keeps the extender-descends-from-parent guard the span alone cannot express. */
      crosses ||= (reach > 0 || span.boundary === 'crossing') && !branchWholeMatches(b, inst.target, true);

      /* Every span is written as one group, so the wrappers kept lie above them all. */
      bubble = Math.max(bubble, span.maxBnd, reach);
    }
  }
  if (!crosses) {
    return null;
  }

  /*
   * The ancestor prefix is shared across a subject's own-local alternatives (same
   * `s.path`), so the wrapper-segment count reads off any composed branch. A block that
   * holds a part of a compound the rule writes is no wrapper of it.
   */
  const { segments, bnd } = raw[0]!;
  for (let k = segments.length - 1; bnd && k >= 0 && nearBnd(bnd[k]!) <= bubble; k--) {
    bubble = Math.max(bubble, deepBnd(bnd[k]!));
  }
  let drop = leadingWrapperSegs(raw[0]!, bubble);

  /* An ancestor it rises out of may have risen itself: the rule lands beside it, in the blocks left around that one. */
  for (let up: PlanSubject | null = s.parent, out = 1; up !== null && out <= bubble; up = up.parent, out++) {
    const risen = risenBy(up);
    if (risen !== undefined) {
      bubble = Math.max(bubble, out + risen.bubble);
      drop = Math.min(drop, risen.drop);
    }
  }
  return { bubble, drop };
}
