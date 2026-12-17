/**
 * An extender folded into a NESTED rule is written relative to that rule's parent: the
 * ancestor levels they share are dropped, and one that means nothing without its parent
 * (`> .c`, `&.c`) names it `&`. In both output modes, the context an extender shares with
 * the place it is written into is written once ({@link sharedContext}, {@link statesContext}).
 */
import { branchHasAmp, buildsParentName, composePath, compoundHasAmp, impliedParent, needsParent, PARENT_LEVEL, splitExtender } from './compose.js';
import { branchOut, branchText, cloneBranch, descendantBranch, isSimple, mkBranch, simpleText, writtenBranches } from './ir.js';
import type { Branch, Level, SelectorPart, Simple } from './ir.js';
import type { Combinator } from '../node.js';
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

/**
 * The extenders of `list` that are not one of the rule's `own` branches. A rule an extend
 * adds its own selector to (`.t:extend(.t)`) already has it, children and all: it keeps it.
 */
export function foreignBranches(list: Branch[], own: readonly Branch[]): Branch[] {
  if (list.length === 0) {
    return list;
  }
  const known = new Set(own.map(branchText));
  return list.filter(b => !known.has(branchText(b)));
}

/** The text of each branch of `list` as it is written, once. `relative`: {@link writtenBranches}. */
export function dedupBranchTexts(list: Branch[], relative: boolean): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const b of writtenBranches(list, relative)) {
    const k = branchText(b);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(branchOut(b));
    }
  }
  return out;
}

/** `b`'s last compound as a branch of its own. */
function lastCompound(b: Branch): Branch {
  return mkBranch([{ combinator: ' ', compound: b.segments[b.segments.length - 1]!.compound }]);
}

/** True when `a` and `b` agree on their first `cut` segments (the parent they nest in;
 * `a` is at least that long). */
export function samePrefix(a: Branch, b: Branch, cut: number): boolean {
  if (a.segments.length < cut) {
    return false;
  }
  for (let k = 0; k < cut; k++) {
    const as = a.segments[k]!;
    const bs = b.segments[k]!;
    if (as.combinator !== bs.combinator || !sameCompound(as.compound.value, bs.compound.value)) {
      return false;
    }
  }
  return true;
}

/** Simple-by-simple compound equality; builds no text for plain tokens. */
function sameCompound(a: readonly Simple[], b: readonly Simple[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x.t === 'text' ? y.t !== 'text' || x.text !== y.text : y.t !== 'is' || simpleText(x) !== simpleText(y)) {
      return false;
    }
  }
  return true;
}

/**
 * How many leading compounds of `member` to leave out where it replaces the group in
 * `b.segments[k]`: an extender standing for its target where the target appears
 * writes the context it shares with that position once, so nested and flat output
 * agree (PINNED-DEFECTS DF8; orchestrator judgment under owner delegation 2026-10-07).
 * A member that leads with the whole context before the group, `A d R`, matches there
 * what `A c :is(A d R)` does. When `c` and `d` are both ancestor combinators (` `, `>`)
 * or both sibling ones (`+`, `~`) that is `A R` joined by the narrower of the two
 * ({@link narrower}) where `c` still holds for the element `R` ends on
 * ({@link remainderJoins}; `.p > .t` by `.p > .d > .c` is `.p > :is(.p > .d > .c)`: a `.c`
 * two levels down is no child of `.p`). So it drops `A` (`.attributes { [data="test"] {…}
 * .attribute-test { &:extend([data="test"] all); } }` → `.attributes .attribute-test`,
 * never `.attributes .attributes .attribute-test`; `.a { .t {…} > .r {
 * &:extend(.t all); } }` → `.a > .r`). A member that IS that context keeps its last
 * compound (`.p .y` in `.p .y .z.k` → `.p .y .y.k`), which only a descendant join
 * allows. 0 otherwise.
 */
export function sharedContext(b: Branch, k: number, member: Branch, root: boolean): number {
  const n = member.segments.length;
  if (k === 0 || n < 2 || n < k) {
    return 0;
  }
  const drop = n > k ? k : k - 1;
  const joined = member.segments[drop]!.combinator;
  if (n > k ? narrower(b.segments[k]!.combinator, joined) === undefined : joined !== ' ') {
    return 0;
  }
  return samePrefix(member, b, k) && remainderJoins(member, drop, b.segments[k]!.combinator, root || compoundHasAmp(b.segments[0]!.compound.value))
    ? drop
    : 0;
}

