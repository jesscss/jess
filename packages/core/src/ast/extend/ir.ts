/**
 * Selector IR for the extend engine.
 *
 * A small self-contained selector model built from `ComplexSelector`/`CompoundSelector` tokens
 * with no node cloning. Every downstream phase (PLAN / SOLVE / EMIT) operates on
 * this IR and serializes it back to selector text. This module owns the data
 * shapes plus the text, clone, from-AST, and atom primitives they all share.
 */

import { renderCombinator } from '../node.js';
import type { Combinator } from '../node.js';
import { ANY_ELEMENT, nameIsPlaceholder, pseudoHasInterp, simpleTokenText, writtenItems, writtenToken } from '../nodes.js';
import type { SelectorBranch, SelectorList, SelectorTerm, SimpleToken } from '../nodes.js';

/* --------------------------------------------------------------------- types */

/**
 * A simple-selector token: plain text (`.a`, `&`, `[x]`) or an `:is()` group.
 *
 * A text token's `text` is its IDENTITY — what every match, atom and key reads.
 * `out` is its authored spelling where that differs, read only when a header is
 * emitted: an attribute selector keeps its authored whitespace (ledger O7), yet
 * `[ b ]` and `[b]` are one selector. `src` is what the token stands for when
 * the parser built it (the token itself) or when it holds a whole compound's
 * text (that compound): the `:is()` grouping scores specificity from it, never
 * from `text`. Built by {@link textSimple} so every text token has the same
 * four fields.
 *
 * An `:is()` group's `fold` is true when extend built it (the `all` graft or
 * sibling compaction): emission regroups it under the shared guard
 * (`../is-grouping.ts`). An authored `:is()` and the nesting `:is(parents)`
 * token are false and print as they are.
 */
export type Simple =
  | { t: 'text'; text: string; out: string | undefined; src: SimpleToken | Compound | undefined }
  | { t: 'is'; branches: Branch[]; fold: boolean };

/** The sole text-token factory; `out` is undefined unless it differs from `text`. */
export function textSimple(text: string, out?: string, src?: SimpleToken | Compound): Simple {
  return { t: 'text', text, out, src };
}

/** A run of simple tokens with no separator (`.a.b`). */
export interface Compound {
  value: Simple[];
}

/** One `(combinator, compound)` segment. The head segment's `combinator` is the
 * leading combinator (`' '` when none). */
export interface SelectorPart {
  combinator: Combinator;
  compound: Compound;
}

/** A complex selector branch: an ordered list of segments.
 *
 * [import:reference] `hidden` is the branch's VISIBILITY provenance: true when the
 * branch originates from a `(reference)`-imported (hidden) rule — its own seed, or
 * an extender folded in from a hidden rule. Absent/false ⇒ visible. It is ORTHOGONAL
 * to the selector text (every text/serialize op ignores it; clone preserves it), so
 * a document with no reference imports carries it false everywhere and the extend
 * engine is byte-identical. The serializer drops all-hidden rules and the hidden
 * branches of a mixed rule. */
export interface Branch {
  segments: SelectorPart[];

  /**
   * Memoized `branchText(this)`. PRE-DECLARED by the sole `mkBranch` factory so every
   * branch is born with this field, and `branchText`'s `b.key = out` write is an in-place
   * value store — never a `{segments}`→`{segments,key}` hidden-class transition (V8
   * invariant 1 / R4). Sound because branches are never mutated in place: every transform
   * builds a FRESH branch, so a branch's `segments` (hence its text) is fixed for its
   * lifetime, and a clone (same text) is born with its source's key. `hidden`/`ext` are
   * provenance only and ignored by `branchText`, so stamping them after a text read
   * cannot stale it. */
  key?: string;

  /**
   * [&-boundary] Per-SEGMENT ampersand-compose origin, one `Int8Array` entry per
   * `segments[i]`. `bnd[i] === 0` ⇒ the segment is the ruleset's OWN-LOCAL selector;
   * `bnd[i] === k > 0` ⇒ it was spliced in from the k-th enclosing ancestor by an
   * `&`-compose (`composePath`). PRE-DECLARED `undefined` by the sole `mkBranch`
   * factory (exactly like `key`) so a later `b.bnd = …` write lands on an existing
   * field — never a hidden-class transition (V8 invariant 1 / R4). A branch with no
   * boundary information (a bare target, an `:is()`-arg sub-branch) leaves it
   * `undefined`, which every reader treats as "all own-local". `branchText`,
   * `collectBranchAtoms`, `textSimpleTokens`, `branchSharesAtom` all IGNORE it (it is
   * origin provenance, not selector text); `cloneBranch` copies it. */
  bnd?: Int8Array;
  hidden?: boolean;

