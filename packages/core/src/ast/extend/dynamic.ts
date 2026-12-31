/**
 * DYNAMIC — the extend facts the one render walk records, and the deferred fold that
 * applies them (EXTEND-SEMANTICS §1a, ledger X12).
 *
 * A rule a mixin call, a detached-ruleset call, an `@if`/loop body or an in-rule
 * `@import` places is reached only by the walk, so its extend facts are recorded there
 * ({@link DynamicExtendState}) and folded once the walk is done: header slots are
 * rewritten in place, and nested output is restructured where the re-solved plan moves
 * a block or splits an exact extender off it (ledger X22,
 * {@link restructureNestedSlots}): the walk records where the block, its body and its
 * child blocks start, and the blocks it is written in. Nothing is evaluated: the moved
 * and copied bytes are the ones the walk wrote.
 */

import { selectorBranchHasAmpersand, selectorBranchHasInterp } from '../nodes.js';
import type { ExtendInstruction, Ruleset, SelectorList, Stylesheet } from '../nodes.js';
import type { AtRuleBlock } from '../at-rule.js';
import type { SelectorUnits } from '../selector-text.js';
import { computeExtends } from './emit.js';
import type { CollapseMode, ExtendPlacementResults, ExtendResults, NestedRulePlan } from './emit.js';
import { branchFromSelector, branchSharesAtom, collectBranchAtoms, descendantBranch, levelFromSelectorList, selectorLevel, textSimple } from './ir.js';
import type { Level } from './ir.js';
import { buildsSharedName } from './compose.js';
import { hasInterpTarget } from './document.js';
import { plannedParent, recordAstExtendProfile } from './plan.js';
import { drop, insertAt, newEdits, rebuild } from './rebuild.js';
import type { BlockExtent, Edits, NestedOutput, NestedWriter, Piece } from './rebuild.js';
import type { AtRuleScopes, ExtendBoundary, PlanInstruction, PlanOverlay, PlanSubject } from './plan.js';

/**
 * The extend projection of one render placement: the static projection for the
 * static placement (`token` undefined), else that placement's own — null when the
 * plan projected nothing there. Never the static projection for a placed copy: it
 * holds the static copy of the same canonical rules (#359).
 */
export function placementProjection(
  ext: ExtendResults,
  token: object | undefined
): ExtendResults | ExtendPlacementResults | null {
  return token === undefined ? ext : ext.byPlacement?.get(token) ?? null;
}

/** Whether no element matches the composed `list`: every branch of it needs a placeholder, as {@link noteUnmatched} noted in `lists`. */
export const isUnmatched = (list: readonly string[] | null, lists: ReadonlySet<readonly string[]>): boolean =>
  list !== null && lists.size > 0 && lists.has(list);

/** `list`, noted in `lists` where it is one no element matches. */
export function noteUnmatched<T extends readonly string[] | null>(list: T, unmatched: boolean, lists: Set<readonly string[]>): T {
  if (unmatched && list !== null) {
    lists.add(list);
  }
  return list;
}

/** A header the extend plan wrote; null when it has no branch, as a placeholder rule nothing extends has none. */
const writtenHeader = (header: string[]): string[] | null => header.length > 0 ? header : null;

/**
 * [import:reference] Filter a rule's composed header down to its VISIBLE branches.
 * Returns `null` when the rule emits nothing (every branch hidden) — the caller then
 * skips the block entirely. A rule with no hidden branch (the overwhelming common
 * case: any document with no `(reference)` import) returns `header` unchanged, so the
 * serializer stays byte-identical. Shared by the live walk (`visibleHeader`) and the
 * deferred fold, so the two never diverge.
 *
 *  - extend folded a per-branch mask (`hiddenByRule`, aligned 1:1 with the FLAT
 *    header): keep the branches whose mask bit is false. This also handles a VISIBLE
 *    rule that received a hidden extender branch (drop just that branch).
 *  - no mask, and the rule is placed inside a `(reference)` import (`hidden`) where
 *    extend never changed it: all its (seed-only) branches are hidden → drop it.
 *    Hiding follows the placement, not the canonical rule: the same rule reached by a
 *    plain import, or called as a mixin from outside the reference import, is visible.
 */
export function visibleHeaderCore(
  rule: Ruleset,
  header: string[],
  projection: ExtendResults | ExtendPlacementResults | null,
  hidden: boolean
): string[] | null {
  const mask = projection?.hiddenByRule.get(rule);
  if (mask?.length === header.length) {
    const vis = header.filter((_, i) => mask[i] !== true);
    return writtenHeader(vis);
  }
  if (hidden && projection?.flatByRule.has(rule) !== true) {
    return null;
  }
  return writtenHeader(header);
}

/**
 * [import:reference] A hidden at-rule written only as a reserved container goes with its
 * reserved rules when none of them was revealed. Slots are recorded in emission order, so
 * the `revealed` chunks ascend and each container binary-searches them.
 */
export function blankUnrevealed(dyn: DynamicExtendState, revealed: readonly number[] | null, chunks: string[]): void {
  for (let c = 0; c < dyn.containerStarts.length; c++) {
    const start = dyn.containerStarts[c]!;
    const end = dyn.containerEnds[c]!;
    let lo = 0;
    let hi = revealed?.length ?? 0;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (revealed![mid]! < start) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    if (revealed === null || lo === revealed.length || revealed[lo]! >= end) {
      for (let i = start; i < end; i++) {
        chunks[i] = '';
      }
    }
  }
}

/** The part of the writer's state that says which hidden `(reference)` rules write their declarations. */
interface ShownRules { referenceImportDepth: number; shownContexts: Map<readonly string[], number> | null }

/** The context of an at-rule written as a declaration of its rule (`@starting-style`): its body takes no selector. */
export const LEAF_OF_RULE: string[] = [];

/** [import:reference] `ctx`, the context a hidden rule's body composes under, noted as that of a rule the walk writes (`shown`) or only walks for a rule in it. */
export function noteShown(ctx: string[] | null, shown: boolean, e: ShownRules): string[] | null {
  if (e.referenceImportDepth > 0 && ctx !== null) {
    (e.shownContexts ??= new Map()).set(ctx, shown ? e.referenceImportDepth : 0);
  }
  return ctx;
}

