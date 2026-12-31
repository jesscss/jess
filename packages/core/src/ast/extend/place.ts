/**
 * Where an extender, or the one alternative left of an `:is()`, is written in place of the
 * simple it stands for. Every `:is()` that goes goes here: an extend group's lone member,
 * an arm on its own (`emit.ts` `splitGroup`, `splitArms`), and what is left of a group
 * once its placeholders are out of it ({@link writtenBranches}). A header is grouped first,
 * so a placeholder holds its place there as a class would, and written after.
 */
import { endWithPseudoElement, splitExtender } from './compose.js';
import { mergeCompound, NO_SIMPLES, placeComplex } from './conflict.js';
import { anySimple, branchOut, branchText, descendantBranch, isAnySimple, mkBranch, opaqueCompound, textSimple } from './ir.js';
import type { Branch, SelectorPart, Simple } from './ir.js';
import { narrower, sharedContext, statesContext } from './relative.js';
import { extendBranchSpecificity, irEndsWithPseudoElement } from '../is-grouping.js';
import { ANY_ELEMENT, nameIsPlaceholder, simpleTokenText, writtenItems, writtenToken } from '../nodes.js';

/** A regrouped branch keeps its source's provenance (`hidden`, `ext`, `weight`); `bnd` is not
 * carried, since emission reads only text. */
function withSegments(b: Branch, segments: SelectorPart[]): Branch {
  const out = mkBranch(segments);
  out.hidden = b.hidden;
  out.ext = b.ext;
  out.weight = b.weight;
  return out;
}

export function withSimple(b: Branch, k: number, p: number, simple: Simple): Branch {
  const segments = b.segments.slice();
  const segment = segments[k]!;
  const value = segment.compound.value.slice();
  value[p] = simple;
  segments[k] = { combinator: segment.combinator, compound: { value } };
  return withSegments(b, segments);
}

/**
 * `b` with its simple `p` of `b.segments[k]` replaced by a split member ({@link splitExtender}) as one unit, `:is(member)`:
 * the member's selector, not an arm an extend appended, so it is not split again. A
 * pseudo-element it ends with stays out of the `:is()`, which cannot hold one
 * ({@link endWithPseudoElement}).
 */
function placeUnit(b: Branch, k: number, p: number, { body, pseudo }: ReturnType<typeof splitExtender>): Branch {
  const placed = withSimple(b, k, p, { t: 'is', branches: [mkBranch(body.segments)], fold: false, authored: false });
  endWithPseudoElement(placed.segments[k]!, b.segments[k]!.compound.value, p, pseudo);
  return placed;
}

/**
 * `b` with the group at `b.segments[k]`, simple `p`, replaced by one member, as an `all`
 * extender is written where it cannot sit in a group (ledger X3). The compound's other
 * simples describe the same element as the simple the member stands in for (owner
 * 2026-10-09: same element ⇒ same compound): a one-compound member joins them in place
 * (`.m.c .d` + `.x:extend(.c all)` → `.m.x .d`); a member of several compounds is
 * written in place where the compound opens a top-level header, those simples joining
 * its LAST compound (`.active.btn .icon` + `.toolbar .tool:extend(.btn all)` →
 * `.toolbar .tool.active .icon`; {@link placeComplex}), and anywhere else stays one
 * `:is()` unit where the group was (`.x .m.c .d` + `.p .q:extend(.c all)` →
 * `.x .m:is(.p .q) .d`), since written in place it would put them on another element.
 * So is an extender (`ext`) that is the whole compound it stands in (`.a .b` +
 * `.p .q:extend(.b all)` → `.a :is(.p .q)`): written in place, `.a .p .q` would need
 * `.p` under `.a`, which `.a .b.x` extended as `.a :is(.p .q).x` does not, so nested
 * and flattened output would match different elements. The span a multi-compound
 * target matched is the authored selector and is written back in its place. A nested
 * header has an implicit `&` before it, so it never opens. Each joined compound is made valid by
 * {@link mergeCompound}; null when one would need two element types — no element
 * matches it, so the member contributes no branch. A member that leads with the whole
 * context before the group is written without it twice ({@link sharedContext}), and one that
 * says more about it stands for it ({@link statesContext}). One that
 * ends with a pseudo-element selects the elements it would without it, and contributes no
 * branch where another compound follows: nothing is below or beside a pseudo-element, and a
 * browser drops the whole rule for it. (One the extender's author wrote before a compound of
 * its own, `::v-deep .x`, is theirs to keep.)
 */