  /** [import:reference] true when this branch was PRODUCED by an extend (a folded-in
   * extender), false/absent for an original seed branch. Chaining an extend off a
   * HIDDEN extender branch yields a hidden result (matching less.js's per-chain
   * `visibilityInfo`), whereas an extend off an original hidden seed keeps the
   * extender's own visibility — so the two must be told apart. */
  ext?: boolean;
}

/**
 * The SOLE Branch factory. Every branch is born with all five fields — `key` (the
 * `branchText` memo, or the text a clone already knows), `bnd`, `hidden`, `ext` — so
 * the memo write and the provenance stamps (`cloneBranch`, `buildContribs`) land on
 * declared fields: one hidden class on the fixpoint's hot path. */
export function mkBranch(segments: SelectorPart[], key?: string): Branch {
  return { segments, key, bnd: undefined, hidden: undefined, ext: undefined };
}

/** A selector list level (a rule's own-local alternatives / an `:is()` arg). */
export type Level = Branch[];

/* ----------------------------------------------------------------- serialize */

export function simpleText(s: Simple): string {
  if (s.t === 'text') {
    return s.text;
  }
  return `:is(${s.branches.map(branchText).join(', ')})`;
}

export function compoundText(c: Compound): string {
  let out = '';
  for (const s of c.value) {
    out += simpleText(s);
  }
  return out;
}

function joinSegments(b: Branch, compound: (c: Compound) => string): string {
  let out = '';
  for (let i = 0; i < b.segments.length; i++) {
    const seg = b.segments[i]!;
    if (i === 0) {
      if (seg.combinator !== ' ') {
        out += renderCombinator(seg.combinator).trimStart();
      }
      out += compound(seg.compound);
    } else {
      out += renderCombinator(seg.combinator) + compound(seg.compound);
    }
  }
  return out;
}

/** A branch's identity text — the key matching, dedup and solve compare. */
export function branchText(b: Branch): string {
  if (b.key !== undefined) {
    return b.key;
  }
  const out = joinSegments(b, compoundText);
  b.key = out;
  return out;
}

function hasAuthoredSpelling(b: Branch): boolean {
  for (const seg of b.segments) {
    for (const s of seg.compound.value) {
      if (s.t === 'text' ? s.out !== undefined : s.branches.some(hasAuthoredSpelling)) {
        return true;
      }
    }
  }
  return false;
}

function simpleOut(s: Simple): string {
  return s.t === 'text' ? s.out ?? s.text : `:is(${s.branches.map(branchOut).join(', ')})`;
}

function compoundOut(c: Compound): string {
  let out = '';
  for (const s of c.value) {
    out += simpleOut(s);
  }
  return out;
}

/** A compound held as ONE opaque text token, keeping its authored spelling. */
export function opaqueCompound(c: Compound): Simple {
  const text = compoundText(c);
  const out = compoundOut(c);
  return textSimple(text, out === text ? undefined : out, c);
}

/**
 * A branch as it is EMITTED: its identity text, except that a token keeps its
 * authored spelling (`[ b ]`). Header emission reads this; nothing compares it.
 */
export function branchOut(b: Branch): string {
  return hasAuthoredSpelling(b) ? joinSegments(b, compoundOut) : branchText(b);
}

/* ------------------------------------------------------------ placeholders */

/** The text token of {@link ANY_ELEMENT}: it writes nothing beside another simple, and `*` alone. */
export const anySimple = (): Simple => textSimple('', undefined, ANY_ELEMENT);

const isAnySimple = (s: Simple): boolean => s.t === 'text' && s.src === ANY_ELEMENT;

/**
 * `branches` as they are written, without what a placeholder keeps from matching
 * (`../nodes.ts` `writtenSelectorList`); `branches` itself when that is all of them.
 * `relative`: they are written under their parent, which an opening `:is()` is read below.
 */