/**
 * [import:reference] Whether an at-rule body in the rule of context `ctx` writes that
 * rule's declarations: outside a `(reference)` sheet, or in a hidden rule the walk writes
 * (`.h { @media print { p: 1; } }` with a visible `.y:extend(.h)`). A hidden rule walked
 * only for a rule in it, and the root of a sheet imported in a rule, write none.
 */
export function writesOwn(ctx: readonly string[] | null, e: ShownRules): boolean {
  return e.referenceImportDepth === 0
    || (ctx !== null && (ctx === LEAF_OF_RULE || e.shownContexts?.get(ctx) === e.referenceImportDepth));
}

/**
 * The header the deferred rewrite writes for a nested slot: its re-solved own-local
 * header, or null for a hidden `(reference)` rule left with no visible branch. A
 * flattened plan keeps the header the walk wrote: {@link restructureNestedSlots} moves
 * the block out of the ones it crosses (a placeholder rule's has no header to keep). A block the walk
 * already wrote there takes the new header. The plan's header holds no hidden branch.
 */
export function nestedSlotHeader(ext: ExtendResults | null, slot: DynExtendSlot): string[] | null {
  const projection = ext === null ? null : placementProjection(ext, slot.token);
  const plan = projection?.nestedPlan.get(slot.rule);
  if (plan?.hoistNested && slot.walked?.hoistNested && plan.hoistBubble === slot.walked.hoistBubble) {
    return writtenHeader(plan.header);
  }
  if (plan === undefined || plan.flatten) {
    return slot.reserved && (plan === undefined || !slot.hiddenRef) ? null : slot.emitted;
  }

  /* As in {@link visibleHeaderCore}: a rule the solve changed that has no mask is visible in every branch. */
  const shown = !slot.hiddenRef || (projection!.flatByRule.has(slot.rule) && projection!.hiddenByRule.get(slot.rule)?.includes(false) !== false);
  return shown ? writtenHeader(plan.header) : null;
}

/**
 * What an entry `start, end, kind` of a block's record stands for ({@link DynExtendSlot.leaves}):
 * a declaration; a custom property; where a child rule was written; the opening of an
 * at-rule block holding the entries up to its close, its header and `{`; that close, the
 * whole block; a comment of a hidden `(reference)` rule, which goes when the rule does.
 */
export const DECLARATION = 0;
export const CUSTOM_PROPERTY = 1;
export const CHILD_RULE = 2;
const AT_RULE_OPEN = 3;
const AT_RULE_CLOSE = 4;
export const HIDDEN_COMMENT = 5;

/** An open block's record: its current part's first chunk and its body's, what it holds (undefined when untracked), and for an at-rule block the entry it opened with, else -1. */
interface BlockRecord {
  mark: number;
  body: number;
  leaves: number[] | null | undefined;
  opened: number;
}

/** Record `[start, end)` in `block`, if it is tracked and anything was written. */
export function recordLeaf(block: BlockRecord | undefined, start: number, end: number, kind: number): void {
  if (block?.leaves !== undefined && end > start) {
    (block.leaves ??= []).push(start, end, kind);
  }
}

/**
 * Record a rule written out of the blocks `open` from `from` to `count` in them, as it
 * comes between their declarations, and in the block it stands in. The blocks around that
 * one hold it as a part of the child it is in. One still closed, for a rule this one is
 * written in, has that rule there.
 */
export function recordRisen(open: ReadonlyArray<BlockRecord & { closed: boolean }> | null, from: number, count: number, start: number, end: number): void {
  let standsIn = from - 1;
  while (standsIn >= 0 && open![standsIn]!.closed) {
    standsIn--;
  }
  for (let i = Math.max(standsIn, 0); i < count; i++) {
    if (!open![i]!.closed) {
      recordLeaf(open![i], start, end, CHILD_RULE);
    }
  }
}

/** An at-rule block shares the record of the block it is written in. */
export function openAtRule(block: BlockRecord, host: BlockRecord): void {
  if (host.leaves !== undefined) {
    block.leaves = host.leaves ??= [];
    block.opened = block.leaves.push(block.mark, block.body, AT_RULE_OPEN) - 3;
  }
}

/** The at-rule block, or the part of it a rule rises out of, closed at chunk `end`. One that holds nothing recorded leaves no entry. */
export function closeAtRule(block: BlockRecord, end: number): void {
  const { leaves, opened } = block;
  if (!leaves || opened < 0) {
    return;
  }
  if (leaves.length === opened + 3) {
    leaves.length = opened;
  } else {
    leaves.push(block.mark, end, AT_RULE_CLOSE);
  }
}

/**
 * Whether an extend can split `rule` off or take its declarations: its own selector
 * shares an atom with a known target, or holds a `&`, which composes its parent's, or
 * is interpolated, which the walk resolves. The
 * fast-reject the planner applies, at walk time; a rule it rejects keeps the header the
 * walk wrote if the fold would split it. A rule the static plan holds reads the level
 * the planner built for it (`planned`, read into {@link DynamicExtendState.ownLevels}
 * once); only a rule the walk records builds its own.
 */
export function mayBeTarget(dyn: DynamicExtendState, rule: Ruleset, planned: ExtendResults | null): boolean {
  if (dyn.targetAtoms.size === 0) {
    return false;
  }
  if (rule.selector.selectors.some(branch => selectorBranchHasInterp(branch) || selectorBranchHasAmpersand(branch))) {
    return true;
  }
  if (!dyn.plannedLevels) {
    dyn.plannedLevels = true;
    for (const subject of planned?.subjects ?? []) {
      if (!dyn.ownLevels.has(subject.rule)) {
        dyn.ownLevels.set(subject.rule, subject.ownLocal);
      }
    }
  }
  return ownLevelOf(dyn, rule).some(branch => branchSharesAtom(branch, dyn.targetAtoms));
}

/**
 * Whether an extend may reveal a placeholder rule the walk records: it, or a rule open
 * around it, may be an extend target ({@link mayBeTarget}). A placeholder no known target
 * can name is never written, so it leaves nothing for the fold to drop.
 */
export function mayRevealPlaceholder(dyn: DynamicExtendState, rule: Ruleset, planned: ExtendResults | null): boolean {
  return mayBeTarget(dyn, rule, planned) || dyn.pathRules.some(open => mayBeTarget(dyn, open, planned));
}

