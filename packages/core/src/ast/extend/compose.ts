/**
 * Composition (nesting) — folds an ancestor path of selector levels into flat
 * branches exactly as the serializer composes authored nesting, including `&`
 * substitution against the parent context.
 *
 * [&-boundary] A `&`-compose now SPLICES the parent's segments in as SEPARATE
 * `SelectorPart`s (`.f {…}` under `.outer .mid` yields the three segments `.outer .mid .leaf`,
 * never one embedded-space text simple), and every composed branch carries a
 * per-segment `bnd` origin (`0` = own-local, `k>0` = the k-th enclosing `&`-hop).
 * The `bnd` marker is what lets the matcher tell a match that stays inside the
 * ruleset's own selector from one that crosses (or lives entirely inside) the
 * ampersand — the structural replacement for the old text-prefix hoist heuristics.
 * Serialization is unchanged: a spliced multi-segment parent renders byte-identically
 * to the old collapsed text (`.outer .mid` either way).
 */

import {
  anySimple,
  branchText,
  cloneBranch,
  cloneSeg,
  cloneSimple,
  branchSharesAtom,
  descendantBranch,
  isSimple,
  joinedBnd,
  levelFromSelectorList,
  mkBranch,
  simpleText,
  textSimple
} from './ir.js';
import type { Branch, Compound, Level, SelectorPart, Simple } from './ir.js';
import { emptiedPseudo, PLACEHOLDER_SIGIL, pseudoHasAmpersand, pseudoJoin, textHoldsParentRef } from '../nodes.js';
import type { PseudoSelector, SimpleToken } from '../nodes.js';
import { irEndsWithPseudoElement, isUserActionPseudoClass, tokenPseudoElement } from '../is-grouping.js';
import { leadsWithElement, placeComplex } from './conflict.js';
import { writtenBranches } from './place.js';

/**
 * The parser token a name continuation of `s` stands for: `s` is a text token the
 * parser built as a class, id or type name, so `&-x` glued onto it (`.btn` → `.btn-x`)
 * is still one simple of that kind. Undefined for any other token.
 */
function continuedName(s: Simple): SimpleToken | undefined {
  if (s.t !== 'text' || s.src === undefined || 'value' in s.src || s.src.type !== 'SimpleSelector') {
    return undefined;
  }
  const first = s.text.charCodeAt(0);
  return first === 0x2E /* . */ || first === 0x23 /* # */ || first === 0x2D /* - */ || first === 0x5F /* _ */
    || first >= 0x80 || ((first | 32) >= 0x61 && (first | 32) <= 0x7A)
    ? s.src
    : undefined;
}

/**
 * The token an `&` concatenation composes. A parser token that opens with its one `&`
 * (`&-x`) continues the name before it, so under a one-simple class, id or type parent
 * (`.btn`) the join (`.btn-x`) is one simple of that kind and stands for the parent's
 * token, which the `:is()` grouping scores (`../is-grouping.ts`). Any other join
 * (`.x&`, `&-x` under `.a.b`) has no parser token for its kind and stays out of every
 * group.
 */
function joinedSimple(text: string, ampToken: string, tail: Simple | undefined): Simple {
  const src = tail !== undefined && ampToken.charCodeAt(0) === 0x26 /* & */ && ampToken.indexOf('&', 1) === -1
    ? continuedName(tail)
    : undefined;
  return textSimple(text, undefined, src);
}

/**
 * A text token holding a parent reference: the parser's `&` token (`../nodes.ts`
 * `textHoldsParentRef`), or a pseudo whose selector argument holds one, read from its
 * structure (`:not(.c &)`).
 */
function holdsAmp(s: Simple): boolean {
  if (s.t !== 'text') {
    return false;
  }
  const pseudo = pseudoWithArgs(s);
  return pseudo === null ? textHoldsParentRef(s.text) : pseudoHasAmpersand(pseudo);
}

export function branchHasAmp(b: Branch): boolean {
  for (const seg of b.segments) {
    for (const s of seg.compound.value) {
      if (s.t === 'text') {
        if (holdsAmp(s)) {
          return true;
        }
      } else if (s.branches.some(branchHasAmp)) {
        return true;
      }
    }
  }
  return false;
}

/** The `bnd` origin of a branch's segment `k`, defaulting to own-local (`0`) when
 * the branch carries no origin array (a raw own-local level before any compose). No
 * allocation — the common no-nested-`&` branch reads its implicit `0` directly. */
function bndAt(b: Branch, k: number): number {
  return b.bnd ? b.bnd[k]! : 0;
}

/** Stamp `arr` as the branch's per-segment origin. `undefined` is left as-is (the
 * "all own-local" default); an all-zero array is elided so a document with no nested
 * `&`-compose carries no `bnd` allocation and every reader's `?? 0` default holds. */
function withBnd(b: Branch, arr: number[]): Branch {
  for (const v of arr) {
    if (v !== 0) {
      b.bnd = Int32Array.from(arr);
      return b;
    }
  }
  return b;
}

/** True when a compound is exactly one bare `&` simple (`&`, as its own segment) —
 * the standalone ampersand that SPLICES the parent's segments in. A fused `.f&` or a
 * pure-`&` self-compound (`&&`) is NOT this case (handled by text substitution). */
function isBareAmp(seg: SelectorPart): boolean {
  const s = seg.compound.value;
  return s.length === 1 && s[0]!.t === 'text' && s[0]!.text === '&';
}

