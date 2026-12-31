/**
 * SOLVE — for every rule (subject), gather the instructions that REACH it
 * (same-or-descendant scope) and drive a fixpoint over its composed selector
 * branches: exact/whole-branch matches APPEND the extender branches; `all`
 * sub-matches substitute the matched span IN PLACE with `:is(<span>, <ext>)`;
 * produced branches re-route so a transitive/chained extend drains as more work.
 * Fire-once + value dedup terminate; a branch equal to an extender is never
 * self-wrapped.
 */

import { branchSharesAtom, branchText, cloneBranch, cloneSeg, collectBranchAtoms, mkBranch, visibleOnly } from './ir.js';
import type { Branch } from './ir.js';
import { composePath, PARENT_LEVEL } from './compose.js';
import { applyInstruction, branchWholeMatches } from './match.js';
import { placeholderSpecificity } from './place.js';
import { extendBranchSpecificity } from '../is-grouping.js';
import { foreignBranches, samePrefix } from './relative.js';
import { boundaryReaches, reaches, recordAstExtendProfile } from './plan.js';
import type { Plan, PlanInstruction, PlanSubject } from './plan.js';

/** An instruction's precomputed composed extender branches + their text keys. */
export interface Contrib {
  extenders: Branch[];
  keys: Set<string>;

  /** The graft-recursive union of the TARGET's individual simple atoms. A branch
   * disjoint from this set provably cannot whole-subset-match, sub-substitute, or
   * chain against the target (every such event needs a shared atom), so the
   * per-branch `all`-rewrite is skipped — the fixpoint's dominant fast-reject. */
  targetAtoms: Set<string>;
}
export type ContribMap = Map<PlanInstruction, Contrib>;

/**
 * Precompute each instruction's composed extender branches (+ their text keys)
 * for the fixpoint.
 *
 * A `Contrib` depends ONLY on its instruction — `composePath(inst.extenderPath)`,
 * `inst.extenderHidden` and `collectBranchAtoms(inst.target)` never read the subject
 * being solved — so passing `memo` (a caller-owned, render-scoped map) computes each
 * instruction AT MOST ONCE per plan instead of once per admitted subject. Already-
 * present entries are skipped; the memo is filled in place and returned, so it may
 * legitimately be a SUPERSET of `instructions` (`groupInstructions` only ever looks
 * up the reachable subset it was handed).
 *
 * SHARING INVARIANT (what makes the memo sound): a memoized contrib's branches are
 * reachable from more than one subject's result list, so they must never be mutated
 * after this function stamps them. That is already the engine's contract, not a new
 * constraint — `pushExtender` (match.ts) clones before forcing `hidden`, `cloneBranch`
 * carries provenance onto fresh objects, and every span rewrite builds a new branch
 * (see the `Branch.key` memo note in ir.ts, which relies on the same immutability).
 * The `ext`/`hidden` stamps below are pure functions of `inst`, so a per-subject
 * recompute produced byte-identical flags anyway; only the allocation was per-subject.
 */
export function buildContribs(instructions: readonly PlanInstruction[], memo?: ContribMap): ContribMap {
  recordAstExtendProfile?.('astExtend.buildContribs.calls');
  const contribs: ContribMap = memo ?? new Map();
  for (const inst of instructions) {
    if (contribs.has(inst)) {
      continue;
    }
    recordAstExtendProfile?.('astExtend.buildContribs.instructionsComposed');
    const extenders = composePath(inst.extenderPath);

    /*
     * [import:reference] tag each composed extender as an extend PRODUCT (`ext`) and
     * stamp its extender rule's visibility, in the SAME pass that keys them (no extra
     * iteration). `ext` lets the matcher tell a chained extend off a hidden extender
     * (→ hidden) from an extend off an original hidden seed; `hidden` keeps a branch
     * pulled from a hidden `(reference)` rule invisible.
     */
    const keys = new Set<string>();
    const weight = placeholderSpecificity(inst.target);
    for (const e of extenders) {
      e.ext = true;
      e.weight = weight;
      if (inst.extenderHidden) {
        e.hidden = true;
      }
      keys.add(branchText(e));
    }
    const targetAtoms = new Set<string>();
    collectBranchAtoms(inst.target, targetAtoms);
    contribs.set(inst, { extenders, keys, targetAtoms });
  }
  return contribs;
}