/** An open block as its extent is read: its current part. */
interface OpenPart {
  readonly rule: unknown;
  readonly mark: number;
  readonly body: number;
  readonly idt: string;
  readonly leaves: number[] | null | undefined;
  readonly above: number;
  extent: BlockExtent | null;
}

/** The extent of `block`, kept on it once made. */
export const extentOf = (block: OpenPart): BlockExtent =>
  block.extent ??= { rule: block.rule !== null, mark: block.mark, body: block.body, end: -1, idt: block.idt, leaves: undefined, above: block.above };

/** The extents of the block at `index`, just closed at chunk `end`, and of the blocks it is written in, outermost first. */
function blockExtents(open: readonly OpenPart[], index: number, end: number): BlockExtent[] {
  const extents: BlockExtent[] = [];
  for (let i = 0; i <= index; i++) {
    extents.push(extentOf(open[i]!));
  }
  extents[index]!.end = end;
  extents[index]!.leaves = open[index]!.leaves;
  return extents;
}

/** The render state {@link extentsAt} reads. */
interface WalkState {
  readonly openBlocks: readonly OpenPart[] | null;
  readonly dynamicExtend: DynamicExtendState | null;
  readonly s: { readonly placeholderLists: ReadonlySet<readonly string[]> };
}

/** A block whose part closes, and the plan its rule is written under. */
interface ClosingPart {
  readonly index: number;
  readonly hidden: boolean;
  readonly slot: boolean;
  readonly tracked: boolean;
  readonly own: readonly string[] | null;
  readonly plan: NestedRulePlan | undefined;
}

/**
 * The extents of `block`, whose part ends at `end`, and of the blocks it is written in,
 * where the fold may restructure it; else null. Read as the part closes: a rule written
 * next may close the blocks around it, too, and open them again, as later parts.
 */
export function extentsAt(block: ClosingPart, end: number, e: WalkState): BlockExtent[] | null {
  return block.slot && (e.dynamicExtend === null ? splitsOff(block.plan) : block.tracked || block.hidden || isUnmatched(block.own, e.s.placeholderLists))
    ? blockExtents(e.openBlocks!, block.index, end)
    : null;
}

/**
 * The first `count` blocks of `open` that a rule written outside the `bubble` innermost
 * rule blocks closes, outermost first, from a rule block on. One already closed, for a
 * rule this one is written in, is not among them.
 */
export function blocksToClose<B extends OpenPart & { closed: boolean }>(open: readonly B[], count: number, bubble: number): B[] {
  let first = count;
  for (let left = bubble; first > 0 && left > 0;) {
    const block = open[--first]!;
    if (block.rule !== null) {
      left -= 1 + block.above;
    }
  }
  const blocks: B[] = [];
  for (; first < count; first++) {
    const block = open[first]!;
    if (!block.closed && (blocks.length > 0 || block.rule !== null)) {
      blocks.push(block);
    }
  }
  return blocks;
}

/** How many closed rules the rule block at `index` stands directly inside, up to the block at `outer`: one opened again in an anonymous `@layer` has no block for them there. */
export function closedAbove(open: readonly OpenPart[], outer: number, index: number): number {
  let above = open[index]!.above;
  for (let i = outer + 1; i < index; i++) {
    above += open[i]!.rule === null ? 0 : 1 + open[i]!.above;
  }
  return above;
}

/** The fold's output, with the extends it was re-solved with. */
type FoldOutput = NestedOutput<{ header: number; end: number }> & { compress?: boolean; extends: ExtendResults | null };

/** The edits of one fold, made on first use, with what they are made against. */
interface Fold {
  readonly out: FoldOutput;
  readonly writer: NestedWriter;
  readonly slots: readonly DynExtendSlot[];
  edits: Edits | null;
}

/** The edits of `fold`, with the blocks `slot` is written in, and its own, as ones that may be cut or left empty. */
function editsAt(fold: Fold, slot: DynExtendSlot): Edits {
  const { out, slots } = fold;
  const edits = fold.edits ??= newEdits(out.chunks.length, new Set(slots.flatMap(s => s.nested ? [s.chunkIndex] : [])));
  for (const block of slot.within!) {
    if (isAround(block, slot)) {
      mayEmpty(edits, block);
    }
  }
  return edits;
}

/** Whether `slot` is written in `block`: one closed before it, for it or a rule it is in to rise out of, is not around it. */
const isAround = (block: BlockExtent, slot: DynExtendSlot): boolean => block.end > slot.mark;

/** `block` may be cut or left empty; under compress, what it then ends with may be a declaration whose `;` goes. */
function mayEmpty(edits: Edits, block: BlockExtent): void {
  if (edits.blocks.has(block.mark)) {
    return;
  }
  edits.blocks.set(block.mark, block);
  const { leaves } = block;
  if (leaves && !edits.read.has(leaves)) {
    edits.read.add(leaves);
    for (let k = 0; k < leaves.length; k += 3) {
      if (leaves[k + 2] === DECLARATION) {
        edits.semis.add(leaves[k + 1]! - 1);
      }
    }
  }
}

/**
 * The first chunk of the outermost of the `bubble` innermost rule blocks of `slot` that is
 * around it: where it rises out from. One closed before it ({@link isAround}) counts
 * as one it has left already; its first chunk is before blocks that are opened again since.
 */
function risesFrom(slot: DynExtendSlot, bubble: number): number {
  const within = slot.within!;
  const own = within[within.length - 1]!;
  let from = own.mark;
  let left = bubble - own.above;
  for (let k = within.length - 2; k >= 0 && left > 0; k--) {
    const block = within[k]!;
    if (block.rule) {
      from = isAround(block, slot) ? block.mark : from;
      left -= 1 + block.above;
    }
  }
  return from;
}

/**
 * Apply each nested slot's re-solved plan where it restructures the block the walk
 * wrote (ledger X22): a flatten raises the block out of the ones it crosses, with its
 * hoisted header; an exact extender that cannot carry the block's child rules gets a
 * block of its own with the block's direct declarations (§7b); a hidden `(reference)`
 * rule nothing revealed goes. The extenders the static plan splits off are written here
 * too. Each is written where it stands in the source ({@link rebuild}). The chunks are
 * rebuilt once. A slot the walk did not track keeps what the walk wrote. `resolved` —
 * the fold re-solved; without it only hidden rules and static splits can change.
 */