/** The single-compound parent's simples, for a `&` fused into a compound of the simples
 * `own`, or null when its text is the same one simple: an `all` extend of one simple of
 * the parent reaches it in the child too (`button.btn { &:hover {} }` and
 * `button.primary:extend(.btn all)` give `button.primary:hover`). Called only after a
 * fused ampersand is found.
 * ponytail: null as well where a pseudo's argument in `own` holds a `&` (`&:not(&.off)`),
 * so an extend misses that child: no extend reaches the argument ({@link withParent}), and
 * the extender's copy would exclude the parent's `.off` but not its own. */
function structuredParentValue(parent: Branch, own: readonly Simple[]): Simple[] | null {
  const value = parent.segments[0]!.compound.value;
  return value.some(s => s.t === 'is')
    || (value.length > 1 && !own.some(s => pseudoWithArgs(s) !== null && holdsAmp(s)))
    ? value
    : null;
}

/**
 * Substitute every `&` in `child` against the parent selector, producing a branch
 * whose `bnd` records each output segment's origin. A STANDALONE `&` (its own
 * segment) splices the parent's SEGMENTS in place — separate `SelectorPart`s carrying
 * `bnd = parentBnd + 1` — so a multi-segment parent (`.outer .mid`) stays matchable
 * per segment — where it opens the selector. Anywhere else a MULTI-segment parent is
 * one `:is(parent)` unit, and a `&` FUSED into a compound under one is placed as the
 * serializer composes it ({@link placeFusedAmp}); a parent ending with a pseudo-element
 * keeps the old splice ({@link spliceFusedAmp}), since `:is()` cannot hold it. A
 * single-compound parent keeps its simples apart, its `:is()` graft typed, so the extend
 * matcher can still reach them ({@link structuredParentValue}). Own segments are `bnd = 0`.
 */
function substituteAmp(child: Branch, parent: Branch): Branch {
  const parentMultiSeg = parent.segments.length > 1;
  let structuredParent: Simple[] | null | undefined;
  const outSegs: SelectorPart[] = [];
  const outBnd: number[] = [];
  const place = parentMultiSeg && pseudoElementSplits(parent);
  for (let i = 0; i < child.segments.length; i++) {
    const seg = child.segments[i]!;

    /* The compound that opens the selector: nothing, not even a combinator, before it. */
    const head = i === 0 && seg.combinator === ' ';
    if (place && !head && isBareAmp(seg)) {
      outSegs.push({ combinator: seg.combinator, compound: { value: parentUnit(parent, NO_END) } });
      outBnd.push(bndAt(parent, parent.segments.length - 1) + 1);
      continue;
    }
    if (isBareAmp(seg)) {
      /*
       * Splice the parent's segments in. The first spliced segment takes THIS `&`
       * segment's combinator (its position in the child complex); the rest keep the
       * parent's own internal combinators. Each carries the parent's origin + 1.
       */
      for (let k = 0; k < parent.segments.length; k++) {
        const ps = parent.segments[k]!;
        outSegs.push({ combinator: k === 0 ? seg.combinator : ps.combinator, compound: { value: ps.compound.value.map(cloneSimple) } });
        outBnd.push(bndAt(parent, k) + 1);
      }
      continue;
    }
    if (parentMultiSeg && compoundHasAmp(seg.compound.value)) {
      if (place) {
        placeFusedAmp(seg, head, parent, outSegs, outBnd);
      } else {
        spliceFusedAmp(seg, parent, outSegs, outBnd);
      }
      continue;
    }
    const value: Simple[] = [];
    let ref = -1;
    let refEnd = -1;
    let refToken: Simple | undefined;
    for (const s of seg.compound.value) {
      if (s.t !== 'text' || !textHoldsParentRef(s.text)) {
        value.push(withParent(s, parent));
        continue;
      }
      const at = value.length;
      if (ref !== -1 && at > 0 && leadsWithElement(branchText(parent), 0)) {
        /* A later `&` glued after another simple is one unit (`&&` under `li` → `li:is(li)`), as the serializer writes it. */
        value.push(isSimple([namedParent(parent, s)], false));
        continue;
      }
      if (s.text === '&') {
        if (structuredParent === undefined) {
          structuredParent = structuredParentValue(parent, seg.compound.value);
        }
        if (structuredParent !== null) {
          for (let index = 0; index < structuredParent.length; index++) {
            value.push(structuredParent[index]!);
          }
          if (ref === -1) {
            ref = at;
            refEnd = value.length;
            refToken = s;
          }
          continue;
        }
      }

      /* A lone `&` under a one-compound parent stands for that compound; a suffix continues its last simple (`&-k` under `.a.x` is `.a` and `.x-k`). */
      value.push(...s.text === '&'
        ? [textSimple(branchText(parent), undefined, parent.segments[0]!.compound)]
        : namedParent(parent, s).segments[0]!.compound.value.map(cloneSimple));
      if (ref === -1) {
        ref = at;
        refEnd = value.length;
        refToken = s;
      }
    }
    if (ref > 0) {
      refEnd = wrapParentElement(value, ref, refEnd, parent, refToken!);
    }
    if (ref !== -1) {
      keepPseudoElementLast(value, ref, refEnd);
    }

    /* A fused/own segment is the ruleset's own element target, own-local; one that joins the parent's compound is of both. */
    outSegs.push({ combinator: seg.combinator, compound: { value } });
    outBnd.push(refToken !== undefined && simpleText(refToken) === '&' ? joinedBnd(bndAt(parent, 0)) : 0);
  }
  return withBnd(mkBranch(outSegs), outBnd);
}