/**
 * Solve a subject over its FLAT (fully composed) selector branches. This is the
 * definitive model: extend operates on fully-qualified selectors, so a whole-
 * complex match expands to sibling branches and a proper sub-part match (a
 * compound or sub-run inside a longer complex) compacts to `:is(span, ext)`.
 * Exact (flag=1) matches ONLY the whole complex (never leaks into children);
 * `all` (flag=0) additionally matches sub-parts. Each rule solves INDEPENDENTLY
 * over its own composed form, so no separate child-parent propagation is needed.
 */
export interface SolveResult {
  /** The (possibly extended) branch list. When `changed` is false this is the
   * RAW seed, untouched — the caller keeps its authored/raw form. */
  list: Branch[];

  /** Whether the fixpoint actually changed the seed (drives `flatByRule`). */
  changed: boolean;
}

/**
 * Solve a subject over its already-composed seed. The seed (`composePath(path)`)
 * is passed in so `computeExtends` composes it at most ONCE (lazy + memoized);
 * this never recomposes. Returns the RAW seed with `changed: false` on a prefilter
 * miss or a no-op fixpoint, else the extended list with `changed: true`.
 */
export function solveComposed(
  seed: Branch[],
  scope: PlanSubject['scope'],
  boundary: PlanSubject['boundary'],
  plan: Plan,
  contribMemo?: ContribMap
): SolveResult {
  /*
   * Target-atom PREFILTER: the fixpoint can only ever change a subject whose
   * composed seed shares at least one individual simple atom with some instruction
   * target — a whole-branch/all/sub-part match and every transitive chain step all
   * require a common atom. A seed disjoint from `plan.targetAtoms` (both sides
   * extracted graft-recursively at the same per-simple granularity/normalization)
   * provably never matches nor chains, so skip solve and keep the RAW seed. This
   * prunes the ~92% of subjects that no target touches without running the fixpoint.
   */
  if (!seed.some(b => branchSharesAtom(b, plan.targetAtoms))) {
    return { list: seed, changed: false };
  }
  const reachable = plan.instructions.filter(i =>

    /*
     * A visible instruction may pull a reference subject into output. A confined
     * instruction (a reference sheet's, a composed module's) never aliases rules
     * outside the sheets it was loaded with.
     */
    boundaryReaches(i.boundary, boundary)
    && reaches(i.scope, scope));
  if (reachable.length === 0) {
    return { list: seed, changed: false };
  }

  /* A subject every instruction reaches folds the plan's instructions alike, so it shares one grouping. */
  const groups = reachable.length === plan.instructions.length
    ? plan.groups ??= groupInstructions(reachable, buildContribs(reachable, contribMemo))
    : groupInstructions(reachable, buildContribs(reachable, contribMemo));
  return runFixpoint(seed.map(cloneBranch), groups);
}

/**
 * A fold of every reachable instruction that shares an identical match condition —
 * same `(partial, extenderHidden, targetKey)` — into ONE apply. All such
 * instructions become applicable in the exact same round (identical target/flag),
 * so folding their composed extenders (concatenated in document order) into a
 * single `applyInstruction` call reproduces firing them one-by-one, and does the
 * per-branch target comparison ONCE per group instead of once per instruction. */
export interface InstGroup {
  target: Branch;
  partial: boolean;
  extenderHidden: boolean;
  targetKey: string;
  extenders: Branch[];
  keys: Set<string>;
  targetAtoms: Set<string>;
}

/**
 * Group reachable instructions by `(partial, extenderHidden, targetKey)`. Grouping
 * on the FULL match condition — not `targetKey` alone — keeps `exact` vs `all` and
 * visible vs hidden extends with the same target text in separate folds (they apply
 * differently), per the reviewed plan (F2). Extenders concatenate in the incoming
 * (document) order so a folded append list is byte-identical to the one-per-round
 * append order. Insertion order of the returned array is each group's first-seen
 * document position, so the fixpoint visits groups in document order. */