export function restructureNestedSlots(out: FoldOutput, slots: readonly DynExtendSlot[], resolved: boolean, writer: NestedWriter): void {
  const fold: Fold = { out, writer, slots, edits: null };
  let revealed: Set<number> | null = null;

  /* The parts of each rule, read when its last one is reached: its splits are written between them. */
  const parts = new Map<number, DynExtendSlot[]>();
  for (const slot of slots) {
    if (slot.part) {
      const list = parts.get(slot.first);
      if (list === undefined) {
        parts.set(slot.first, [slot]);
      } else {
        list.push(slot);
      }
    }
  }
  for (const slot of slots) {
    if (!slot.nested || slot.within === null || (!resolved && !slot.reserved && !splitsOff(slot.walked))) {
      continue;
    }
    const projection = out.extends === null ? null : placementProjection(out.extends, slot.token);
    const plan = projection?.nestedPlan.get(slot.rule) ?? slot.walked;
    let shown = slot.reserved ? nestedSlotHeader(out.extends, slot) : slot.emitted;
    if (slot.hiddenRef && plan !== undefined && !plan.flatten && underShown(slot, revealed ??= revealedHidden(out.extends, slots))) {
      /* Under a hidden rule an extender revealed, the rule's own selector is written: it composes with the extender. */
      shown = writtenHeader(plan.header);
      out.chunks[slot.chunkIndex] = shown === null ? out.chunks[slot.chunkIndex]! : writer.selectors(shown, slot.indent);
    }
    const last = !slot.part || parts.get(slot.first)!.at(-1) === slot;
    if (plan?.flatten === true && slot.walked?.flatten !== true && slot.tracked) {
      const header = writtenHeader(plan.header);
      if (header === null && slot.hiddenRef) {
        hide(fold, slot, last);
      } else {
        raise(fold, slot, header, plan.hoistBubble ?? 1);
        if (header === null) {
          continue;
        }
      }
    } else if (shown === null || (slot.hiddenRef && plan?.flatten === true)) {
      hide(fold, slot, last);
    }
    if (last) {
      const rule = slot.part ? parts.get(slot.first)! : [slot];
      splitOff(fold, rule, plan?.splits, plan?.ahead, 0);
      splitOff(fold, rule, plan?.rootSplits, plan?.rootAhead, Infinity);
    }
  }
  if (fold.edits !== null) {
    rebuild(out, fold.edits, writer);
  }
}

/** Note the blocks `slot` is written in as ones written in parts: for it, or for a split of it. */
function markCut(edits: Edits, slot: DynExtendSlot): void {
  for (const block of slot.within!) {
    edits.cut.add(block.mark);
  }
}

/** Write the block of `slot` with `header`, outside the `bubble` innermost rule blocks it is written in; drop it where it has none. */
function raise(fold: Fold, slot: DynExtendSlot, header: string[] | null, bubble: number): void {
  const edits = editsAt(fold, slot);
  const to = slot.blockEnd;
  if (header === null) {
    drop(edits, slot.mark, to);
    return;
  }
  markCut(edits, slot);
  edits.header.set(slot.chunkIndex, fold.writer.selectors(header, slot.indent));
  edits.raised.set(slot.mark, { from: risesFrom(slot, bubble), depth: depthOf(fold, slot), to, order: edits.order });
}

/** The depth the block of `slot` was written at. */
const depthOf = ({ writer }: Fold, slot: DynExtendSlot): number => writer.indent === '' ? 0 : slot.indent.length / writer.indent.length;

/**
 * The first chunks of the hidden `(reference)` rules an extender reveals, the
 * outermost first so a rule's parent is decided before it: a rule written with a
 * visible branch, or one written under such a rule, whose own selector then composes
 * with the extender.
 */
function revealedHidden(ext: ExtendResults | null, slots: readonly DynExtendSlot[]): Set<number> {
  const shown = new Set<number>();
  for (let i = slots.length - 1; ext !== null && i >= 0; i--) {
    const slot = slots[i]!;
    const projection = slot.nested && slot.hiddenRef ? placementProjection(ext, slot.token) : null;
    const plan = projection?.nestedPlan.get(slot.rule);
    if (plan === undefined) {
      continue;
    }
    const visible = plan.flatten
      ? plan.header.length > 0
      : underShown(slot, shown) || nestedSlotHeader(ext, slot) !== null;
    if (visible) {
      shown.add(slot.mark);
    }
  }
  return shown;
}

/** Whether the rule block `slot` is written in directly is one of `shown`. */
function underShown(slot: DynExtendSlot, shown: ReadonlySet<number>): boolean {
  const within = slot.within!;
  for (let k = within.length - 2; k >= 0; k--) {
    if (within[k]!.rule && isAround(within[k]!, slot)) {
      return shown.has(within[k]!.mark);
    }
  }
  return false;
}

/**
 * Drop a hidden `(reference)` rule nothing revealed: its declarations, and the blocks that
 * leaves empty; a rule in it that was revealed stays written under it, as the flat writer
 * composes it under its hidden ancestors. A placeholder rule nothing extends goes whole:
 * every rule in it composes with the placeholder, so none is shown. `last` — the part of
 * the rule written last, whose record holds the declarations of them all.
 */
function hide(fold: Fold, slot: DynExtendSlot, last: boolean): void {
  const edits = editsAt(fold, slot);
  const { leaves } = slot;
  if (!slot.hiddenRef || leaves === undefined) {
    drop(edits, slot.mark, slot.blockEnd);
  } else if (last && leaves !== null) {
    for (let k = 0; k < leaves.length; k += 3) {
      if (leaves[k + 2]! <= CUSTOM_PROPERTY || leaves[k + 2] === HIDDEN_COMMENT) {
        drop(edits, leaves[k]!, leaves[k + 1]!);
      }
    }
    atRulesMayEmpty(edits, leaves, fold.writer.indent.repeat(depthOf(fold, slot) + 1), fold.writer.indent);
  }
}