/**
 * A pseudo-element a one-compound parent ends with (in `value[ref..refEnd)`) stays last
 * in the compound: the simples after the `&` join it before the pseudo-element, but for
 * the user-action pseudo-classes that end it, which may follow one (Selectors 4 §3.6.3):
 * `&.k` under `.s::before` is `.s.k::before`, as the serializer writes it.
 */
function keepPseudoElementLast(value: Simple[], ref: number, refEnd: number): void {
  const pe = ref + pseudoElementAt(value.slice(ref, refEnd));
  const end = trailingUserAction(value, refEnd - 1);
  if (pe < refEnd && end > refEnd) {
    value.splice(pe, 0, ...value.splice(refEnd, end - refEnd));
  }
}

/**
 * A one-compound parent a `&` glued after other simples stands for (`value[ref..refEnd)`),
 * placed as the serializer places it (`serialize.ts` `placeParent`): where it opens with a
 * type or universal selector it is one unit (`.active&` under `li` → `.active:is(li)`),
 * never the class `.activeli`, its pseudo-element after it ({@link parentUnit}). Returns
 * where the placed parent ends.
 */
function wrapParentElement(value: Simple[], ref: number, refEnd: number, parent: Branch, token: Simple): number {
  const element = value[ref]!;
  if (element.t !== 'text' || !leadsWithElement(element.text, 0)) {
    return refEnd;
  }
  const unit = parentUnit(namedParent(parent, token), NO_END);
  value.splice(ref, refEnd - ref, ...unit);
  return ref + unit.length;
}

export function compoundHasAmp(value: readonly Simple[]): boolean {
  for (const s of value) {
    if (holdsAmp(s)) {
      return true;
    }
  }
  return false;
}

const NO_END: readonly Simple[] = [];

/** Where the pseudo-element of a compound begins: its first simple built from a pseudo-element token, else `value.length`. */
function pseudoElementAt(value: readonly Simple[]): number {
  for (let i = 0; i < value.length; i++) {
    const s = value[i]!;
    if (s.t === 'text' && s.src !== undefined && !('value' in s.src) && tokenPseudoElement(s.src) === true) {
      return i;
    }
  }
  return value.length;
}

/**
 * Whether a parent that ends with a pseudo-element holds it as a simple of its own, so it
 * can be kept last where the parent is placed ({@link placeFusedAmp}). A pseudo-element
 * inside a substituted compound's text is not read back (ponytail: such a parent keeps
 * {@link spliceFusedAmp}).
 */
function pseudoElementSplits(parent: Branch): boolean {
  const last = parent.segments[parent.segments.length - 1]!.compound.value;
  return !irEndsWithPseudoElement(parent) || pseudoElementAt(last) < last.length;
}

/** `parent` without the pseudo-element its last compound ends with, and that pseudo-element's simples. */
function splitPseudoElement(parent: Branch): { body: Branch; pseudo: readonly Simple[] } {
  const segments = parent.segments;
  const last = segments.length - 1;
  const value = segments[last]!.compound.value;
  const at = pseudoElementAt(value);
  if (at === value.length) {
    return { body: parent, pseudo: NO_END };
  }
  const body = mkBranch([...segments.slice(0, last), { combinator: segments[last]!.combinator, compound: { value: value.slice(0, at) } }]);
  body.bnd = parent.bnd;
  return { body, pseudo: value.slice(at) };
}

/**
 * `parent` as one unit where it stands, `:is(parent)`, then `end`; a pseudo-element it ends
 * with stays outside the `:is()`, which cannot hold one (`.c &` under `.a .b::before` →
 * `.c :is(.a .b)::before`), as the serializer writes it (`serialize.ts` `parentUnit`).
 */
function parentUnit(parent: Branch, end: readonly Simple[]): Simple[] {
  const { body, pseudo } = splitExtender(parent);
  return [isSimple([body], false), ...pseudo.map(cloneSimple), ...end];
}

/* The element of a pseudo-element that is a whole compound (`.a ::before`), once that is split off. */
const ANY_ELEMENT = textSimple('*');

/** {@link splitPseudoElement} for a selector that becomes an `:is()` unit, where an empty last compound is `*`. */
export function splitExtender(member: Branch): { body: Branch; pseudo: readonly Simple[] } {
  const split = splitPseudoElement(member);
  const { value } = split.body.segments[split.body.segments.length - 1]!.compound;
  if (value.length === 0) {
    value.push(ANY_ELEMENT);
  }
  split.body.ext = member.ext;
  return split;
}

/**
 * Put `pseudo`, the pseudo-element split off an extender, back into `placed`, the compound
 * written for the rest of it where it replaced simple `p` of `value`: after the other
 * simples that describe the element (`.a.t` by `+ .c::after` → `.a:is(& + .c)::after`),
 * before a pseudo-element `value` has (`.c::part(x)::before`) and the user-action
 * pseudo-classes that end it.
 */
export function endWithPseudoElement(placed: SelectorPart, value: readonly Simple[], p: number, pseudo: readonly Simple[]): void {
  if (pseudo.length === 0) {
    return;
  }
  const last = placed.compound.value;
  last.splice(last.length - (value.length - Math.min(pseudoElementAt(value), trailingUserAction(value, p))), 0, ...pseudo);
  last.splice(0, last[0] === ANY_ELEMENT ? 1 : 0);
}