export function groupInstructions(reachable: readonly PlanInstruction[], contribs: ContribMap): InstGroup[] {
  const byKey = new Map<string, InstGroup>();
  for (const inst of reachable) {
    const c = contribs.get(inst)!;

    /*
     * A no-op instruction (no extenders and not a partial rewrite) never changes a
     * subject — drop it from every group exactly as the old per-instruction guard did.
     */
    if (c.extenders.length === 0 && !inst.partial) {
      continue;
    }
    const targetKey = branchText(inst.target);
    const gkey = `${inst.partial ? 1 : 0}|${inst.extenderHidden ? 1 : 0}|${targetKey}`;
    let g = byKey.get(gkey);
    if (g === undefined) {
      g = {
        target: inst.target,
        partial: inst.partial,
        extenderHidden: inst.extenderHidden,
        targetKey,
        extenders: [],
        keys: new Set<string>(),

        /*
         * Identical target text ⇒ identical graft-recursive target atoms, so the
         * first instruction's precomputed set is the group's set.
         */
        targetAtoms: c.targetAtoms
      };
      byKey.set(gkey, g);
    }
    for (const e of c.extenders) {
      g.extenders.push(e);
    }
    for (const k of c.keys) {
      g.keys.add(k);
    }
  }
  return [...byKey.values()];
}

export function runFixpoint(seed: Branch[], groups: readonly InstGroup[]): SolveResult {
  let list = seed;

  /*
   * FOLD: collapse instructions sharing a match condition into groups, then apply
   * ALL currently-matching groups in ONE pass (no `break`), re-passing only for
   * transitive chains. Firing one group per round and re-scanning the growing
   * branch list is the source of the measured Θ(n²) (`Σk`); folding does the
   * per-branch target comparison once per GROUP per pass instead of once per
   * instruction per round, so the shared-target fixpoint is linear.
   *
   * Byte-identity to the old fire-one-per-round loop rests on TWO facts:
   * (1) every instruction in a group has the identical target/partial/hidden, so
   * they always become applicable together — folding never fires one early;
   * (2) the branch SET does not depend on the order the groups fire in, and
   * document-ordered extender concatenation keeps the append order.
   *
   * Fire-once per GROUP: a group that has already CHANGED the subject never fires
   * again. A group whose target is not yet present stays UNFIRED so a later chained
   * change can still trigger it, and an extender added after an `all` group fired is
   * taken through that group then ({@link settleAdded}). `applyInstruction` returns null EXACTLY when it
   * changed nothing, so a non-null result IS the change signal — the IR is threaded
   * through every step and only the final list is serialized by the emit layer.
   */
  const fired = new Set<InstGroup>();
  const guardMax = (groups.length + 2) * (groups.length + 2);
  let rounds = 0;
  let ever = false;
  let roundChanged = true;
  while (roundChanged && rounds <= guardMax) {
    roundChanged = false;
    rounds++;
    for (const g of groups) {
      if (fired.has(g)) {
        continue;
      }
      const next = applyInstruction(
        list,
        g.target,
        g.extenders,
        g.partial,
        g.keys,
        g.targetAtoms,
        g.extenderHidden
      );
      if (next) {
        if (fired.size > 0) {
          settleAdded(next, list.length, fired, seed);
        }
        list = next;
        fired.add(g);
        roundChanged = true;
        ever = true;
      }
    }
  }
  return { list, changed: ever };
}

/**
 * Take each extender standing in `list` from `from` on, added by the group that just fired,
 * through the `all` groups that `fired` before it, so that a source order of the extends
 * gives no other selectors than another: `.q:extend(.e all) {} .e:extend(.a) {}` adds `.q`
 * to `.a` too. What those add is settled in turn. A group never takes its own extender, and
 * each extender is added once, so this ends. One that is a `seed` selector went through
 * them as that.
 */
function settleAdded(list: Branch[], from: number, fired: ReadonlySet<InstGroup>, seed: readonly Branch[]): void {
  const texts = new Set(list.map(branchText));
  const own = new Set(seed.map(branchText));
  for (let i = from; i < list.length; i++) {
    const text = branchText(list[i]!);
    for (const g of list[i]!.ext && !own.has(text) ? fired : []) {
      const met = !g.partial || g.keys.has(text) ? null : applyInstruction([list[i]!], g.target, g.extenders, true, g.keys, g.targetAtoms, g.extenderHidden);
      if (met === null) {
        continue;
      }
      list[i] = met[0]!;
      for (const added of met.slice(1)) {
        if (!texts.has(branchText(added))) {
          texts.add(branchText(added));
          list.push(added);
        }
      }
    }
  }
}