export function spliceMember(b: Branch, k: number, p: number, member: Branch, root: boolean): Branch | null {
  /* Not the matched span itself (no `ext`): that is written back as authored. */
  const endsWithPseudo = member.ext === true && irEndsWithPseudoElement(member);
  if (endsWithPseudo && k < b.segments.length - 1) {
    return null;
  }
  const segment = b.segments[k]!;
  const value = segment.compound.value;
  const drop = member.ext === false ? 0 : sharedContext(b, k, member, root);
  const split = endsWithPseudo ? splitExtender(member) : { body: member, pseudo: NO_SIMPLES };
  const { body, pseudo } = split;
  const arm = drop === 0 ? body.segments : body.segments.slice(drop);
  const n = arm.length;
  const context = drop === 0 && member.ext === true && statesContext(b, k, body, root)
    ? 0
    : k;
  const combinator = context < k || (k === 0 && segment.combinator === ' ')
    ? arm[0]!.combinator
    : drop > 0 && member.segments.length > k ? narrower(segment.combinator, arm[0]!.combinator)! : segment.combinator;
  let placed: SelectorPart[] | null;
  if (n === 1 || (value.length === 1 && member.ext !== true)) {
    /* A one-compound member joins the compound; the matched span itself (no `ext`) is written back as authored. */
    const head = mergeCompound(value.slice(0, p), arm[0]!.compound.value, n === 1 ? value.slice(p + 1) : NO_SIMPLES);
    placed = head === null ? null : [{ combinator, compound: { value: head } }];
    for (let j = 1; j < n && placed !== null; j++) {
      placed.push(arm[j]!);
    }
  } else if (drop > 0 || context < k || (root && k === 0 && segment.combinator === ' ')) {
    placed = placeComplex(arm, [...value.slice(0, p), ...value.slice(p + 1)], combinator);
  } else {
    return placeUnit(b, k, p, member.ext === true ? split : splitExtender(member));
  }
  if (placed === null) {
    return null;
  }
  endWithPseudoElement(placed[placed.length - 1]!, value, p, pseudo);
  const segments = b.segments.slice(0, context);
  for (const part of placed) {
    segments.push(part);
  }
  for (let j = k + 1; j < b.segments.length; j++) {
    segments.push(b.segments[j]!);
  }
  return withSegments(b, segments);
}

/** The place of simple `p` of `b.segments[k]`. */
export interface PlacedAt { b: Branch; k: number; p: number }

/**
 * `b` with the `:is()` at `at` replaced by its alternative `arm`: by X3's placement
 * ({@link spliceMember}), except a complex alternative of a one-arm `:is()` that does not
 * lead the selector: that `:is()` is one unit — a `&` referencing a parent of several
 * compounds, or the author's — and written in place it would change what the selector
 * matches (`.c :is(#z .b)` is not `.c #z .b`; owner 2026-10-09, ledger J13). Null when its
 * pseudo-element another compound would follow matches nothing ({@link spliceMember}).
 */
export function placeArm({ b, k, p }: PlacedAt, arm: Branch, oneArm: boolean, root: boolean): Branch | null {
  if (k < b.segments.length - 1 && irEndsWithPseudoElement(arm)) {
    return null;
  }
  const leads = root && k === 0 && p === 0 && b.segments[0]!.combinator === ' ';
  return oneArm && !leads && arm.segments.length > 1 ? placeUnit(b, k, p, splitExtender(arm)) : spliceMember(b, k, p, arm, root);
}

/* ------------------------------------------------------------ placeholders */

/** The specificity of `b` where it needs a placeholder, so is not written. */
export function placeholderSpecificity(b: Branch): number | undefined {
  return writtenMember(b) === null ? extendBranchSpecificity(b, false) : undefined;
}

/** An arm's `alternatives` but the first, which stays in the list: extenders of it, or of what it holds. */
export function otherAlternatives(alternatives: Branch[]): Branch[] {
  const others = alternatives.slice(1);
  const weight = others.length === 0 ? undefined : placeholderSpecificity(alternatives[0]!);
  if (weight !== undefined) {
    for (const other of others) {
      other.weight = weight;
    }
  }
  return others;
}