export const writtenBranches = (branches: Branch[], relative = false): Branch[] =>
  writtenItems(branches, relative ? writtenRelative : writtenBranch);

function writtenRelative(b: Branch): Branch | null {
  const segments = writtenItems(b.segments, writtenSegment);
  if (segments === b.segments) {
    return b;
  }
  if (segments.length !== b.segments.length) {
    return null;
  }
  const out = mkBranch(segments);
  out.bnd = b.bnd;
  out.hidden = b.hidden;
  out.ext = b.ext;
  return out;
}

/** {@link writtenRelative}, with the one alternative left where a complete selector opens as its own start (`:is(%p, .o .a) .c` → `.o .a .c`). */
function writtenBranch(b: Branch): Branch | null {
  const out = writtenRelative(b);
  const value = out === b ? undefined : out?.segments[0]!.compound.value;
  const only = value?.length === 1 && value[0]!.t === 'is' && value[0]!.branches.length === 1 ? value[0]!.branches[0]! : undefined;
  if (only === undefined || out!.segments[0]!.combinator !== ' ' || out!.segments[0] === b.segments[0]) {
    return out;
  }
  const opened = mkBranch([...only.segments, ...out!.segments.slice(1)]);
  opened.hidden = b.hidden;
  opened.ext = b.ext;
  return opened;
}

function writtenSegment(seg: SelectorPart): SelectorPart | null {
  const value = writtenCompound(seg.compound.value);
  return value === seg.compound.value ? seg : value === null ? null : { combinator: seg.combinator, compound: { value } };
}

function writtenCompound(value: Simple[]): Simple[] | null {
  const simples = writtenItems(value, writtenSimple);
  if (simples.length !== value.length) {
    return null;
  }
  if (simples.length > 0 && simples.every(isAnySimple)) {
    return [textSimple('*', undefined, ANY_ELEMENT)];
  }
  if (simples === value) {
    return value;
  }
  return simples.flatMap((s, i) => s === value[i] ? s : unwrapped(s, i));
}