/** Where the user-action pseudo-classes that end `value` after its simple `at` begin (they may follow a pseudo-element, Selectors 4 §3.6.3). */
function trailingUserAction(value: readonly Simple[], at: number): number {
  let end = value.length;
  while (end - 1 > at && value[end - 1]!.t === 'text' && isUserActionPseudoClass(simpleText(value[end - 1]!))) {
    end--;
  }
  return end;
}

/**
 * A `&` fused into `seg`'s compound under a parent of several compounds, as the serializer
 * composes it (`serialize.ts` `placeParent`): the `&` is a plain reference to the parent,
 * `:is(parent)`. One that opens the selector (`head`) writes the parent in place, the
 * compound's other simples joined to its LAST compound: `&.q` under `.b .p` is `.b .p.q`.
 * Every other `&` is one `:is(parent)` simple where it stands (`.q&` → `.q:is(.b .p)`,
 * `.c &.q` → `.c :is(.b .p).q`). A `&-x`
 * stands for the parent with `-x` continuing its last simple ({@link namedParent}). A pseudo
 * whose argument holds a `&` composes that argument ({@link withParent}). A segment holding
 * the child's own simples is own-local (`bnd = 0`); a parent compound written alone keeps
 * the parent's origin + 1.
 */
function placeFusedAmp(seg: SelectorPart, head: boolean, parent: Branch, outSegs: SelectorPart[], outBnd: number[]): void {
  const value = seg.compound.value;
  const first = value[0]!;
  const named = head && first.t === 'text' && textHoldsParentRef(first.text) && pseudoWithArgs(first) === null ? namedParent(parent, first) : null;
  if (named === null) {
    outSegs.push({ combinator: seg.combinator, compound: { value: withParentUnits(value, parent) } });
    outBnd.push(0);
    return;
  }
  const { body: { segments: ps }, pseudo } = splitPseudoElement(named);
  const last = ps.length - 1;
  const trailing = pseudo.length === 0 ? value.length : trailingUserAction(value, 0);
  const others: Simple[] = [];
  for (let p = 1; p < trailing; p++) {
    others.push(withParent(value[p]!, parent));
  }

  /* Only the parent can name an element here, so it is placed. */
  const placed = placeComplex(ps, others, seg.combinator)!;
  for (let k = 0; k < last; k++) {
    outSegs.push(placed[k]!);
    outBnd.push(bndAt(parent, k) + 1);
  }
  if (pseudo.length > 0) {
    /* A pseudo-element the parent ends with stays last, but for the user-action pseudo-classes that may follow it. */
    const tail = placed[last]!;
    const end = value.slice(trailing).map(s => withParent(s, parent));
    placed[last] = { combinator: tail.combinator, compound: { value: [...tail.compound.value, ...pseudo.map(cloneSimple), ...end] } };
  }
  outSegs.push(placed[last]!);
  outBnd.push(named !== parent ? 0 : others.length > 0 ? joinedBnd(bndAt(parent, last)) : bndAt(parent, last) + 1);
}

/**
 * The simples of a compound composed where it stands ({@link withParent}), a `&` among them
 * one unit; a pseudo-element the parent ends with goes after the compound's own simples,
 * before the user-action pseudo-classes that end it (`.c .x&` under `.a .b::before` →
 * `.c .x:is(.a .b)::before`).
 */
function withParentUnits(value: readonly Simple[], parent: Branch): Simple[] {
  const out: Simple[] = [];
  let pseudo: readonly Simple[] = NO_END;
  for (const s of value) {
    if (holdsAmp(s) && pseudoWithArgs(s) === null && pseudo.length === 0) {
      const split = splitExtender(namedParent(parent, s));
      if (split.pseudo.length > 0) {
        out.push(isSimple([split.body], false));
        pseudo = split.pseudo;
        continue;
      }
    }
    out.push(withParent(s, parent));
  }
  if (pseudo.length > 0) {
    const end = trailingUserAction(out, -1);
    out.splice(end, 0, ...pseudo.map(cloneSimple));
  }
  return out;
}

/** The structured pseudo a text token was built from, when its argument is a selector list. */
function pseudoWithArgs(s: Simple): PseudoSelector | null {
  return s.t === 'text' && s.src !== undefined && !('value' in s.src) && s.src.type === 'PseudoSelector' && s.src.args !== null
    ? s.src
    : null;
}

/**
 * One simple of a compound composed under a parent of several compounds where it stands:
 * a `&` is `:is(parent)`, a pseudo whose selector argument holds a `&` has each argument
 * branch composed ({@link argWithParent}; `:not(.c &)` → `:not(.c :is(.b .p))`), any other
 * simple is itself.
 */
function withParent(s: Simple, parent: Branch): Simple {
  if (s.t === 'is') {
    return branchesHaveAmp(s.branches) ? { t: 'is', branches: argsWithParent(s.branches, parent), fold: s.fold, authored: s.authored } : cloneSimple(s);
  }
  if (!holdsAmp(s)) {
    return cloneSimple(s);
  }
  const pseudo = pseudoWithArgs(s);
  if (pseudo === null) {
    return isSimple([namedParent(parent, s)], false);
  }

  /* No extend reaches a sealed argument, so a placeholder parent's part of it goes here, where its structure is at hand. */
  const args = writtenBranches(argsWithParent(levelFromSelectorList(pseudo.args!), parent));
  return args.length > 0
    ? textSimple(pseudoJoin(pseudo, args.map(branchText)))
    : emptiedPseudo(pseudo) === null ? textSimple(`${PLACEHOLDER_SIGIL}${pseudo.name}`) : anySimple();
}