/** `seed` solved with `instructions` alone; `seed` itself when there are none. */
export function solveWith(seed: Branch[], instructions: readonly PlanInstruction[], memo?: ContribMap): Branch[] {
  return seed.length === 0 || instructions.length === 0 ? seed : runFixpoint(seed, groupInstructions(instructions, buildContribs(instructions, memo))).list;
}

/**
 * `list`, the solve of a rule with child rules whose own selectors are `raw`, as the header
 * its block keeps and the extenders written beside it with its declarations alone: each
 * exact extender and every extender of one, since none of them reaches a child rule
 * (ledger X2). What `all` extends alone bring into `raw` carries the children.
 */
export function splitExact(raw: Branch[], list: Branch[], reaching: readonly PlanInstruction[], memo: ContribMap): { header: Branch[]; splits: Branch[] } {
  if (!reaching.some(inst => !inst.partial)) {
    return { header: list, splits: [] };
  }

  /* [import:reference] A hidden selector its own exact extender shows is split off too: its child rules stay hidden. */
  const own = raw.filter(b => b.hidden === true);
  const shows = own.length > 0 && foreignBranches(own, visibleOnly(list)).length < own.length;
  if (list.length === raw.length && !shows) {
    return { header: list, splits: [] };
  }
  const header = solveWith(raw.map(cloneBranch), reaching.filter(inst => inst.partial), memo);
  const splits = foreignBranches(list, shows ? visibleOnly(header) : header);
  return { header: splits.length === 0 ? list : header, splits };
}

/**
 * Whether every selector of `header`, the solve of `raw`, still begins with the `drop`
 * leading compounds the blocks around the rule supply. An extend of an extender may replace
 * them (`.o { .a { .b {…} } }` with `.l:extend(.a .b all)` is in `.o .l`, and with
 * `.k:extend(.o .l all)` in `.k` alone). One of those compounds an extend rewrote where it
 * stands is still supplied, so they are compared as the same extends leave them before any
 * other compound.
 */
export function keepsWrappers(header: readonly Branch[], raw: Branch, drop: number, reaching: readonly PlanInstruction[], memo: ContribMap): boolean {
  const begins = (lead: Branch): boolean => header.every(b => b.segments.length > drop && samePrefix(b, lead, drop));
  if (drop === 0 || begins(raw)) {
    return true;
  }
  const [lead] = solveWith([mkBranch([...raw.segments.slice(0, drop), ...PARENT_LEVEL[0]!.segments].map(cloneSeg))], reaching, memo);
  return lead!.segments.length > drop && begins(lead!);
}

/**
 * Whether a rule written in the block of `s` may have the specificity of one of `splits`,
 * the extenders split off `s` ({@link splitExact}), so that which of the two is written last
 * decides. `listOf` is a rule's solved list, and `childrenOf` the rules written in its
 * block. A specificity nothing reads counts as a tie.
 */
export function tiesChild(s: PlanSubject, splits: readonly Branch[], listOf: (s: PlanSubject) => readonly Branch[], childrenOf: (s: PlanSubject) => readonly PlanSubject[]): boolean {
  const range = (list: readonly Branch[]): [number, number] => {
    const specificities = list.map(b => extendBranchSpecificity(b, false));
    return [Math.min(...specificities), Math.max(...specificities)];
  };
  const [low, high] = range(splits);
  const rules = [...childrenOf(s)];
  for (const rule of rules) {
    const [least, most] = range(listOf(rule));
    if (low < 0 || least < 0 || (low <= most && high >= least)) {
      return true;
    }
    rules.push(...childrenOf(rule));
  }
  return false;
}

/**
 * Whether an instruction's target is the whole of a visible branch of `list`, each target
 * looked for once. Never, when extends appended nothing to the `raw` selectors.
 */
export function extenderMatcher(list: readonly Branch[], raw: readonly Branch[]): (inst: PlanInstruction) => boolean {
  if (list.length <= raw.length) {
    return () => false;
  }
  const known = new Map<string, boolean>();
  return ({ target, partial }) => {
    const key = `${partial ? 1 : 0}|${branchText(target)}`;
    let hit = known.get(key);
    if (hit === undefined) {
      hit = list.some(b => b.hidden !== true && branchWholeMatches(b, target, partial));
      known.set(key, hit);
    }
    return hit;
  };
}