/** The simples `s` says at `at` in its compound: those of the one alternative left of an `:is()`, where they can stand without it. */
function unwrapped(s: Simple, at: number): Simple | Simple[] {
  if (s.t === 'text' || s.branches.length !== 1) {
    return s;
  }
  const { segments } = s.branches[0]!;
  const simples = segments[0]!.compound.value;
  return segments.length === 1 && segments[0]!.combinator === ' ' && (at === 0 || /^[.#:[]/u.test(simpleText(simples[0]!))) ? simples : s;
}

function writtenSimple(s: Simple): Simple | null {
  if (s.t === 'is') {
    const arms = writtenBranches(s.branches);
    return arms === s.branches ? s : arms.length === 0 ? null : { t: 'is', branches: arms, fold: s.fold };
  }
  if (nameIsPlaceholder(s.text)) {
    return null;
  }
  const { src } = s;
  if (src === undefined) {
    return s;
  }
  if ('value' in src) {
    const value = writtenCompound(src.value);
    return value === src.value ? s : value === null ? null : opaqueCompound({ value });
  }
  if (src.type !== 'PseudoSelector') {
    return s;
  }
  const token = writtenToken(src);
  return token === src ? s : token === null ? null : token === ANY_ELEMENT ? anySimple() : textSimple(simpleTokenText(token), undefined, token);
}

/* ---------------------------------------------------------------- construct */

/** A single-segment descendant branch wrapping the given value. */
export function descendantBranch(value: Simple[]): Branch {
  return mkBranch([{ combinator: ' ', compound: { value } }]);
}

/** An `:is(...)` simple wrapping clones of the given branches. */
export function isSimple(branches: Branch[], fold: boolean): Simple {
  return { t: 'is', branches: branches.map(cloneBranch), fold };
}

/**
 * The substitution value for an `all` sub-match: DEDUP identical branches, and
 * when a single unique single-segment branch survives, INLINE its compound value
 * instead of an `:is(...)` wrap. A self-extend (`.class:extend(.class all)`) or any
 * extender equal to the matched span would otherwise emit `:is(x, x)`; since
 * `:is(x, x)` and `:is(x)` are both semantically `x`, this is a byte-transparent
 * collapse that never alters a group of genuinely-distinct branches. Returns the
 * simple(s) to splice in place of the matched slot.
 */
export function isOrPlainSimpleTokens(branches: Branch[]): Simple[] {
  const seen = new Set<string>();
  const uniq: Branch[] = [];
  for (const b of branches) {
    const k = branchText(b);
    if (!seen.has(k)) {
      seen.add(k);
      uniq.push(b);
    }
  }
  if (uniq.length === 1 && uniq[0]!.segments.length === 1) {
    return uniq[0]!.segments[0]!.compound.value.map(cloneSimple);
  }
  return [isSimple(uniq, true)];
}

/* --------------------------------------------------------------------- clone */

export function cloneSimple(s: Simple): Simple {
  return s.t === 'text' ? textSimple(s.text, s.out, s.src) : isSimple(s.branches, s.fold);
}

export function cloneSeg(seg: SelectorPart): SelectorPart {
  return { combinator: seg.combinator, compound: { value: seg.compound.value.map(cloneSimple) } };
}

export function cloneBranch(b: Branch): Branch {
  /*
   * [import:reference] `hidden`/`ext` are provenance, not text — preserve them across
   * every clone so a branch's visibility survives compose/solve/compaction unchanged.
   */
  const out: Branch = mkBranch(b.segments.map(cloneSeg), b.key);

  /*
   * [&-boundary] `bnd` is per-segment origin provenance, not text — carry it across
   * every clone (a fresh `Int8Array`, since a clone's segments are a fresh array too).
   */
  if (b.bnd) {
    out.bnd = Int8Array.from(b.bnd);
  }
  if (b.hidden) {
    out.hidden = true;
  }
  if (b.ext) {
    out.ext = true;
  }
  return out;
}

/* ------------------------------------------------------------------ from AST */

/**
 * Build the IR simple for one selector token.
 *
 * A CROSSABLE structured pseudo (`:is(...)`/`:matches(...)`) with a concrete arg
 * list and NO interpolation anywhere in that list becomes the structured
 * `{ t: 'is' }` graft the whole-branch matcher forks through (`branchWholeMatch`). Every other
 * token flattens to its canonical text via `simpleTokenText`, exactly as before:
 *   - a SEALED pseudo (`:where`/`:not`/`:has`/…, `crossable === false`) stays an
 *     opaque `:where(…)` text token — its arg is not a boundary extend may cross;
 *   - a degrade-to-opaque pseudo (`args === null`) keeps its retained `text`;
 *   - a `@{…}`-interpolated token (`text: null`) contributes `''` — its concrete
 *     text is only known in an entering frame the extend engine cannot access.
 *
 * The interp guard is load-bearing: an arg list that only resolves under
 * interpolation must stay opaque rather than a structured branch the matcher
 * would treat as concrete atoms — the engine has no frame to materialize it.
 * Structuring is byte-transparent to serialization: a `{ t: 'is' }` graft
 * renders via `simpleText` to the same `:is(a, b)` join as `pseudoCanonical`,
 * so a document with no matching extend is unchanged.
 *
 * An UNRESOLVED interpolated pseudo takes the SAME `''` as a plain interpolated
 * token, and does not fall through to `simpleTokenText`. That fall-through was
 * the static join, which drops the interpolated member and hands the matcher a
 * well-formed-but-wrong `:not()` — a token that can MATCH, where the whole
 * point of `''` is that an unresolvable interpolation matches nothing. The
 * extend pre-pass normally resolves these before the IR is built; this is the
 * path where it deliberately gave up (a guarded rule that is never emitted).
 */
function simpleFromToken(sim: SimpleToken): Simple {
  if (sim.type === 'PseudoSelector' && sim.args !== null) {
    if (pseudoHasInterp(sim)) {
      return textSimple('');
    }
    if (sim.crossable) {
      return { t: 'is', branches: levelFromSelectorList(sim.args), fold: false };
    }
  }
  const text = simpleTokenText(sim);
  if (text.charCodeAt(0) === 0x5B) {
    const identity = attributeSelectorIdentity(text);
    return textSimple(identity, identity === text ? undefined : text, sim);
  }
  return textSimple(text, undefined, sim);
}

const isIdentifierCode = (code: number): boolean =>
  code === 0x2D || code === 0x5F || code >= 0x80
  || (code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5A) || (code >= 0x61 && code <= 0x7A);

const isWhitespaceCode = (code: number): boolean =>
  code === 0x20 || code === 0x09 || code === 0x0A || code === 0x0C || code === 0x0D;

/**
 * An attribute selector's identity: its authored spelling (ledger O7 keeps the
 * whitespace) with every gap dropped except one that separates two identifier
 * characters, since `[a=y i]` (a value and its flag) is not `[a=yi]`. Strings
 * and escapes are kept as written. So `[ b ]` and `[b]`, or `[href="x" i]` and
 * `[href="x"i]`, are one selector to extend.
 *
 * ponytail: rescans the attribute token's text, which only an extend document's
 * IR does, once per token. A parser-built identity on the node is the upgrade
 * if a hot consumer ever needs it.
 */
function attributeSelectorIdentity(text: string): string {
  let out = '';
  let quote = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x5C) {
      out += text.slice(i, i + 2);
      i++;
    } else if (quote !== 0 || code === 0x22 || code === 0x27) {
      quote = quote === 0 ? code : code === quote ? 0 : quote;
      out += text[i];
    } else if (isWhitespaceCode(code)) {
      let next = i + 1;
      while (next < text.length && isWhitespaceCode(text.charCodeAt(next))) {
        next++;
      }
      if (isIdentifierCode(out.charCodeAt(out.length - 1)) && isIdentifierCode(text.charCodeAt(next))) {
        out += ' ';
      }
      i = next - 1;
    } else {
      out += text[i];
    }
  }
  return out;
}