function branchesHaveAmp(branches: readonly Branch[]): boolean {
  for (const b of branches) {
    if (branchHasAmp(b)) {
      return true;
    }
  }
  return false;
}

/**
 * The branches of a selector argument (`:is(…)`, `:not(…)`) with each `&` composed against
 * `parent`. An argument is a whole selector, so a branch without a `&` is itself, and a
 * branch that is only `&` stands for the parent's own list where the parent is one `:is()`
 * (`:is(&)` under `.a, .c .d` → `:is(.a, .c .d)`, as the serializer writes it).
 */
function argsWithParent(branches: readonly Branch[], parent: Branch): Branch[] {
  const out: Branch[] = [];
  for (const b of branches) {
    if (!branchHasAmp(b)) {
      out.push(b);
      continue;
    }
    const only = parent.segments.length === 1 && parent.segments[0]!.compound.value.length === 1 ? parent.segments[0]!.compound.value[0]! : null;
    if (only !== null && only.t === 'is' && b.segments.length === 1 && isBareAmp(b.segments[0]!) && b.segments[0]!.combinator === ' ') {
      for (const arm of only.branches) {
        out.push(arm);
      }
      continue;
    }
    const composed = substituteAmp(b, parent);
    composed.bnd = undefined;
    out.push(composed);
  }
  return out;
}

/** The selector a `&` token stands for: the parent itself, or for `&-x` the parent with
 * `-x` continuing its last simple (`.b .p-x`), or that of each arm of the `:is()` it ends in
 * (`../selector-text.ts` `joinName`), one the grouping knows only where that simple stands alone (ledger X17). */
function namedParent(parent: Branch, s: Simple): Branch {
  const text = simpleText(s);
  if (text.length === 1) {
    return parent;
  }
  const segments = parent.segments.slice();
  const last = segments.length - 1;
  const value = segments[last]!.compound.value.slice();
  const tail = value[value.length - 1]!;
  value[value.length - 1] = tail.t === 'is'
    ? { ...tail, branches: tail.branches.map(arm => namedParent(arm, s)) }
    : joinedSimple(simpleText(tail) + text.slice(1), text, value.length === 1 ? tail : undefined);
  segments[last] = { combinator: segments[last]!.combinator, compound: { value } };
  return mkBranch(segments);
}

/**
 * A `&` fused into `seg`'s compound under a parent of several compounds that ends with a
 * pseudo-element it cannot keep last ({@link pseudoElementSplits}), spliced as the
 * serializer writes that parent's text in place (ledger X5; the parent cannot sit in
 * `:is()`, O17): the simples before the `&` join the parent's first compound, the parent's
 * inner compounds follow, and the simples after it join the parent's last compound. A suffix
 * glued to the `&` token (`&-foo`) continues the parent's last simple
 * ({@link joinedSimple}). A segment holding any of the child's own simples is own-local
 * (`bnd = 0`); a parent compound spliced alone keeps the parent's origin + 1.
 */
function spliceFusedAmp(seg: SelectorPart, parent: Branch, outSegs: SelectorPart[], outBnd: number[]): void {
  const ps = parent.segments;
  const last = ps.length - 1;
  let combinator = seg.combinator;
  let value: Simple[] = [];
  let own = false;
  for (const s of seg.compound.value) {
    if (!holdsAmp(s) || pseudoWithArgs(s) !== null) {
      value.push(withParent(s, parent));
      own = true;
      continue;
    }

    /* The token opens with its `&` ({@link holdsAmp}); what follows it is `suffix`. */
    const text = simpleText(s);
    for (const p of ps[0]!.compound.value) {
      value.push(cloneSimple(p));
    }
    outSegs.push({ combinator, compound: { value } });
    outBnd.push(own ? 0 : bndAt(parent, 0) + 1);
    for (let k = 1; k < last; k++) {
      outSegs.push(cloneSeg(ps[k]!));
      outBnd.push(bndAt(parent, k) + 1);
    }
    combinator = ps[last]!.combinator;
    value = ps[last]!.compound.value.map(cloneSimple);
    own = false;
    const suffix = text.slice(1);
    if (suffix.length > 0) {
      const tail = value[value.length - 1]!;
      value[value.length - 1] = joinedSimple(simpleText(tail) + suffix, text, value.length === 1 ? tail : undefined);
      own = true;
    }
  }
  outSegs.push({ combinator, compound: { value } });
  outBnd.push(own || value.length === 0 ? 0 : bndAt(parent, last) + 1);
}

/**
 * `b` with each `:is()` nesting or an extend made written out as one selector per member,
 * the text around it glued to the member's ends (`.x:is(.a .b)` → `.x.a .b`): what
 * `collapseNesting: 'concat'` writes and matches. The leftmost group varies slowest, as
 * the serializer's `joinAmpersand` has it. One the author wrote stays.
 */