/**
 * Whether `member` itself says it is where `b.segments[k]` is, so that it is written in
 * place of the context before the group too. `A c :is(A' d R)` selects what `A' d R` does
 * when each compound of `A'` has every simple of `A`'s (`.card .title` by
 * `.card.open .head` → `.card.open .head`), `d` says at least what `c` does, and `c` holds
 * for the element `R` ends on ({@link remainderJoins}). Where `c` is a descendant join `A'`
 * may come later in the member, as long as an ancestor join follows it (`.nav .lnk` by
 * `.dark .nav .alt`), and be one unit (`.o .nav .lnk` by `.dark :is(.o .nav) .alt`).
 */
export function statesContext(b: Branch, k: number, member: Branch, root: boolean): boolean {
  const { segments } = member;
  const c = b.segments[k]!.combinator;
  if (k === 0 || segments.length < 2 || !(root || compoundHasAmp(b.segments[0]!.compound.value)) || !remainderJoins(member, k, c, true)) {
    return false;
  }
  const last = c === ' ' ? segments.length - 2 : 0;
  for (let at = 0; at <= last; at++) {
    if (joinsAsNarrowly(c, segments[at + k]) && holdsContext(segments, at, b.segments, k)) {
      return true;
    }
    if (k > 1 && c === ' ' && (at > 0 || segments[0]!.combinator === ' ') && joinsAsNarrowly(c, segments[at + 1]) && holdsUnit(segments[at]!, b, k)) {
      return true;
    }
  }
  return false;
}

const joinsAsNarrowly = (c: Combinator, next: SelectorPart | undefined): boolean =>
  next !== undefined && narrower(c, next.combinator) === next.combinator;

/**
 * Whether `segments` from `at` on say all the first `k` of `context` do. This runs for
 * every place an extender takes, nearly all of which fail on the first simple, so it
 * builds nothing.
 */
function holdsContext(segments: readonly SelectorPart[], at: number, context: readonly SelectorPart[], k: number): boolean {
  for (let i = 0; i < k; i++) {
    const { combinator, compound } = context[i]!;
    const own = segments[at + i]!;
    if (own.combinator !== combinator && (at === 0 || i > 0 || combinator !== ' ')) {
      return false;
    }
    for (const simple of compound.value) {
      if (!saysSimple(own.compound.value, simple)) {
        return false;
      }
    }
  }
  return true;
}

function saysSimple(compound: readonly Simple[], simple: Simple): boolean {
  for (const own of compound) {
    if (own.t === 'text' && simple.t === 'text' ? own.text === simple.text : simpleText(own) === simpleText(simple)) {
      return true;
    }
  }
  return false;
}

/** Whether `segment` has the first `k` segments of `b` as one unit, `:is(A)`. */
function holdsUnit(segment: SelectorPart, b: Branch, k: number): boolean {
  for (const own of segment.compound.value) {
    if (own.t === 'is' && own.branches.length === 1 && own.branches[0]!.segments.length === k && samePrefix(own.branches[0]!, b, k)) {
      return true;
    }
  }
  return false;
}

/**
 * Whether `member.segments` from `from` on, `R`, may stand behind the join `c` without the
 * context they share ({@link sharedContext}): `R` is one compound, `c` is a descendant
 * join, or `c` is `>` or `~` and `R` holds only siblings, which have one parent and
 * follow what its first compound follows. A nested header and an extender from outside its
 * parent can name the same `A` at two levels (`oneContext` is false: `.p { .a .t {} }` by
 * `.a .q .c` is `.p .a :is(.a .q .c)`), so there a descendant join needs the siblings too.
 */
function remainderJoins(member: Branch, from: number, c: Combinator, oneContext: boolean): boolean {
  if (c === ' ' && oneContext) {
    return true;
  }
  for (let i = from + 1; i < member.segments.length; i++) {
    const { combinator } = member.segments[i]!;
    if (c === '+' || (combinator !== '+' && combinator !== '~')) {
      return false;
    }
  }
  return true;
}

/**
 * The combinator `A c :is(A d R)` reduces to, `A ? R`, or `undefined` when it does not
 * reduce: the narrower of two ancestor combinators (`>` over ` `) or of two sibling ones
 * (`+` over `~`), since the element the narrower one names satisfies the wider one too.
 */
export function narrower(c: Combinator, d: Combinator): Combinator | undefined {
  if ((c === ' ' || c === '>') && (d === ' ' || d === '>')) {
    return c === '>' ? c : d;
  }
  if ((c === '+' || c === '~') && (d === '+' || d === '~')) {
    return c === '+' ? c : d;
  }
  return undefined;
}