function compoundFromTokens(value: SimpleToken[]): Compound {
  return { value: value.map(simpleFromToken) };
}

function termFromSelector(term: SelectorTerm): Compound {
  return term.type === 'CompoundSelector'
    ? compoundFromTokens(term.value)
    : compoundFromTokens([term]);
}

function branchParts(c: SelectorBranch): readonly (SelectorTerm | Combinator)[] {
  return c.type === 'ComplexSelector'
    ? c.value
    : c.type === 'RelativeSelector'
      ? c.value
      : [c];
}

export function branchFromSelector(c: SelectorBranch): Branch {
  const segments: SelectorPart[] = [];
  let first = true;
  let pendingComb: Combinator = c.type === 'RelativeSelector' ? c.value[0] : ' ';
  for (const part of branchParts(c)) {
    if (typeof part === 'string') {
      pendingComb = part;
      continue;
    }
    segments.push({
      combinator: first ? pendingComb : pendingComb,
      compound: termFromSelector(part)
    });
    first = false;
  }
  return mkBranch(segments);
}

export function levelFromSelectorList(list: SelectorList): Level {
  return list.selectors.map(branchFromSelector);
}

/**
 * `list`'s IR, built the first time extend reads it and kept on the list
 * ({@link SelectorList._level}): a parsed selector's IR depends on the parse alone, so
 * the planner, the walk recorder and every later render of the document share it. The
 * IR is never edited in place (every transform builds fresh branches), which is what
 * makes sharing it sound.
 */
export function selectorLevel(list: SelectorList): Level {
  return list._level ??= levelFromSelectorList(list);
}

/* --------------------------------------------------------------------- atoms */

/** Multiset of a compound's plain-text simple tokens (ignores `:is` grafts). */
export function textSimpleTokens(c: Compound): string[] {
  const out: string[] = [];
  for (const s of c.value) {
    if (s.t === 'text') {
      out.push(s.text);
    }
  }
  return out;
}

/**
 * Collect every individual plain-text simple atom in a branch into `out`,
 * RECURSING into `:is()` grafts. This is the atom granularity/normalization the
 * matcher actually uses: compounds are split per-simple (`.a.b` → `.a`, `.b`,
 * exactly like `textSimpleTokens`/`multisetSubset`), grafts are walked so simple tokens that
 * only appear inside an `:is()` (`:is(.p1, .p2) .c` → `.p1`, `.p2`, `.c`) are
 * captured — never dropped the way `textSimpleTokens` drops grafts. Text is taken RAW
 * (case-sensitive, no trim/fold), the same `branchFromSelector` → `s.text ?? ''`
 * value both sides carry.
 */