export function withoutGroups(b: Branch): Branch[] {
  for (let k = 0; k < b.segments.length; k++) {
    const { combinator, compound: { value } } = b.segments[k]!;
    const group = value.find((s): s is Simple & { t: 'is' } => s.t === 'is' && !s.authored);
    if (group === undefined) {
      continue;
    }
    const at = value.indexOf(group);
    return group.branches.flatMap((member) => {
      const segments = member.segments.map(cloneSeg);
      segments[0] = { combinator, compound: { value: [...value.slice(0, at), ...segments[0]!.compound.value] } };
      segments[segments.length - 1]!.compound.value.push(...value.slice(at + 1));
      const out = mkBranch([...b.segments.slice(0, k), ...segments, ...b.segments.slice(k + 1)]);
      out.hidden = b.hidden === true || member.hidden === true || undefined;
      out.ext = b.ext;
      if (b.bnd !== undefined) {
        out.bnd = Int32Array.from([...b.bnd.slice(0, k), ...segments.map(() => b.bnd![k]!), ...b.bnd.slice(k + 1)]);
      }
      return withoutGroups(out);
    });
  }
  return [b];
}

/** The parent token for composing a child under a multi-branch parent. */
function parentToken(parents: Branch[]): Branch {
  if (parents.length === 1) {
    return cloneBranch(parents[0]!);
  }

  /*
   * A multi-branch parent collapses to one sealed `:is(...)` segment; its inner
   * branches keep their own boundary provenance, but as a single top-level segment
   * it is one origin unit (own-local `0` here — the composeOne `+1` lifts it).
   */
  return descendantBranch([isSimple(parents, false)]);
}

/** Compose one child branch under a parent token branch (mirrors serialize). */
function composeOne(parent: Branch, child: Branch): Branch {
  if (branchHasAmp(child)) {
    return substituteAmp(child, parent);
  }

  /*
   * Descendant: parent then space then child. The parent's segments shift one hop
   * deeper (origin + 1); the child's own segments keep their origin (own-local `0`).
   */
  const outBnd: number[] = [];
  for (let k = 0; k < parent.segments.length; k++) {
    outBnd.push(bndAt(parent, k) + 1);
  }
  for (let k = 0; k < child.segments.length; k++) {
    outBnd.push(bndAt(child, k));
  }
  return withBnd(mkBranch([...parent.segments.map(cloneSeg), ...cloneBranch(child).segments]), outBnd);
}

/**
 * Compose a child selector list under a parent selector list. A child whose `&` keeps a
 * pseudo-element last ({@link keepsPseudoElementLast}) composes under each parent that
 * ends with one on its own, and under one `:is()` of the rest, as the serializer
 * substitutes it (`serialize.ts` `parentUnits`): `:is()` cannot hold a pseudo-element
 * (owner 2026-10-06: an output transformation never makes output more invalid or match
 * fewer elements).
 */
export function composeLevel(childBranches: Branch[], parentBranches: Branch[]): Branch[] {
  const token = parentToken(parentBranches);
  let units: Branch[] | undefined;
  const out: Branch[] = [];
  for (const raw of childBranches) {
    const c = withNamesJoined(raw);

    /*
     * A name a `&` builds is built on each parent, as the serializer distributes it
     * ({@link buildsName}); so is a `&` glued after another simple under a list holding a
     * parent that ends with a pseudo-element, which one `:is()` cannot hold.
     */
    if (parentBranches.length > 1 && (buildsName(c) || (gluesAmp(c) && parentBranches.some(irEndsWithPseudoElement)))) {
      for (const p of parentBranches) {
        out.push(composeOne(cloneBranch(p), c));
      }
      continue;
    }
    if (parentBranches.length > 1 && keepsPseudoElementLast(c)) {
      units ??= parentUnits(parentBranches, token);
      for (const unit of units) {
        out.push(composeOne(unit, c));
      }
      continue;
    }
    out.push(composeOne(token, c));
  }
  return out;
}

/** Whether a text simple opens with an identifier code point, so glued after a `&` it continues the name the `&` builds. */
function continuesName(s: Simple | undefined): boolean {
  if (s === undefined || s.t !== 'text' || s.text.length === 0) {
    return false;
  }
  const c = s.text.charCodeAt(0);
  return c === 0x2D /* - */ || c === 0x5F /* _ */ || c >= 0x80 || (c >= 0x30 && c <= 0x39) || ((c | 32) >= 0x61 && (c | 32) <= 0x7A);
}

/**
 * `b` with a lone `&` and the name continuation glued after it as one token, the way the
 * Less, `.scss` and `.jess` grammars read `&__el` (`.css` reads it as `&` then `__el`), so the
 * name is built as one simple (`.a__el`) that sibling compaction never splits into
 * `:is(.a, .b)__el`, no selector. `b` itself when it holds none, allocating nothing.
 */
function withNamesJoined(b: Branch): Branch {
  let segments: SelectorPart[] | null = null;
  for (let k = 0; k < b.segments.length; k++) {
    const value = b.segments[k]!.compound.value;
    for (let i = 0; i + 1 < value.length; i++) {
      const s = value[i]!;
      if (s.t === 'text' && s.text === '&' && continuesName(value[i + 1])) {
        segments ??= b.segments.slice();
        const joined = value.slice();
        joined.splice(i, 2, textSimple('&' + simpleText(value[i + 1]!)));
        segments[k] = { combinator: b.segments[k]!.combinator, compound: { value: joined } };
        break;
      }
    }
  }
  if (segments === null) {
    return b;
  }
  const out = mkBranch(segments);
  if (b.bnd) {
    out.bnd = b.bnd;
  }
  if (b.hidden) {
    out.hidden = true;
  }
  if (b.ext) {
    out.ext = true;
  }
  return out;
}