/** The at-rule blocks `leaves` records, the outermost at indent `idt`, may be cut or left empty. */
function atRulesMayEmpty(edits: Edits, leaves: readonly number[], idt: string, indent: string): void {
  const bodies: number[] = [];
  for (let k = 0; k < leaves.length; k += 3) {
    if (leaves[k + 2] === AT_RULE_OPEN) {
      bodies.push(leaves[k + 1]!);
    } else if (leaves[k + 2] === AT_RULE_CLOSE) {
      const body = bodies.pop()!;
      mayEmpty(edits, { rule: false, mark: leaves[k]!, body, end: leaves[k + 1]!, idt: idt + indent.repeat(bodies.length), leaves: undefined, above: 0 });
    }
  }
}

/** Whether `plan` splits an exact extender off the rule's block (§7b). */
export function splitsOff(plan: NestedRulePlan | undefined): plan is NestedRulePlan {
  return plan !== undefined && (plan.splits.length > 0 || (plan.rootSplits?.length ?? 0) > 0);
}

/** Declarations of a split block: a run of the walk's chunks, the `;` after it under compress, or the close of an at-rule that many levels in. */
type SplitItem = readonly [from: number, to: number] | ';' | number;

/** What a rule's record holds next for the splits of that rule: the declarations met so far, in the at-rules `around` them, `opened` of which are open. */
class SplitItems {
  private items: SplitItem[] = [];
  private readonly around: number[] = [];
  private opened = 0;

  private readonly out: FoldOutput;

  constructor(out: FoldOutput) {
    this.out = out;
  }

  /** Take in a record entry that is no child rule. */
  add(from: number, to: number, kind: number): void {
    const { items, around } = this;
    if (kind === AT_RULE_OPEN) {
      around.push(from, to);
    } else if (kind === AT_RULE_CLOSE) {
      if (this.opened * 2 === around.length) {
        items.push(this.opened--);
      }
      around.length -= 2;
    } else if (this.out.chunks[from] !== '') {
      for (; this.opened * 2 < around.length; this.opened++) {
        items.push([around[this.opened * 2]!, around[this.opened * 2 + 1]!]);
      }
      if (this.out.compress === true && kind === DECLARATION) {
        items.push([from, to - 1], ';');
      } else {
        items.push([from, to]);
      }
    }
  }

  /** What was met since the last take, its at-rules closed; those still around open again for what follows. */
  take(): SplitItem[] {
    while (this.opened > 0) {
      this.items.push(this.opened--);
    }
    const { items } = this;
    this.items = [];
    return items;
  }
}

/**
 * Write the exact extenders `splits` of the rule written in `parts`, each a block of
 * the rule's declarations (§7b), in the at-rules they were written in, outside the
 * `bubble` innermost rule blocks the rule is in. They follow the rule's block, and are cut
 * with it: the declarations a child rule follows are written before that child, where it
 * may tie with an extender (`ahead`, {@link NestedRulePlan.ahead}) or a rule raised out
 * of it has the blocks closed there anyway. Those before the first child rule go
 * ahead of the block, which then stays whole. So the child rule wins over them as it does
 * in flat output. Each is written from the part of the rule it follows, so it stands in the
 * blocks and at-rules that part does.
 */
function splitOff(fold: Fold, parts: readonly DynExtendSlot[], splits: readonly string[][] | undefined, ahead: boolean | undefined, bubble: number): void {
  const last = parts.at(-1)!;
  const { leaves } = last;
  if (!leaves || splits === undefined || splits.length === 0) {
    return;
  }
  const { out, writer } = fold;
  const depth = depthOf(fold, last);
  const edits = editsAt(fold, last);
  parts.forEach(slot => editsAt(fold, slot));
  atRulesMayEmpty(edits, leaves, writer.indent.repeat(depth + 1), writer.indent);
  const met = new SplitItems(out);
  const flush = (at: Edits['after'], chunk: number, of: DynExtendSlot): void => {
    const items = met.take();
    if (items.length === 0) {
      return;
    }
    if (bubble > 0) {
      markCut(edits, last);
    }
    for (const header of splits) {
      insertAt(at, chunk, { from: risesFrom(of, bubble), own: of.mark, depth, write: to => splitBlock(writer, header, items, depth, to) });
    }
  };
  let part = 0;
  let first = true;
  for (let k = 0; k < leaves.length; k += 3) {
    const from = leaves[k]!;
    if (leaves[k + 2] !== CHILD_RULE && leaves[k + 2] !== HIDDEN_COMMENT) {
      met.add(from, leaves[k + 1]!, leaves[k + 2]!);
      continue;
    }
    for (; part < parts.length - 1 && parts[part]!.blockEnd <= from; part++) {
      flush(edits.after, parts[part]!.blockEnd - 1, parts[part]!);
      first = false;
    }
    const cut = edits.cut.has(from);
    if (first && ahead === true && !cut) {
      flush(edits.before, parts[0]!.mark, parts[0]!);
    } else if (ahead === true || cut) {
      flush(edits.after, Math.min(from, parts[part]!.blockEnd) - 1, parts[part]!);
    }
    first = false;
  }
  flush(edits.after, last.within!.at(-1)!.end - 1, last);
}

/** The block of a split: `header` over `items`, written at `depth`, at depth `to`. */
function splitBlock(writer: NestedWriter, header: readonly string[], items: readonly SplitItem[], depth: number, to: number): Piece[] {
  const idt = writer.indent.repeat(to);
  const block: Piece[] = [`${idt}${writer.selectors([...header], idt)}${writer.open}`];
  for (const item of items) {
    if (typeof item === 'object') {
      block.push({ from: item[0], to: item[1], levels: depth - to });
    } else {
      block.push(item === ';' ? item : { close: to + item });
    }
  }
  block.push({ close: to });
  return block;
}

/**
 * [extend/dynamic] One recorded target header slot: the render-buffer chunk holding a
 * rule's emitted selector header, plus everything needed to recompose it once the
 * deferred extend fold knows the rule's complete extended selector. Keyed per EMISSION
 * (`token` distinguishes loop/mixin iterations that share one canonical Ruleset node).
 */
export interface DynExtendSlot {
  rule: Ruleset;

  /** The at-rule in `rule` whose declarations the header is over, where the plan gave it one of its own ({@link ExtendResults.bubbleHeaders}). */
  bubbled: AtRuleBlock | undefined;
  token: object | undefined;
  chunkIndex: number;
  indent: string;
  hoistMode: boolean;