export function collectBranchAtoms(b: Branch, out: Set<string>): void {
  for (const seg of b.segments) {
    for (const s of seg.compound.value) {
      if (s.t === 'text') {
        out.add(s.text);
      } else {
        for (const inner of s.branches) {
          collectBranchAtoms(inner, out);
        }
      }
    }
  }
}

/**
 * True when some atom of `branch` (graft-recursive, per the same extraction as
 * `collectBranchAtoms`) is in `atoms`. Direct set-intersection — no per-subject
 * atom Set is allocated. Used by the target-atom PREFILTER to prove a subject's
 * seed can neither match nor chain any instruction target before running solve.
 */
export function branchSharesAtom(b: Branch, atoms: Set<string>): boolean {
  for (const seg of b.segments) {
    for (const s of seg.compound.value) {
      if (s.t === 'text') {
        if (atoms.has(s.text)) {
          return true;
        }
      } else {
        for (const inner of s.branches) {
          if (branchSharesAtom(inner, atoms)) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

/**
 * True when `text` is one of `b`'s atoms, by the extraction {@link collectBranchAtoms}
 * uses (grafts walked). Answers one membership question without building the atom set.
 */
export function branchHasAtom(b: Branch, text: string): boolean {
  for (const seg of b.segments) {
    for (const s of seg.compound.value) {
      if (s.t === 'text') {
        if (s.text === text) {
          return true;
        }
      } else {
        for (const inner of s.branches) {
          if (branchHasAtom(inner, text)) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

/**
 * True when `target` has plain-text simples and they are a sub-multiset of some
 * compound in `level` — `multisetSubset(textSimpleTokens(target), textSimpleTokens(c))`
 * for each compound `c`, answered without building either list.
 */
export function compoundHitsLevel(target: Compound, level: Level): boolean {
  if (!target.value.some(s => s.t === 'text')) {
    return false;
  }
  for (const b of level) {
    for (const seg of b.segments) {
      if (compoundCovers(seg.compound, target)) {
        return true;
      }
    }
  }
  return false;
}

/** True when every plain-text simple of `need` occurs in `have` at least as often. */
function compoundCovers(have: Compound, need: Compound): boolean {
  for (const s of need.value) {
    if (s.t === 'text' && textCount(have, s.text) < textCount(need, s.text)) {
      return false;
    }
  }
  return true;
}

/** How many plain-text simples of `c` are `text`. */
function textCount(c: Compound, text: string): number {
  let count = 0;
  for (const s of c.value) {
    if (s.t === 'text' && s.text === text) {
      count++;
    }
  }
  return count;
}

/** True when `need` (multiset) ⊆ `have` (multiset). */
export function multisetSubset(need: string[], have: string[]): boolean {
  const counts = new Map<string, number>();
  for (const h of have) {
    counts.set(h, (counts.get(h) ?? 0) + 1);
  }
  for (const n of need) {
    const c = counts.get(n) ?? 0;
    if (c <= 0) {
      return false;
    }
    counts.set(n, c - 1);
  }
  return true;
}

/**
 * True when `a` and `b` are EQUAL multisets — same elements with the same counts.
 * This is `multisetSubset` in BOTH directions (each ⊆ the other), computed in one
 * pass off the equal-length invariant: same length + `a` ⊆ `b` ⟹ equal. Exact-mode
 * whole-branch equivalence needs equality (consume-ALL: `.b.b.c` must NOT equal
 * `.b.c`), not the one-directional subset the `all` sub-part path uses.
 */
export function multisetEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const counts = new Map<string, number>();
  for (const x of a) {
    counts.set(x, (counts.get(x) ?? 0) + 1);
  }
  for (const y of b) {
    const c = counts.get(y) ?? 0;
    if (c <= 0) {
      return false;
    }
    counts.set(y, c - 1);
  }
  return true;
}

/**
 * The full serialized value of a compound, INCLUDING `:is()` grafts (each graft is
 * one opaque `:is(...)` token). Unlike `textSimpleTokens` (plain-text simple tokens only, grafts
 * dropped) this keeps grafts as tokens so a multiset comparison over the result treats
 * `.a` and `.a:is(.b)` as distinct — matching the pre-fix `branchText` string equality,
 * which the exact-mode equivalence must not loosen. Order-independent by construction:
 * the caller multiset-compares, so simple order within the compound is irrelevant.
 */
export function simpleTexts(c: Compound): string[] {
  return c.value.map(simpleText);
}
