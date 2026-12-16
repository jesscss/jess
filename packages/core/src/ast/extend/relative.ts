/**
 * An extender folded into a NESTED rule is written relative to that rule's parent: the
 * ancestor levels they share are dropped, and one that means nothing without its parent
 * (`> .c`, `&.c`) names it `&`.
 */
import { branchHasAmp, buildsParentName, composePath, impliedParent, needsParent, PARENT_LEVEL, splitExtender } from './compose.js';
import { branchText, cloneBranch, descendantBranch, isSimple, mkBranch } from './ir.js';
import type { Branch, Level } from './ir.js';
import type { PlanInstruction, PlanSubject } from './plan.js';

/** Number of leading ancestor levels two paths share. The plan walk threads the SAME
 * `Level` object into every descendant path, so identity is the cheap answer; a level
 * the render walk recorded (an at-rule block's extend, a placed body) or an inline
 * extender's narrowed level is its own object, so an equal selector list shares too —
 * the composed selector is the same either way. */
function sharedPrefixLen(a: Level[], b: Level[]): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && (a[i] === b[i] || sameLevel(a[i]!, b[i]!))) {
    i++;
  }
  return i;
}

function sameLevel(a: Level, b: Level): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (branchText(a[i]!) !== branchText(b[i]!)) {
      return false;
    }
  }
  return true;
}

/** The extender path that is the parent itself, written `&`. composePath clones it. */
const PARENT_PATH: Level[] = [PARENT_LEVEL];

/**
 * Re-express an instruction's extender path RELATIVE to a nested subject's parent
 * context so a folded-in extender contributes its OWN-LOCAL remainder, not its
 * double-prefixed full composed path. An extender that shares the subject's parent
 * ancestor (`.attributes .attribute-test` folded into `.attributes [data="test"]`)
 * drops the shared levels → the sibling `.attribute-test`. A top-level extender
 * (`.rep_ace`, no shared ancestor) is unchanged. The strip is capped at the parent
 * context depth so a self-extend never slices the path empty. An extender that IS
 * the shared parent (`.y { &:extend(.y .z); .z {…} }`, or the rule an at-rule block
 * inside it lands in) has no remainder: where it replaces the WHOLE selector
 * (`whole`), relative to the parent it is `&`. Where it replaces a part of the
 * own-local selector (a sub-compound `all` match) it keeps its own composed last
 * compound, since the part sits below the parent (`.y { &:extend(.z all); .z.k {…} }`
 * → `:is(.z, .y).k`, i.e. `.y .y.k`; `.p { &.y {…} }` keeps `.p.y`; PINNED-DEFECTS
 * DF8, orchestrator judgment under owner delegation 2026-10-07).
 *
 * A remainder that opens with a combinator or names the parent (`> .c`, `&.c`) means
 * nothing without it, so it keeps the parent as `&` ({@link PARENT_LEVEL}) — and, where
 * `&` is not its parent (the subject nests deeper) or cannot spell it (`&-c`), its full
 * composed path.
 */
export function relativizeExtender(inst: PlanInstruction, subject: PlanSubject, whole: boolean): PlanInstruction {
  const drop = Math.min(sharedPrefixLen(subject.path, inst.extenderPath), subject.path.length - 1);
  if (drop === 0) {
    return inst;
  }
  if (drop < inst.extenderPath.length) {
    const rest = inst.extenderPath.slice(drop);
    if (!needsParent(rest)) {
      return { ...inst, extenderPath: rest };
    }
    return drop < subject.path.length - 1 || buildsParentName(rest[0]!) ? inst : { ...inst, extenderPath: [PARENT_LEVEL, ...rest] };
  }
  return { ...inst, extenderPath: whole ? PARENT_PATH : [composePath(inst.extenderPath).map(lastCompound)] };
}

/**
 * An extender of several compounds appended to a nested header, as one `:is()` unit: the
 * header has an implicit `&` before it, so written as it is it would be placed under the
 * parent (`.a { .b { [d], .a .e {} } }` is `.a .b .a .e`), while the flattened header
 * keeps it one unit (`.a .b :is(.a .e)`, `emit.ts` `spliceMember`). One that opens with a
 * combinator (`> .r`) is relative to the parent already.
 */
export function nestedExtenderUnit(b: Branch): Branch {
  if (b.ext !== true || b.segments.length < 2 || b.segments[0]!.combinator !== ' ') {
    return b;
  }
  const { body, pseudo } = splitExtender(mkBranch(b.segments));
  const unit = descendantBranch([isSimple([body], false), ...pseudo]);
  unit.ext = true;
  if (b.hidden === true) {
    unit.hidden = true;
  }
  return unit;
}

/**
 * The own-local selector list of a nested rule with its implicit `&` written out, so an
 * extender relative to the parent (`& > .c`) is placed against it exactly as flat output
 * places `.p > .c` against `.p` (`emit.ts` `spliceMember`). {@link impliedParents} drops it again.
 */
export function underParent(ownLocal: Level): Branch[] {
  const out: Branch[] = [];
  for (const b of ownLocal) {
    out.push(branchHasAmp(b) ? cloneBranch(b) : composePath([PARENT_LEVEL, [b]])[0]!);
  }
  return out;
}

/** `list` without the `&` nested output implies ({@link impliedParent}); an extend group left alone is the list itself. */
export function impliedParents(list: Branch[]): Branch[] {
  const out: Branch[] = [];
  for (const b of list) {
    const local = impliedParent(b);
    const only = local !== b && local.segments.length === 1 && local.segments[0]!.combinator === ' ' && local.segments[0]!.compound.value.length === 1
      ? local.segments[0]!.compound.value[0]!
      : null;
    if (only !== null && only.t === 'is' && only.fold) {
      out.push(...only.branches);
    } else {
      out.push(local);
    }
  }
  return out;
}

/** `b`'s last compound as a branch of its own. */
function lastCompound(b: Branch): Branch {
  return mkBranch([{ combinator: ' ', compound: b.segments[b.segments.length - 1]!.compound }]);
}