  /** The visible header branch texts actually emitted into the chunk. Serves as both
   * the change-detection baseline and the fallback header when the re-solve leaves
   * this rule unchanged. */
  emitted: string[];

  /** [import:reference] The rule was emitted inside a `(reference)` import: its own
   * seed branch is HIDDEN, so if no visible extender folds in, its block (chunks
   * `chunkIndex`…`blockEnd`) is blanked; otherwise its header is rewritten to the
   * visible extender branches only. */
  hiddenRef: boolean;

  /** The rule had no visible branch when the walk emitted it (a hidden `(reference)`
   * rule, or a placeholder rule): its block is RESERVED for an extend the fold may
   * still fold in, and blanked when none does. */
  reserved: boolean;

  /** Exclusive end of the block's chunk range (for blanking a hidden-ref rule the
   * fold leaves with no visible branch). */
  blockEnd: number;

  /** The header was emitted by the NESTED writer (`writeNestedRule`): the deferred
   * rewrite recomposes it from the re-solved NESTED projection (own-local `nestedPlan`
   * header), not the flat composed header. */
  nested: boolean;

  /**
   * [nesting] What the deferred fold restructures a nested block from
   * ({@link restructureNestedSlots}): its first chunk, what it holds
   * ({@link DECLARATION}; undefined when untracked), the extents of the blocks it is
   * written in and its own, outermost first (null when nothing can restructure it), and
   * the plan the walk wrote it under. -1, undefined and null for a flat slot. Only a
   * `tracked` one, an extend target may be, is raised.
   */
  mark: number;
  leaves: number[] | null | undefined;
  within: BlockExtent[] | null;
  tracked: boolean;
  walked: NestedRulePlan | undefined;

  /** A part of a rule that a risen `&` child cut. */
  part: boolean;

  /** The rule's first chunk, the same on each of its parts. */
  first: number;
}

/** [extend/dynamic] Facts collected during the one render walk for the deferred fold. */
export interface DynamicExtendState {
  root: Stylesheet;

  /** The pre-walk STATIC overlay (reference/static imported subjects) this render's
   * deferred fold must re-include alongside the dynamic facts. */
  baseOverlay: PlanOverlay;

  /** At-rule scope ids shared by the walk and the deferred fold's planner. */
  atRuleScopes: AtRuleScopes;

  /** The at-rule scope the walk is currently emitting into (EXTEND-SEMANTICS §8). */
  scope: number[];

  /** The sheet boundary the walk is currently emitting (a composed module or a
   * `(reference)` sheet): the import planner's, by import placement (`Emit.importPlacements`)
   * for an imported one and by module identity for a `@compose`. */
  boundary: ExtendBoundary | null;
  moduleBoundaries: Map<string, ExtendBoundary>;
  importedCopies: Map<string, ExtendBoundary[]>;

  /**
   * The flat writer's open rules, outermost first: each rule, its composed header,
   * and how its extend path starts (`PATH_NESTED` / `PATH_ROOT` / `PATH_OPAQUE`).
   * The selector IR of a path is built only when a recorded fact reads it
   * (`dynamicPathAt`), then kept in `pathMemo`.
   */
  pathRules: Ruleset[];
  pathHeaders: string[][];
  pathKinds: number[];
  pathMemo: Array<Level[] | undefined>;

  /** The walk's one resolution of an open rule's interpolated selector, when it has one
   * ({@link resolvedSelectorList}); its selector IR is built from it. */
  pathSelectors: Array<SelectorList | undefined>;

  /** The subject recorded for an open rule the nested writer records, or a stand-in for a planned one ({@link nestedSubjectParent}). */
  pathSubjects: Array<PlanSubject | undefined>;

  /** The placement an open rule was written at, the token of its header slots. */
  pathPlacements: Array<object | undefined>;

  /** A rule's own level, however often the walk places it: the one the static plan read
   * for it, else its selector's ({@link selectorLevel}). */
  ownLevels: Map<Ruleset, Level>;

  /** Hidden `(reference)` rules a walk-recorded extend may still reveal, and the
   * hidden rules enclosing them (#355). Null when nothing can be revealed. */
  revealRules: ReadonlySet<Ruleset> | null;
  revealAncestors: ReadonlySet<Ruleset> | null;

  /** Hidden at-rules around the rules in `revealRules`, and the chunk ranges of those
   * the walk wrote only as reserved containers (parallel arrays). */
  revealAtRules: ReadonlySet<AtRuleBlock> | null;
  containerStarts: number[];
  containerEnds: number[];

  /** Rules already accounted for statically (main + static imported preflight); a
   * rule outside this set is a dynamic emission whose facts are recorded at emit. */
  staticRules: ReadonlySet<Ruleset>;

  /** The atoms of every extend target the graph is known to hold before the walk (static and placed). */
  targetAtoms: Set<string>;

  /** {@link ownLevels} holds the levels the static plan built ({@link mayBeTarget}). */
  plannedLevels: boolean;

  /** The extend pre-pass's resolved selector lists ({@link EvalSession.resolvedSelectors}). */
  resolvedSelectors: ReadonlyMap<SelectorList, SelectorList>;

  /** {@link EvalSession.resolvedUnits}. */
  resolvedUnits: ReadonlyMap<SelectorList, SelectorUnits>;

  /** Each interpolated extend target as the run of its body being recorded reads it, or the read to make once the walk is done when it does not read yet. */
  targets: Map<SelectorList, SelectorList | (() => SelectorList)>;

  /** The `count` instructions from `at` that hold a target in place of such a read. */
  unread: Array<{ at: number; count: number; read: () => SelectorList }>;

  /** The import placements the walk issued, which the static plan never projected:
   * a rule they place is a dynamic emission even when `staticRules` holds it, since
   * the plan holds it at another copy of its sheet. */
  walkPlacements: Set<object> | null;
  subjects: PlanSubject[];
  instructions: PlanInstruction[];
  slots: DynExtendSlot[];
  order: number;

  /** [extend/dynamic] Side channel: the chunk index (and indent) of the header
   * `flushBlock` most recently PUT, or -1 when it reopened a merged block / wrote no
   * header. The rule-emitting caller reads it to register a target slot. */
  pendingHeaderChunk: number;
  pendingHeaderIndent: string;
}