/**
 * Keep the specificity an `:is()` gives its arms when a placeholder that will not be written
 * is what gives it: one of the extenders that stand `alone` takes the placeholder's place in
 * the `list`. It is the first at that specificity (`:is(a%l, .b)` by `.x .y`, `a.x` →
 * `:is(a.x, .b), .x a.y`), or else the placeholder's first extender, as in nested output,
 * where they are one list. Another arm's extender would raise the list for nothing.
 * `compoundOnly`: the list does not lead its selector, where a complex one in it would
 * select what it does not alone.
 */
export function holdSpecificity(list: Branch[], alone: Branch[], compoundOnly: boolean): void {
  const place = alone.length === 0 ? -1 : list.findIndex(arm => writtenMember(arm) === null);
  if (place < 0) {
    return;
  }
  const specificity = heaviest(list);
  const written = writtenItems(list, writtenMember);
  if (written.length === 0 || heaviest(written) >= specificity) {
    return;
  }
  const same = alone.findIndex(arm => extendBranchSpecificity(arm, compoundOnly) === specificity && writtenMember(arm) !== null);
  const at = same >= 0 ? same : alone.findIndex(arm => arm.weight === specificity && writtenMember(arm) !== null);
  if (at >= 0 && !irEndsWithPseudoElement(alone[at]!)) {
    list.splice(place, 0, ...alone.splice(at, 1));
  }
}

const heaviest = (arms: readonly Branch[]): number => arms.reduce((most, arm) => Math.max(most, extendBranchSpecificity(arm, false)), 0);

/**
 * `branches` as they are written, without what a placeholder keeps from matching
 * (`../nodes.ts` `writtenSelectorList`); `branches` itself when that is all of them. The
 * one alternative a placeholder leaves in an `:is()` is written where that stood.
 * `relative`: they are written under their parent, so none opens its selector.
 */
export function writtenBranches(branches: Branch[], relative = false): Branch[] {
  return writtenItems(branches, b => writtenBranch(b, !relative));
}

function writtenBranch(b: Branch, root: boolean): Branch | null {
  for (let k = 0; k < b.segments.length; k++) {
    const { value } = b.segments[k]!.compound;
    for (let p = 0; p < value.length; p++) {
      const s = value[p]!;
      const written = writtenSimple(s);
      if (written === s) {
        continue;
      }
      const next = written === null ? null : placeWritten({ b, k, p }, written, root);
      return next === null ? null : writtenBranch(next, root);
    }
  }
  return b;
}

function placeWritten(at: PlacedAt, s: Simple, root: boolean): Branch | null {
  const { b, k, p } = at;
  if (s.t === 'is' && s.branches.length === 1) {
    return s.fold ? spliceMember(b, k, p, s.branches[0]!, root) : placeArm(at, s.branches[0]!, true, root);
  }
  const { value } = b.segments[k]!.compound;
  return withSimple(b, k, p, isAnySimple(s) && value.every((other, i) => i === p || isAnySimple(other)) ? textSimple('*', undefined, ANY_ELEMENT) : s);
}

const writtenMember = (b: Branch): Branch | null => writtenBranch(b, true);

function writtenSimple(s: Simple): Simple | null {
  if (s.t === 'is') {
    const arms = writtenItems(s.branches, writtenMember);
    return arms === s.branches ? s : arms.length === 0 ? null : { t: 'is', branches: arms, fold: s.fold, authored: s.authored };
  }
  if (nameIsPlaceholder(s.text)) {
    return null;
  }
  const { src } = s;
  if (src === undefined) {
    return s;
  }
  if ('value' in src) {
    const whole = descendantBranch(src.value);
    const written = writtenBranch(whole, false);
    return written === whole ? s : written === null ? null : opaqueCompound(written.segments[0]!.compound);
  }
  if (src.type !== 'PseudoSelector') {
    return s;
  }
  const token = writtenToken(src);
  return token === src ? s : token === null ? null : token === ANY_ELEMENT ? anySimple() : textSimple(simpleTokenText(token), undefined, token);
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