/**
 * Whether a child branch builds a name on its parent: a `&`-led token with text after
 * its `&` (`&__el`, `&-m`; {@link withNamesJoined}). Built on a parent list as one
 * `:is()`, it would be no selector (`:is(.a, .b)__el`), so it is built on each parent,
 * as the serializer distributes it.
 */
function buildsName(b: Branch): boolean {
  for (const seg of b.segments) {
    for (const s of seg.compound.value) {
      if (s.t === 'text' && s.text.length > 1 && s.text.charCodeAt(0) === 0x26 /* & */ && s.text.indexOf('&', 1) === -1) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Whether a name a `&` of the rule at the end of `path` builds on its parent shares an
 * atom with `atoms`. The own-level fast-reject cannot see such a name: `.a { &-b {} }`
 * holds `.a` and `&-b`, never `.a-b`, which `.q:extend(.a-b)` names (ledger X5, J13).
 * Only a rule whose own level builds a name is composed.
 */
export function buildsSharedName(path: Level[], atoms: Set<string>): boolean {
  const own = path[path.length - 1];
  return own !== undefined && own.some(b => buildsName(withNamesJoined(b)))
    && composePath(path).some(b => branchSharesAtom(b, atoms));
}

/** Whether a branch of `level` builds a name on the parent it nests in (`&-c`), which nested CSS cannot write as `&`. */
export function buildsParentName(level: Level): boolean {
  return level.some(b => buildsName(withNamesJoined(b)));
}

/** Whether a compound of `b` holds a `&` after another of its simples (`.x&`). */
function gluesAmp(b: Branch): boolean {
  for (const seg of b.segments) {
    const value = seg.compound.value;
    for (let i = 1; i < value.length; i++) {
      if (holdsAmp(value[i]!)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * The parent tokens a child keeping a pseudo-element last composes under: each parent
 * that ends with one alone, and one `:is()` of the rest at the place of the first of
 * them — `token` itself when no parent ends with one.
 */
function parentUnits(parents: Branch[], token: Branch): Branch[] {
  if (!parents.some(irEndsWithPseudoElement)) {
    return [token];
  }
  const units: Branch[] = [];
  let rest: Branch[] | null = null;
  let restAt = 0;
  for (const p of parents) {
    if (irEndsWithPseudoElement(p)) {
      units.push(cloneBranch(p));
    } else if (rest === null) {
      rest = [p];
      restAt = units.push(token) - 1;
    } else {
      rest.push(p);
    }
  }
  if (rest !== null) {
    units[restAt] = parentToken(rest);
  }
  return units;
}

/**
 * Whether a child branch's `&` keeps a pseudo-element last: its last compound is a bare
 * `&` followed only by user-action pseudo-classes (`&:hover`), and no earlier compound
 * holds an `&` (`../is-grouping.ts` `keepsPseudoElementLast` for the parsed selector).
 */
function keepsPseudoElementLast(b: Branch): boolean {
  const segments = b.segments;
  const last = segments[segments.length - 1]!.compound.value;
  const lead = last[0];
  if (lead === undefined || lead.t !== 'text' || lead.text !== '&') {
    return false;
  }
  for (let i = 1; i < last.length; i++) {
    const s = last[i]!;
    if (s.t !== 'text' || !isUserActionPseudoClass(s.text)) {
      return false;
    }
  }
  for (let k = 0; k < segments.length - 1; k++) {
    if (compoundHasAmp(segments[k]!.compound.value)) {
      return false;
    }
  }
  return true;
}

/** Strip every `&` from a ROOT-context branch, returning `null` when nothing but
 * `&` (and combinators) is left. A segment emptied by the strip is dropped along
 * with its combinator, so `& .x` yields `.x` — the structural equivalent of the
 * serializer's `value.split('&').join('').trim()`. The first surviving segment
 * takes a descendant combinator so a leading `>`/`+`/`~` never trails a parent
 * that no longer exists. Always returns a FRESH branch: path levels are shared by
 * reference across every descendant subject, so this must not mutate.
 *
 * A root branch with no `&` at all — every root level in a document that never
 * writes one — takes the plain clone this replaced, so its cost and its `bnd`
 * origin are unchanged. `hidden`/`ext` are provenance, not text, and survive the
 * strip; `bnd` cannot, since the strip drops segments it was aligned with (an
 * absent `bnd` reads as all-own-local, which is what a root level is). */
function stripRootAmp(b: Branch): Branch | null {
  if (!branchHasAmp(b)) {
    return cloneBranch(b);
  }
  const segments: SelectorPart[] = [];
  for (const seg of b.segments) {
    const value: Simple[] = [];
    for (const s of seg.compound.value) {
      if (s.t !== 'text') {
        value.push(cloneSimple(s));
        continue;
      }
      const text = textHoldsParentRef(s.text) ? s.text.slice(1) : s.text;
      if (text.length > 0) {
        value.push(text === s.text ? cloneSimple(s) : textSimple(text));
      }
    }
    if (value.length > 0) {
      segments.push({ combinator: segments.length === 0 ? ' ' : seg.combinator, compound: { value } });
    }
  }
  if (segments.length === 0) {
    return null;
  }
  const out = mkBranch(segments);
  if (b.hidden) {
    out.hidden = true;
  }
  if (b.ext) {
    out.ext = true;
  }
  return out;
}

/**
 * [nesting] Normalize the ROOT level of a path — the IR mirror of the serializer's
 * `rootStrings`. At a root context a parentless `&` resolves to EMPTY, so a branch
 * that is nothing but `&` is not a selector: it contributes no header branch and no
 * descendant prefix to the rules nested inside it. Dropping it here is what stops a
 * root `& when (…) { … }` guard block from projecting a literal `&` into its
 * children's flat branches.
 */
function rootLevel(level: Level): Branch[] {
  const out: Branch[] = [];
  for (const b of level) {
    const stripped = stripRootAmp(b);
    if (stripped !== null) {
      out.push(stripped);
    }
  }
  return out;
}

/*
 * What {@link PARENT_LEVEL}'s `&` stands for. Its own simple has no parser token, so the
 * `:is()` grouping cannot score it and keeps it out of every group.
 */
const PARENT_COMPOUND: Compound = { value: [textSimple('&')] };

/**
 * The first level of a path composed RELATIVE to a nested rule's parent, which nested
 * output writes `&`: {@link composePath} gives `& > .c` for the levels under it, where a
 * root level has no parent and drops a `&`.
 */
export const PARENT_LEVEL: Level = [descendantBranch([textSimple('&', undefined, PARENT_COMPOUND)])];

/** The extender path that is the parent itself, written `&`. composePath clones it. */
export const PARENT_PATH: Level[] = [PARENT_LEVEL];

/**
 * `b` without the leading `&` {@link PARENT_LEVEL} gave it, where nested output implies
 * it (`& .b` → `.b`, `& > .c` → `> .c`). A branch that names the parent anywhere else is
 * kept whole, since a selector that holds a `&` gets no implicit one (css-nesting-1 §3.1);
 * so is a `&` the author wrote.
 */
export function impliedParent(b: Branch): Branch {
  const head = b.segments[0]!;
  const lead = head.compound.value[0]!;
  if (b.segments.length < 2 || head.compound.value.length !== 1 || lead.t !== 'text' || lead.src !== PARENT_COMPOUND) {
    return b;
  }
  const rest = mkBranch(b.segments.slice(1));
  if (branchHasAmp(rest)) {
    return b;
  }
  rest.hidden = b.hidden;
  rest.ext = b.ext;
  return rest;
}

/**
 * Whether the levels of `path` lose their meaning composed without the parent they nest
 * in: they open with a combinator (`> .c`), name the parent (`& > .c`, `&.c`), or hold an
 * ancestor of their own, which is below the parent too (`.m .c`). The `&` that opens a
 * deeper level (`& + .c`, `&.c`) is the level before it.
 */
export function needsParent(path: readonly Level[]): boolean {
  return path.some((level, i) => level.some((b) => {
    const { combinator, compound } = b.segments[0]!;
    const rest = b.segments.slice(1);
    const lead = compound.value[0]!;
    if (i > 0 && lead.t === 'text' && lead.text === '&') {
      return rest.some(opensBelow) || branchHasAmp(mkBranch([{ combinator, compound: { value: compound.value.slice(1) } }, ...rest]));
    }
    return (i === 0 ? combinator !== ' ' : opensBelow(b.segments[0]!)) || rest.some(opensBelow) || branchHasAmp(b);
  }));
}

/** Whether what is before a compound is its ancestor. */
function opensBelow({ combinator }: SelectorPart): boolean {
  return combinator === ' ' || combinator === '>';
}

/**
 * Compose an ancestor path (outermost → own local) into a flat selector list,
 * wrapping a multi-branch inner level in `:is(...)` before composing (so the
 * parent is not distributed across the group). Every returned branch carries its
 * per-segment `bnd` origin. `hidden` stamps each intermediate selector-list branch
 * while it is still structurally available, so a later `:is()` parent token retains
 * per-arm reference visibility without changing authored structured pseudos.
 */
export function composePath(levels: Level[], hidden = false): Branch[] {
  /*
   * [nesting] Peel the leading levels that root-normalize to nothing (a parentless
   * `&` guard block wrapping the real rules). The first level that survives IS the
   * root context; the levels above it were never a `&`-boundary hop, so the peeled
   * branches carry no `bnd` origin for them either.
   */
  let result: Branch[] = [];
  let i = 0;
  if (levels[0] === PARENT_LEVEL) {
    result = PARENT_LEVEL.map(cloneBranch);
    i = 1;
  }
  for (; result.length === 0 && i < levels.length; i++) {
    result = rootLevel(levels[i]!);
    if (result.length > 0) {
      if (hidden) {
        for (let branch = 0; branch < result.length; branch++) {
          result[branch]!.hidden = true;
        }
      }
      i++;
      break;
    }
  }
  if (result.length === 0) {
    /*
     * Every level was a bare root `&` (the guard block itself is the subject).
     * Keep the authored innermost level rather than resolving to nothing.
     */
    result = levels[levels.length - 1]!.map(cloneBranch);
    if (hidden) {
      for (let branch = 0; branch < result.length; branch++) {
        result[branch]!.hidden = true;
      }
    }
    return result;
  }

  /*
   * The root level's own segments are own-local at this stage (`bnd = 0`); each
   * `composeLevel` step lifts the accumulated parent one hop deeper.
   */
  for (; i < levels.length; i++) {
    result = composeLevel(levels[i]!, result);
    if (hidden) {
      for (let branch = 0; branch < result.length; branch++) {
        result[branch]!.hidden = true;
      }
    }
  }
  return result;
}