/**
 * [extend/dynamic] Build a selector-IR level from ALREADY-COMPOSED header text. Each
 * composed branch becomes one opaque descendant compound — its serialized text is
 * exact, and for a simple-class rule (`.col-1`) it is token-identical to the
 * AST-derived IR. A compound or complex header is held as one opaque compound: it
 * serializes and folds correctly, but a compound target cannot match one of its parts.
 * ponytail: used only where the selector IR is not known — a header composed against
 * a placement the recorder never opened, or an interpolated selector the walk could
 * not resolve as structure ({@link resolvedSelectorList}: a lone `@{name}` that may be
 * a captured list, a resolved `&`, an interpolated ruleset-mixin placement).
 */
export function opaqueLevel(header: readonly string[]): Level {
  return header.map(text => descendantBranch([textSimple(text)]));
}

/** How an open rule's extend path starts (see {@link DynamicExtendState.pathKinds}). */
export const PATH_NESTED = 0; // under the enclosing open rule
export const PATH_ROOT = 1; // at a root context: its own selector alone
export const PATH_OPAQUE = 2; // its header text, held as one opaque level
export const PATH_OPAQUE_NESTED = 3; // its own-local header text, opaque, under the enclosing open rule
export const PATH_ROOT_GUARD = 4; // a root `&` guard block: its own selector alone; its children are root rules
/**
 * [extend/dynamic] Open `rule` on the recorder's path, written with `header`: the
 * flat writer's composed header, or the nested writer's own-local one (`local`).
 * `rooted` — written at a root context; `resolved` — the walk's one resolution of an
 * interpolated selector ({@link resolvedSelectorList}), read in place of the rule's own.
 * Returns the open-rule depth to restore.
 */
export function openDynamicPath(
  dyn: DynamicExtendState,
  rule: Ruleset,
  rooted: boolean,
  header: string[],
  local: boolean,
  placement: object | undefined,
  resolved: SelectorList | undefined = undefined
): number {
  const depth = dyn.pathRules.length;

  /*
   * Under a root `&` guard block (`& when (…) { … }`), which the nested writer keeps
   * as a lone `&` wrapper, a rule composes as a root rule, as the flat writer has it.
   */
  const above = dyn.pathKinds[depth - 1];
  if (above === PATH_ROOT_GUARD) {
    rooted = true;
  } else if (rooted && local && depth > 0) {
    /* A raised rule is written with its whole header, at no rule's level, but is in the rules open around it. */
    rooted = local = false;
  }
  let kind = rooted ? PATH_ROOT : PATH_NESTED;
  if (rooted && local && header.length === 1 && header[0] === '&') {
    kind = PATH_ROOT_GUARD;
  } else if (!rooted && depth === 0) {
    kind = PATH_OPAQUE;
  } else if (resolved === undefined && rule.selector.selectors.some(selectorBranchHasInterp)) {
    kind = local && !rooted ? PATH_OPAQUE_NESTED : PATH_OPAQUE;
  }
  dyn.pathRules.push(rule);
  dyn.pathHeaders.push(header);
  dyn.pathKinds.push(kind);
  dyn.pathMemo.push(undefined);
  dyn.pathSelectors.push(resolved);
  dyn.pathSubjects.push(undefined);
  dyn.pathPlacements.push(placement);
  return depth;
}

/** [extend/dynamic] Close the rules open on the recorder's path past `depth`. */
export function closeDynamicPath(dyn: DynamicExtendState, depth: number): void {
  dyn.pathRules.length = depth;
  dyn.pathHeaders.length = depth;
  dyn.pathKinds.length = depth;
  dyn.pathMemo.length = depth;
  dyn.pathSelectors.length = depth;
  dyn.pathSubjects.length = depth;
  dyn.pathPlacements.length = depth;
}

/**
 * [extend/dynamic] The extend path (ancestor levels, then own) of the open rule at
 * `index`, built from the rules' selector IR on first read only — most open rules are
 * never read. The walk already composed these selectors; this rebuilds no selector
 * text and evaluates nothing.
 */
export function dynamicPathAt(dyn: DynamicExtendState, index: number): Level[] {
  let path = dyn.pathMemo[index];
  if (path === undefined) {
    const kind = dyn.pathKinds[index]!;
    const resolved = dyn.pathSelectors[index];
    const own = kind === PATH_OPAQUE || kind === PATH_OPAQUE_NESTED
      ? opaqueLevel(dyn.pathHeaders[index]!)
      : resolved !== undefined ? levelFromSelectorList(resolved) : ownLevelOf(dyn, dyn.pathRules[index]!);
    path = kind === PATH_ROOT || kind === PATH_ROOT_GUARD || kind === PATH_OPAQUE ? [own] : [...dynamicPathAt(dyn, index - 1), own];
    dyn.pathMemo[index] = path;
  }
  return path;
}

/**
 * [extend/dynamic] The subject a rule the nested writer records at open depth `depth`
 * nests under (ledger X22): the enclosing open rule's recorded subject, or a stand-in
 * for its planned one. Null at a root context; false under an opaque level, where the
 * rule is no rewritable target.
 */
export function nestedSubjectParent(dyn: DynamicExtendState, depth: number): PlanSubject | null | false {
  const kind = dyn.pathKinds[depth];
  if (kind === PATH_ROOT || kind === PATH_ROOT_GUARD) {
    return null;
  }
  const above = dyn.pathKinds[depth - 1];
  if (kind !== PATH_NESTED || above === PATH_OPAQUE || above === PATH_OPAQUE_NESTED) {
    return false;
  }
  const parent = dyn.pathRules[depth - 1]!;
  if (dyn.pathSubjects[depth - 1] === undefined && dyn.staticRules.has(parent)) {
    dyn.pathSubjects[depth - 1] = plannedParent(parent, dynamicPathAt(dyn, depth - 1));
  }
  return dyn.pathSubjects[depth - 1] ?? false;
}

/** [extend/dynamic] A rule's own selector level, built once per canonical rule. The
 * solver never mutates a level (composePath clones), so every placement shares it. */
export function ownLevelOf(dyn: DynamicExtendState, rule: Ruleset): Level {
  let own = dyn.ownLevels.get(rule);
  if (own === undefined) {
    own = selectorLevel(dyn.resolvedSelectors.get(rule.selector) ?? rule.selector);
    dyn.ownLevels.set(rule, own);
  }
  return own;
}

/**
 * [extend/dynamic] Set what the target of `inst`, which the recorder records next, reads
 * as, if it is interpolated.
 * A body-form extend is recorded before its body runs, so a target that does not read yet
 * may name what the body goes on to bind (a `$v:`, a variable a called mixin sets): it is
 * read again once the walk is done ({@link resolveDynamicExtends}), and its error then
 * stands.
 */
export function setWalkTarget(dyn: DynamicExtendState, inst: ExtendInstruction, read: () => SelectorList): void {
  if (!hasInterpTarget(inst)) {
    return;
  }
  try {
    dyn.targets.set(inst.target, read());
  } catch {
    dyn.targets.set(inst.target, read);
  }
}

/**
 * [extend/dynamic] Record the extend facts for a rule reached through a dynamic
 * expansion (a placing body or mixin call, or an import inside a ruleset), at the
 * at-rule scope, sheet boundary and placement it lands in. Its extend path is the
 * open rules ({@link dynamicPathAt}). This only registers the fact — it never re-drives
 * evaluation (ledger X12 / EXTEND-SEMANTICS §1a). A rule the static plan already holds at
 * this placement is skipped by the callers.
 */
export function recordDynamicExtendFacts(
  dyn: DynamicExtendState,
  instructions: readonly ExtendInstruction[] | undefined,
  placement: object | undefined,
  hidden: boolean,
  parent: PlanSubject | null | false
): void {
  const open = dyn.pathRules.length - 1;
  const rule = dyn.pathRules[open]!;
  const path = dynamicPathAt(dyn, open);
  const scope = dyn.scope;
  const boundary = dyn.boundary;
  if (parent !== false) {
    const subject: PlanSubject = {
      rule,
      path,
      scope,
      ownLocal: path[path.length - 1]!,
      parent,
      mayMatch: false,
      hidden,
      boundary,
      referenceAtRule: null,
      placement
    };
    dyn.subjects.push(subject);
    dyn.pathSubjects[open] = subject;
  }
  if (instructions) {
    const kind = dyn.pathKinds[open]!;
    const structured = kind === PATH_ROOT || kind === PATH_ROOT_GUARD || kind === PATH_NESTED;
    const resolved = dyn.pathSelectors[open];
    for (const inst of instructions) {
      /*
       * An inline extend binds to its own branch, as `collectPlan` reads it: in the
       * walk's resolution of the rule's selector when there is one.
       */
      const at = inst.subject && resolved !== undefined ? rule.selector.selectors.indexOf(inst.subject.selectors[0]!) : -1;
      const extenderPath = inst.subject && structured
        ? [...path.slice(0, -1), at >= 0 ? [branchFromSelector(resolved!.selectors[at]!)] : selectorLevel(dyn.resolvedSelectors.get(inst.subject) ?? inst.subject)]
        : path;
      recordDynamicInstruction(dyn, inst, extenderPath, hidden);
    }
  }
}

/** [extend/dynamic] Record one `:extend()` the walk reached, extended by `extenderPath`
 * at the walk's current scope and sheet boundary. */
export function recordDynamicInstruction(dyn: DynamicExtendState, inst: ExtendInstruction, extenderPath: Level[], hidden: boolean): void {
  const read = dyn.targets.get(inst.target) ?? inst.target;
  if (typeof read === 'function') {
    dyn.unread.push({ at: dyn.instructions.length, count: inst.target.selectors.length, read });
  }
  for (const target of selectorLevel(typeof read === 'function' ? inst.target : read)) {
    dyn.instructions.push({
      target,
      partial: inst.partial,
      extenderPath,
      scope: dyn.scope,
      order: dyn.order++,
      extenderHidden: hidden,
      boundary: dyn.boundary
    });
  }
}

/**
 * Whether a subject's own selector shares an atom with `atoms`, a name its `&` builds on
 * its parent included ({@link buildsSharedName}).
 */
export function ownSharesAtom(s: PlanSubject, atoms: Set<string>): boolean {
  return s.ownLocal.some(b => branchSharesAtom(b, atoms)) || buildsSharedName(s.path, atoms);
}

/**
 * [extend/dynamic] The extend results once the walk-recorded facts join the static
 * plan, or null when they cannot change any header. A recorded rule that shares no
 * atom with any extend target can neither match nor chain (the planner's `mayMatch`
 * argument), so it is left out; with none left and no recorded extend, the static
 * results already stand and nothing is re-solved.
 */
export function resolveDynamicExtends(dyn: DynamicExtendState, base: ExtendResults | null, mode: CollapseMode | undefined): ExtendResults | null {
  for (const { at, count, read } of dyn.unread.reverse()) {
    const recorded = dyn.instructions[at]!;
    dyn.instructions.splice(at, count, ...selectorLevel(read()).map(target => ({ ...recorded, target })));
  }
  const atoms = new Set<string>(base?.targetAtoms);
  for (const inst of dyn.instructions) {
    collectBranchAtoms(inst.target, atoms);
  }
  const subjects = dyn.subjects.filter(s => s.path.some(level => level.some(b => branchSharesAtom(b, atoms))) || buildsSharedName(s.path, atoms));
  recordAstExtendProfile?.('astExtend.fold.recordedSubjects', dyn.subjects.length);
  recordAstExtendProfile?.('astExtend.fold.keptSubjects', subjects.length);
  if (subjects.length === 0 && dyn.instructions.length === 0) {
    return null;
  }
  const overlay: PlanOverlay = {
    subjects: [...dyn.baseOverlay.subjects, ...subjects],
    instructions: [...dyn.baseOverlay.instructions, ...dyn.instructions],
    bubbles: dyn.baseOverlay.bubbles,
    atRuleScopes: dyn.atRuleScopes
  };
  return computeExtends(dyn.root, overlay, mode, dyn.resolvedSelectors, dyn.resolvedUnits);
}

/** [extend/dynamic] Byte-array header-branch equality (change detection for a slot). */
export function arraysEqualText(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}
