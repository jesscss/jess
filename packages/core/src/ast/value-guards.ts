/**
 * Guard-leaf evaluation for the value domain: the typed comparison (`@a > 0`) and
 * type-predicate (`iscolor(@a)`) that a guard condition reduces to. Operates on
 * already-materialized `Value`s; arithmetic lives in `value-operate.ts`.
 *
 * HARD MODULE BOUNDARY: imports only the value domain + the shared units table.
 */
import {
  IncomparableOperandsError,
  incompatibleUnits,
  isValueGroupArray,
  type Dimension,
  type ValueGroup,
  type Value
} from './value-eval.js';
import { DimensionValueNode } from './node-ctors.js';
import { unify, unitMultisetKey } from './value-units.js';
import { namedColor } from './color-names.js';
import { coerceNumberWord } from './literal-tag.js';
import type { UnitMode } from '../types/modes.js';

/**
 * The comparison KIND, carried by the guard node's own `op` (§5.1). There is no
 * `equalityMode`: a dialect front end does not pick a runtime flag, it lowers to
 * the primitive that says what it means.
 *
 *  - `'='`  — LOOSE. The operand pair picks §4.1's common ground and compares
 *    there once. A unitless number is a wildcard against a unit; a quoted
 *    operand puts the pair on string ground, where a value equals its own
 *    spelling. `.less` and `.jess` `=` both lower here.
 *  - `'=='` — TYPE-EQUAL. `'='` plus {@link sameType}: it declines exactly the
 *    coercions the ground allows. `.jess` `==` lowers here.
 *  - {@link SASS_EQUAL} — the Sass-equality PRIMITIVE. Sass `==` is unit-strict
 *    on numbers and quote-insensitive on text, so NEITHER operator reproduces it
 *    alone, and for `$a == $b` the operand types are unknown until eval — a
 *    front end cannot pick. It therefore dispatches on operand TYPE here:
 *    type-equal for a numeric pair, loose for everything else. Dispatching on
 *    operand type is this primitive's definition, not an ambient mode: nothing
 *    is read from config, the node says which comparison it is.
 *
 * Relational (`>` `<` `>=` `<=` `=<`) reads the SAME ground and only differs in
 * what it does with it (§4.2).
 */
export const SASS_EQUAL = 'sass-equal';

/**
 * A `.scss` comparison a slash list split (`1/2 == 0.5`). `/` binds tighter than a
 * comparison in Sass and is a list separator here, so it has no reading: it raises.
 */
export const SASS_SLASH_COMPARISON = 'sass-slash';

/**
 * §4.1's last row: the operand pair shares NO common ground (`1px > red`).
 *
 * Distinct from `undefined`, which means "there IS a ground and the pair is not
 * ORDERED on it" (`2px > 1em` outside strict units, two unequal colours, two
 * unequal lists). Equality collapses the two — both are `false` — but relational
 * does not: §4.2 makes it trichotomous over every grounded pair, so a pair with
 * no ground must ERROR rather than answer meaninglessly.
 */
const NO_GROUND = Symbol('no-common-ground');

/** A 3-way comparison outcome: ordered, unordered-on-a-ground, or {@link NO_GROUND}. */
type Compared = -1 | 0 | 1 | undefined | typeof NO_GROUND;

/**
 * 3-way numeric compare, tolerant of CONVERSION error.
 *
 * The tolerance is RELATIVE, not the absolute `Number.EPSILON` this used to
 * apply. `1in` and `2.54cm` are the same length by definition, but both convert
 * through a canonical unit and land on `96` and `96.00000000000001` — a gap of
 * 1.4e-14, four hundred million times `Number.EPSILON`, so an absolute fuzz
 * called them unequal. That is O-TRUTH-3: lessc 4.6.3's `false` for
 * `1in = 2.54cm` is a conversion-precision bug, not a dialect choice. `1e-10`
 * is the same tolerance the numeric emit path trims at, so a pair that prints
 * identically compares equal.
 */
const COMPARE_TOLERANCE = 1e-10;
const numericCompare = (a: number, b: number): -1 | 0 | 1 => {
  if (a === b) {
    return 0;
  }
  const scale = Math.max(Math.abs(a), Math.abs(b), 1);
  return Math.abs(a - b) <= COMPARE_TOLERANCE * scale ? 0 : a > b ? 1 : -1;
};

/**
 * Dimension ⊕ Dimension comparison, unit-reconciling (stock Less 4.x
 * `Dimension.compare`, verified vs less@4.6.3):
 *  - either side unitless → compare raw numbers,
 *  - both have units → `unify` each to its group's canonical unit; equal canonical
 *    units compare numerically, incompatible/non-convertible units are INCOMPARABLE.
 * `%` is a REGULAR unit (NOT normalized to /100 — less@4.6.3: `50% = 0.5` is false,
 * `50% = 50` is true).
 *
 * Under `unitMode: 'strict'` an unreconcilable pair THROWS rather than reporting
 * incomparable. Less 4.x — and jess before this — returned incomparable in every
 * mode, so `strictUnits` made `1px + 3em` a hard error while `2px > 1em` stayed a
 * silent `false`: the same operand pair, the same defect, two answers, and the
 * author cannot tell "not greater" from "never comparable". Arithmetic already
 * raises here (`dimensionOperate`); this is comparison catching up. Equality
 * never passes the mode ({@link orderUnitMode}): `1em = 1px` is `false`.
 */
function dimensionCompare(
  a: Dimension,
  b: Dimension,
  unitMode: UnitMode | undefined,
  measure: Measure | undefined
): -1 | 0 | 1 | undefined {
  /*
   * A unitless operand is a WILDCARD on numeric ground (§4.1): it compares on
   * raw magnitude against any unit. That is the whole of what makes `=` loose,
   * and it is unconditional now — the unit distinction is not retained by an
   * ambient mode but DECLINED by the operator, in `sameType`, which `==` and the
   * numeric arm of {@link SASS_EQUAL} apply on top of this ground. It is decided
   * before either side is measured, so the common guard (`@i > 0`) allocates
   * nothing.
   */
  if (isUnitless(a) || isUnitless(b) || measure === undefined) {
    return numericCompare(a.number, b.number);
  }
  const au = measure(a);
  const bu = measure(b);
  if (au.unit !== bu.unit) {
    if (unitMode === 'strict') {
      throw incompatibleUnits(a, b);
    }
    return undefined;
  }
  return numericCompare(au.number, bu.number);
}

/**
 * A unitless number: no unit, and no unit multiset. A compound value whose
 * units all cancelled (`6px / 2px`) is one; a unit product (`2px * 3px`) is not,
 * even when it carries no display unit.
 */
const isUnitless = (d: Dimension): boolean =>
  !d.unit && !d.numerator?.length && !d.denominator?.length;

/**
 * A dimension on numeric ground: its magnitude and the unit it is measured in.
 * A plain dimension (the hot case) is one {@link unify} call to its group's
 * canonical unit. A compound operand (an arithmetic result carrying a unit
 * multiset with more than one numerator or any denominator, `2px * 3px`,
 * `1 / 2px`) is measured in its whole multiset, the identity `+`/`-` require
 * of it ({@link unitMultisetKey}, ledger V18).
 *
 * The display `unit` is NOT the unit of a compound operand — it is only how
 * less.js spells one (the backup unit, else the first denominator), so
 * comparing on it equated `px*px` and `1/px` with `px`.
 */
export function numericGround(d: Dimension): { number: number; unit: string } {
  const numerator = d.numerator;
  const denominator = d.denominator;
  if (numerator === undefined || (numerator.length <= 1 && !denominator?.length)) {
    return unify(d.number, numerator?.[0] ?? d.unit);
  }
  return { number: d.number, unit: unitMultisetKey(numerator, denominator ?? []) };
}

/** {@link numericGround}, which a browser page comparing with a unitless number leaves out, with the unit tables. */
type Measure = typeof numericGround;

/** 3-way compare over primitives (`<`/`>` are lexical on strings); `!=` → undefined. */
const primCompare = (a: string | number, b: string | number): -1 | 0 | 1 | undefined =>
  a < b ? -1 : a === b ? 0 : a > b ? 1 : undefined;

/**
 * An operand's SPELLING — what it is on §4.1's string ground.
 *
 * A quoted string spells its CONTENTS, quote characters excluded, escaped or
 * not. "A value equals its own spelling" is the whole quoted rule, and it is
 * what makes `1px = "1px"`, `1 = "1"` and `a = "a"` all true for one reason.
 * This used to keep the quotes on an unescaped string, which is what made Less
 * text-strict; dropping them is §5.2's real `.less` output shift (false → true),
 * taken deliberately so that one set of semantics holds across the dialects.
 */
function toCssStr(v: Value): string {
  return v.type === 'Quoted' ? v.value : v.raw;
}

/**
 * The colour an operand IS, or `undefined` — a `Color` value, or a `Keyword`
 * that spells a CSS colour name (`black`, `transparent`).
 *
 * §4.1's "both colours" ground has to reach a NAMED colour, because a bare
 * `black` materializes as a `Keyword`: without this, `black = #000000` compares
 * two structural kinds, finds no ground, and answers false against the table.
 */
function asColor(v: Value): { rgb: readonly number[]; alpha: number } | undefined {
  if (v.type === 'Color') {
    return v;
  }
  return v.type === 'Keyword' ? namedColor(v.value) : undefined;
}

/** Colour ground: rgb + alpha equality, never an order (§4.1 / §4.2). */
export const colorCompare = (a: NonNullable<ReturnType<typeof asColor>>, b: NonNullable<ReturnType<typeof asColor>>): 0 | undefined =>
  a.rgb[0] === b.rgb[0] && a.rgb[1] === b.rgb[1] && a.rgb[2] === b.rgb[2] && a.alpha === b.alpha ? 0 : undefined;

/** Whether an operand other than a number compares by its type's own rule. */
function hasCompare(v: Value): boolean {
  return v.type === 'Color' || v.type === 'Quoted';
}

/** A single operand's OWN `.compare(other)` (less.js per-type methods). */
function selfCompare(a: Value, b: Value): Compared {
  switch (a.type) {
    case 'Color': {
      /*
       * COLOUR ground (§4.1 row 3): rgb + alpha equality only, never an order.
       * The other side may spell its colour as a NAME (`black == #000000`); a
       * non-colour operand shares no ground at all.
       */
      const other = asColor(b);
      return other === undefined ? noGround() : colorCompare(a, other);
    }
    case 'Quoted':
      /*
       * STRING ground (§4.1 row 2), ORDERED, not equality-only: both operands
       * compare on their own SPELLING, so `>` finds the same ground `=` does.
       * A quoted operand spells its contents, which is why this is one branch
       * now rather than a quoted-pair special case plus a fallback.
       */
      return primCompare(toCssStr(a), toCssStr(b));
    default:
      return undefined;
  }
}

const negate = (c: Compared): Compared => {
  if (c === undefined || c === NO_GROUND) {
    return c;
  }
  return c === -1 ? 1 : c === 1 ? -1 : 0;
};

/**
 * Kinds that are never the no-ground half of a cross-kind pair.
 *
 * §4.1 fixes the ground on the PAIR, never on the operator, so this predicate is
 * the whole of what relational and equality disagree about: they read the same
 * ground and only differ in what they do with it.
 *
 *  - `Any` is opaque UNQUOTED bytes — `e("4")`, and `~"4"`, which
 *    `serialize.ts` now lowers here rather than to a `Keyword`. §4.1's row 2 is
 *    "either side quoted → string ground: compare the other operand's OWN
 *    spelling", and that is what `toCssStr` yields for it. So `3 = ~"3"` is true
 *    AND `5 > ~"4"` is true, from ONE ground.
 * A `Keyword` is deliberately NOT here. It is a bare identifier, not a string:
 * §4.1's last row gives `1px > red` and `1 < true` no ground at all, which is
 * §4.2's error row. That is the ONE distinction lost when `~"4"` lowered to a
 * `Keyword` — it made an unquoted string and an identifier the same operand.
 */
const noGround = (): Compared => NO_GROUND;

/**
 * `null`'s NUMERIC ground (§4.1 row 4): against a number, `null` compares AS `0`.
 * A frozen operand rather than a fresh `makeDimension(0)` per comparison, and a
 * real `Dimension` rather than a bare `0` so the pair goes through
 * {@link dimensionCompare} and inherits its unit rules unchanged — `null = 0` is
 * true, and `null = 0px` answers whatever `1 = 1px` answers.
 */
const NULL_AS_ZERO: Dimension = new DimensionValueNode(0, '', '0');

/**
 * Any operand against a number, which the PAIR's ground decides (§4.1): another
 * number numerically; `null` as {@link NULL_AS_ZERO}; a string, quoted or not,
 * by spelling; anything else shares no ground with one.
 *
 * A page whose `if()` compares an exposed variable with a number bundles this
 * and not {@link compareNodes} ({@link compareNumber}).
 */
function compareToNumber(a: Value, b: Dimension, unitMode: UnitMode | undefined, measure: Measure | undefined): Compared {
  switch (a.type) {
    case 'Dimension': return dimensionCompare(a, b, unitMode, measure);
    case 'Null': return dimensionCompare(NULL_AS_ZERO, b, unitMode, measure);
    case 'Any':
    case 'Quoted': return primCompare(toCssStr(a), b.raw);
    default: return NO_GROUND;
  }
}

/**
 * Faithful port of less.js `Node.compare(a, b)` over materialized operands,
 * neither a number ({@link compareToNumber}):
 *  - a typed operand's own `.compare` wins UNLESS the other side is a quoted
 *    string (then a symmetric `toCSS` comparison is forced for stable results),
 *  - differing structural kinds share NO GROUND (§4.1's last row),
 *  - same-kind scalars compare LEXICOGRAPHICALLY on their own spelling; lists
 *    compare element-wise (same separator, length, and recursively-equal items).
 */
function compareNodes(
  a: Value,
  b: Value,
  unitMode: UnitMode | undefined,
  sassEquality = false
): Compared {
  /* `null` is a number's zero, and has no ground with anything else but itself: `null = false` is false. */
  if (a.type === 'Null' || b.type === 'Null') {
    return a.type === b.type ? 0 : NO_GROUND;
  }

  /*
   * STRING GROUND (§4.1 row 2), taken by the PAIR before any typed dispatch: an
   * opaque unquoted operand (`e("4")`, `~"4"`) against anything compares each
   * side's OWN spelling, LEXICOGRAPHICALLY.
   *
   * This replaces an equality-only byte shortcut that answered `3 = ~"3"` true
   * while leaving `5 > ~"4"` groundless. That made the ground depend on the
   * OPERATOR, which §4.1 forbids — the pair picks the ground once, and equality
   * then asks "is it 0" while relational reads the order off the same answer.
   */
  if (a.type === 'Any' || b.type === 'Any') {
    return primCompare(toCssStr(a), toCssStr(b));
  }
  if (hasCompare(a) && b.type !== 'Quoted') {
    return selfCompare(a, b);
  }
  if (hasCompare(b)) {
    return negate(selfCompare(b, a));
  }
  if (a.type !== b.type) {
    return noGround();
  }
  if (a.type === 'Collection' && b.type === 'Collection') {
    /*
     * Two maps are equal when they hold the same key→value pairs. Order is NOT
     * part of map identity (Sass: `(a: 1, b: 2) == (b: 2, a: 1)`), even though the
     * entries stay ordered for iteration and emit — so this cannot be the default
     * `bytes` equality, which would call those two unequal.
     */
    if (a.entries.length !== b.entries.length) {
      return undefined;
    }
    if (a.entries.length === 0) {
      return 0;
    }

    /* Authored-order equality is overwhelmingly the common case. Prove it
     * without allocating the matching graph; only a permutation or a loose,
     * non-transitive pairing pays for the one-to-one fallback below. */
    let aligned = true;
    for (let index = 0; index < a.entries.length; index += 1) {
      const left = a.entries[index]!;
      const right = b.entries[index]!;
      if (compareGroups(left.key, right.key, unitMode, sassEquality) !== 0
        || compareGroups(left.value, right.value, unitMode, sassEquality) !== 0) {
        aligned = false;
        break;
      }
    }
    if (aligned) {
      return 0;
    }

    /* Pair entries one-to-one. A plain `.find` lets two left entries consume the
     * same right entry when loose key equality is non-transitive, making map
     * equality directed and allowing unequal duplicate-pair sets to compare
     * equal. Augmenting paths give the entry pairs their actual multiset
     * semantics without making authored order significant. */
    const rightToLeft = new Int32Array(b.entries.length);
    rightToLeft.fill(-1);
    const seen = new Uint32Array(b.entries.length);
    const assign = (leftIndex: number, pass: number): boolean => {
      const entry = a.entries[leftIndex]!;
      for (let rightIndex = 0; rightIndex < b.entries.length; rightIndex += 1) {
        if (seen[rightIndex] === pass) {
          continue;
        }
        const candidate = b.entries[rightIndex]!;
        if (compareGroups(candidate.key, entry.key, unitMode, sassEquality) !== 0
          || compareGroups(candidate.value, entry.value, unitMode, sassEquality) !== 0) {
          continue;
        }
        seen[rightIndex] = pass;
        const previous = rightToLeft[rightIndex]!;
        if (previous < 0 || assign(previous, pass)) {
          rightToLeft[rightIndex] = leftIndex;
          return true;
        }
      }
      return false;
    };
    for (let leftIndex = 0; leftIndex < a.entries.length; leftIndex += 1) {
      if (!assign(leftIndex, leftIndex + 1)) {
        return undefined;
      }
    }
    return 0;
  }
  if (a.type === 'List' && b.type === 'List') {
    if (a.sep !== b.sep || a.value.length !== b.value.length) {
      return undefined;
    }
    for (let i = 0; i < a.value.length; i++) {
      if (compareGroups(a.value[i]!, b.value[i]!, unitMode, sassEquality) !== 0) {
        return undefined;
      }
    }
    return 0;
  }

  /*
   * STRING GROUND (§4.1): two operands of the same kind compare on their own
   * spellings, LEXICOGRAPHICALLY — not by byte equality alone. This is §4.2's
   * amendment: `b > a` is true and `a > b` false, where Less 4.6.3 answers false
   * to BOTH and leaves the author unable to tell "not greater" from "never
   * comparable". Equality is unaffected — `c === 0` is still exactly byte
   * equality.
   */
  return primCompare(a.raw, b.raw);
}

function compareGroups(
  a: ValueGroup,
  b: ValueGroup,
  unitMode: UnitMode | undefined,
  sassEquality = false
): Compared {
  if (isValueGroupArray(a) || isValueGroupArray(b)) {
    if (!isValueGroupArray(a) || !isValueGroupArray(b) || a.length !== b.length) {
      return undefined;
    }
    for (let index = 0; index < a.length; index += 1) {
      if (compareGroups(a[index]!, b[index]!, unitMode, sassEquality) !== 0) {
        return undefined;
      }
    }
    return 0;
  }
  const compared = b.type === 'Dimension'
    ? compareToNumber(a, b, unitMode, numericGround)
    : a.type === 'Dimension'
      ? negate(compareToNumber(b, a, unitMode, numericGround))
      : compareNodes(a, b, unitMode, sassEquality);
  return sassEquality && compared === 0 && isNumericPair(a, b) && !sameType(a, b)
    ? undefined
    : compared;
}

/** The recursive equality used specifically for members of a Sass Collection. */
export const sassCollectionMemberEqual = (left: ValueGroup, right: ValueGroup): boolean =>
  compareGroups(left, right, undefined, true) === 0;

/**
 * Whether two operands share a TYPE, for `.jess`'s `==` (OPERATIONS.md §4.1:
 * "`=` compares on the common ground. `==` additionally requires the SAME TYPE").
 *
 * For dimensions the type is the unit GROUP, not the unit: `1in == 2.54cm` is
 * true because both are lengths and the ground converts, while `1 == 1px` is
 * false because unitless is its own type — it is the wildcard that makes `=`
 * loose, and `==` is exactly the operator that declines the wildcard. `2 == 2%`
 * is false for the same reason. Every other operand pair is same-type iff its
 * discriminants match.
 */
function sameType(a: ValueGroup, b: ValueGroup): boolean {
  if (isValueGroupArray(a) || isValueGroupArray(b)) {
    return isValueGroupArray(a) && isValueGroupArray(b)
      && a.length === b.length
      && a.every((item, index) => sameType(item, b[index]!));
  }
  if (a.type !== b.type) {
    /*
     * A COLOUR is a colour however it is spelled. `black == #000000` is the
     * colour ground's type-equal row: the pair already compares as colours
     * under `=`, and `==` declines COERCIONS, not spellings — a named colour
     * and a hex colour are one type, so nothing is being coerced here.
     */
    return asColor(a) !== undefined && asColor(b) !== undefined;
  }
  return a.type !== 'Dimension' || b.type !== 'Dimension' || sameNumberType(a, b, numericGround);
}

/** {@link sameType} of two numbers; `measure` as for {@link compareNumber}. */
const sameNumberType = (a: Dimension, b: Dimension, measure: Measure | undefined): boolean =>
  isUnitless(a) || isUnitless(b) || measure === undefined
    ? isUnitless(a) && isUnitless(b)
    : measure(a).unit === measure(b).unit;

/** Whether BOTH operands are numbers — the type {@link SASS_EQUAL} dispatches on. */
const isNumericPair = (a: ValueGroup, b: ValueGroup): boolean =>
  !isValueGroupArray(a) && !isValueGroupArray(b) && a.type === 'Dimension' && b.type === 'Dimension';

function pushNumericCandidateKeys(into: string[], path: number, number: number, unit: string): void {
  if (!Number.isFinite(number)) {
    into.push(`${path}:number:${unit}:${String(number)}`);
    return;
  }
  const exponent = Math.floor(Math.log10(Math.max(Math.abs(number), 1)));
  for (let scale = exponent - 1; scale <= exponent + 1; scale += 1) {
    const width = COMPARE_TOLERANCE * 10 ** (scale + 1);
    const bucket = Math.floor(number / width);
    into.push(
      `${path}:number:${unit}:${scale}:${bucket - 1}`,
      `${path}:number:${unit}:${scale}:${bucket}`,
      `${path}:number:${unit}:${scale}:${bucket + 1}`
    );
  }
}

function pushScalarSassEqualityCandidateKeys(
  into: string[],
  value: Value,
  type: Value['type'],
  path: number
): void {
  into.push(`${path}:spelling:${type === 'Quoted' && 'quote' in value ? value.value : value.raw}`);
  if (type === 'Dimension' && 'number' in value && 'unit' in value) {
    if (isUnitless(value)) {
      pushNumericCandidateKeys(into, path, value.number, '<unitless>');
    } else {
      const ground = numericGround(value);
      pushNumericCandidateKeys(into, path, ground.number, ground.unit);
    }
    if (Math.abs(value.number) <= COMPARE_TOLERANCE) {
      into.push(`${path}:null-zero`);
    }
  } else if (type === 'Null') {
    into.push(`${path}:null-zero`);
  } else if (type === 'Color' && 'rgb' in value) {
    into.push(`${path}:color:${value.rgb[0]}:${value.rgb[1]}:${value.rgb[2]}:${value.alpha}`);
  } else if (type === 'Keyword' && 'value' in value && typeof value.value === 'string') {
    const color = namedColor(value.value);
    if (color !== undefined) {
      into.push(`${path}:color:${color.rgb[0]}:${color.rgb[1]}:${color.rgb[2]}:${color.alpha}`);
    }
  }
}

const CANDIDATE_PATH_ROOT = 0x811c9dc5;
const ARRAY_PATH = 0x61727261;
const LIST_PATH = 0x6c697374;
const COLLECTION_KEY_PATH = 0x6b657900;
const COLLECTION_VALUE_PATH = 0x76616c00;

/** A bounded-size structural address. Collisions only add exact-compare work. */
function candidatePath(parent: number, kind: number, index: number): number {
  let path = Math.imul(parent ^ kind, 0x01000193);
  path = Math.imul(path ^ index, 0x01000193);
  return path >>> 0;
}

/**
 * Conservative candidate constraints for {@link SASS_EQUAL}. Each `groupEnds`
 * item is an exclusive signature end; strings within a group are alternatives.
 * `fallbackSignatures` contains whole-structure spelling routes. An index scans
 * those in addition to a chosen structural group, because a List/Collection at
 * any nesting level can instead compare on string ground with Quoted/Any.
 *
 * Structural groups include their children instead of putting every same-shape
 * value in one bucket. That keeps unique arrays/lists/maps linear without
 * turning this index into a second equality implementation; {@link compare}
 * remains the final authority for every candidate.
 */
function writeSassEqualityCandidatePlanAt(
  value: ValueGroup,
  signatures: string[],
  groupEnds: number[],
  fallbackSignatures: string[],
  path: number
): void {
  if (isValueGroupArray(value)) {
    signatures.push(`${path}:array:${value.length}`);
    groupEnds.push(signatures.length);
    for (let index = 0; index < value.length; index += 1) {
      writeSassEqualityCandidatePlanAt(
        value[index]!,
        signatures,
        groupEnds,
        fallbackSignatures,
        candidatePath(path, ARRAY_PATH, index)
      );
    }
    return;
  }
  const type = value.type;
  if (type === 'List') {
    /* The fallback keeps string-ground equality reachable when a nested List
     * is compared with Quoted/Any. It stays outside the structural group:
     * reordered/loosely-equal structures need not have identical bytes. */
    signatures.push(`${path}:list:${value.sep}:${value.value.length}`);
    groupEnds.push(signatures.length);
    fallbackSignatures.push(`${path}:spelling:${value.raw}`);
    for (let index = 0; index < value.value.length; index += 1) {
      writeSassEqualityCandidatePlanAt(
        value.value[index]!,
        signatures,
        groupEnds,
        fallbackSignatures,
        candidatePath(path, LIST_PATH, index)
      );
    }
    return;
  }
  if (type === 'Collection') {
    signatures.push(`${path}:collection:${value.entries.length}`);
    groupEnds.push(signatures.length);
    fallbackSignatures.push(`${path}:spelling:${value.raw}`);
    for (const entry of value.entries) {
      /* Collection equality is order-insensitive, so member constraints cannot
       * encode authored position. Exact comparison resolves any bucket ties. */
      writeSassEqualityCandidatePlanAt(
        entry.key,
        signatures,
        groupEnds,
        fallbackSignatures,
        candidatePath(path, COLLECTION_KEY_PATH, 0)
      );
      writeSassEqualityCandidatePlanAt(
        entry.value,
        signatures,
        groupEnds,
        fallbackSignatures,
        candidatePath(path, COLLECTION_VALUE_PATH, 0)
      );
    }
    return;
  }
  pushScalarSassEqualityCandidateKeys(signatures, value, type, path);
  groupEnds.push(signatures.length);
}

export function writeSassEqualityCandidatePlan(
  value: ValueGroup,
  signatures: string[],
  groupEnds: number[],
  fallbackSignatures: string[]
): void {
  writeSassEqualityCandidatePlanAt(
    value,
    signatures,
    groupEnds,
    fallbackSignatures,
    CANDIDATE_PATH_ROOT
  );
}

/**
 * A 3-way ORDER over two operands, on §4.1's ground — the ordering primitive
 * every in-repo consumer that needs `<`/`=`/`>` rather than a boolean shares
 * (`fns/`'s Sass `min`/`max` folds with it). THROWS when the pair has no ground
 * or no order on the one it has, because a fold cannot represent "unordered".
 */
export function compareOrder(left: ValueGroup, right: ValueGroup, unitMode?: UnitMode): -1 | 0 | 1 {
  const c = compareGroups(left, right, unitMode);
  if (c === undefined || c === NO_GROUND) {
    throw new IncomparableOperandsError(
      `Incomparable operands. '${groupBytes(left)}' and '${groupBytes(right)}' share no common ground, so they cannot be ordered.`
    );
  }
  return c;
}

/**
 * The order `.scss` value comparison (`sass<`, …) answers from: Sass orders numbers
 * only, on units that convert, and anything else raises rather than answering a
 * boolean (§4.2's lexicographic order is not Sass's).
 */
function sassOrder(c: Compared, left: ValueGroup, right: ValueGroup): -1 | 0 | 1 {
  if (c === undefined || c === NO_GROUND || !isNumericPair(left, right)) {
    throw new IncomparableOperandsError(
      `Incomparable operands. '${groupBytes(left)}' and '${groupBytes(right)}' are not numbers on convertible units, so they cannot be ordered.`
    );
  }
  return c;
}

/**
 * The ANSWER table over a settled {@link Compared} — the one definition of what
 * each operator makes of the ground, read by both {@link compare} and
 * {@link compareMatch} so the two positions cannot drift.
 *
 * {@link NO_GROUND} needs no arm: every operator here asks the outcome to be a
 * specific number, and the symbol is none of them, so a groundless pair answers
 * `false` throughout. That is the WHOLE answer for a match test; an assertion
 * adds a raise on top of it, and adds it before arriving here.
 */
function answer(op: string, c: Compared, left: ValueGroup, right: ValueGroup): boolean {
  switch (op) {
    /*
     * The Sass-equality PRIMITIVE (§5.1), which `.scss` lowers `==` to. It
     * DISPATCHES on operand type rather than reading a mode: unit-strict on a
     * numeric pair (`1 == 1px` is false), loose on everything else (`a == "a"`
     * is true). Neither `=` nor `==` reproduces that alone, and the operand
     * types are not known until here, so this is the one comparison a front end
     * cannot resolve by substituting an operator.
     */
    case SASS_EQUAL:
      return c === 0 && (isNumericPair(left, right) ? sameType(left, right) : true);

    /*
     * `.jess`'s type-equal operator (OPERATIONS.md §4). It is `=` plus a type
     * check rather than a separate comparison: the pair still picks its common
     * ground and compares there once, and `==` only declines the coercions that
     * ground allows. `!=` is deliberately NOT added — `not(…)` covers negation
     * and the pair is redundant (§4.4.3).
     */
    case '==': return c === 0 && sameType(left, right);

    case 'sass>': return sassOrder(c, left, right) === 1;
    case 'sass<': return sassOrder(c, left, right) === -1;
    case 'sass>=': return sassOrder(c, left, right) !== -1;
    case 'sass<=': return sassOrder(c, left, right) !== 1;
    case SASS_SLASH_COMPARISON:
      throw new IncomparableOperandsError(
        `'${groupBytes(left)}' and '${groupBytes(right)}' are a '/' list with a comparison in it. Parenthesize the division: (a / b) == c.`
      );
  }
  return ordered(op, c);
}

/** What the plain operators make of a settled {@link Compared}. */
function ordered(op: string, c: Compared): boolean {
  switch (op) {
    case '=': return c === 0;
    case '>': return c === 1;
    case '<': return c === -1;
    case '>=': return c === 0 || c === 1;
    case '<=':
    case '=<': return c === 0 || c === -1;
  }
  return false;
}

/**
 * The `unitMode` a comparison hands {@link dimensionCompare}. EQUALITY NEVER
 * RAISES (§4.1): two units that do not reconcile are simply not equal, under
 * `strict` too — the meaning `strict` keeps from Less 4.x `strictUnits` and
 * dart-sass, which both answer `1em == 1px` with `false`. Only an ORDER over
 * them has no answer, so only a relational operator takes the mode, and
 * `strict` raises there (§4.2; dart-sass errors on `1em < 1px` too).
 */
const orderUnitMode = (op: string, unitMode: UnitMode | undefined): UnitMode | undefined =>
  op === '=' || op === '==' || op === SASS_EQUAL ? undefined : unitMode;

/**
 * Comparison in VALUE position (`if(@a > 0, …)`, `$(…)`) on typed operands,
 * faithful to less.js `Node.compare` (see {@link compareNodes}): dimensions
 * reconcile units, quoted strings compare lexically, colors/lists by structural
 * equality, and same-kind operands lexicographically on their own spelling
 * (§4.2's trichotomy).
 *
 * A pair that HAS a ground but no order on it is `false` for every operator. A
 * pair with NO ground is `false` for equality and an ERROR for relational: the
 * author asked which of two values is greater and there is no answer, so
 * answering `false` in both directions would be a lie (§4.2).
 */
export function compare(
  op: string,
  left: ValueGroup,
  right: ValueGroup,
  unitMode?: UnitMode
): boolean {
  const a = besideNumber(op, left, right);
  const b = besideNumber(op, right, left);
  return answer(op, grounded(op, compareGroups(a, b, orderUnitMode(op, unitMode), op === SASS_EQUAL), a, b), a, b);
}

/** `v` compared with `other`: text from JSON or a script that spells a number is that number beside one. A type-equal comparison, `==`, never reads it so, nor is a list's item read. */
function besideNumber(op: string, v: ValueGroup, other: ValueGroup): ValueGroup {
  return op !== '==' && op !== SASS_EQUAL && !isValueGroupArray(v) && !isValueGroupArray(other) && v.type === 'Keyword' && other.type === 'Dimension' ? coerceNumberWord(v) : v;
}

/**
 * `c`, unless the pair has no ground and `op` orders. RELATIONAL is
 * trichotomous (§4.2), so a groundless pair raises rather than answering
 * meaninglessly, the one place relational and equality part company. Equality
 * falls through to {@link answer}'s plain `false`.
 */
function grounded(op: string, c: Compared, left: ValueGroup, right: ValueGroup): Compared {
  if (c === NO_GROUND) {
    switch (op) {
      case '>':
      case '<':
      case '>=':
      case '<=':
      case '=<':
        throw new IncomparableOperandsError(
          `Incomparable operands. '${groupBytes(left)}' and '${groupBytes(right)}' share no common ground, so '${op}' has no answer.`
        );
    }
  }
  return c;
}

/**
 * {@link compare} with a number on the right, for `=` and the relational
 * operators: what a page runs for an `if()` over an exposed variable that
 * compares it with one (exposed-test.ts). `measure` is {@link numericGround}, or
 * undefined when `right` is unitless, which compares on magnitude alone.
 */
export function compareNumber(op: string, left: ValueGroup, right: Dimension, measure?: Measure): boolean {
  return ordered(op, grounded(op, isValueGroupArray(left) ? undefined : compareToNumber(left, right, undefined, measure), left, right));
}

/**
 * Comparison in GUARD position (`when ( … )`) — §4.2a. Identical to
 * {@link compare} on every pair that has a ground; a pair with NO ground is
 * simply `false`, for relational as well as equality.
 *
 * A guard is not an assertion, it is a MATCH TEST: `.m(@a, @b) when (@a < @b)`
 * asks whether this definition applies to these arguments, and a pair that
 * cannot be ordered is an answer to that question — no — not a failure to
 * answer it. Raising there would turn a non-match into a hard compile stop, so
 * one unrelated candidate in an overload set could fail a stylesheet that never
 * selects it.
 *
 * Which of the two a comparison gets is fixed at PARSE time by the `g` its
 * front end lowers to (`'match'` vs `'cmp'`), never by a mode this function or
 * its callers read.
 */
export function compareMatch(
  op: string,
  left: ValueGroup,
  right: ValueGroup,
  unitMode?: UnitMode
): boolean {
  const a = besideNumber(op, left, right);
  const b = besideNumber(op, right, left);
  return answer(op, compareGroups(a, b, orderUnitMode(op, unitMode), op === SASS_EQUAL), a, b);
}

/** {@link compareNumber} for `==`, which declines a coercion ({@link sameType}). */
export const equalNumber = (left: ValueGroup, right: Dimension, measure?: Measure): boolean =>
  !isValueGroupArray(left) && left.type === 'Dimension' && compareNumber('=', left, right, measure) && sameNumberType(left, right, measure);

/** An operand's authored spelling, for the incomparable-operands message. */
function groupBytes(v: ValueGroup): string {
  return isValueGroupArray(v) ? v.map(groupBytes).join(' ') : v.raw;
}

/**
 * The Less type predicates, which ask what a value is (`isruleset` is answered
 * from the binding, not here). `isdefined` asks whether a name is bound, not
 * what it holds, so it is not one.
 */
export const TYPE_PREDICATES: ReadonlySet<string> = new Set([
  'iscolor', 'isnumber', 'isstring', 'iskeyword', 'isurl', 'ispixel', 'ispercentage', 'isem', 'isunit', 'isruleset'
]);

/*
 * Each predicate on its own, so a page whose `if()` asks one bundles that one.
 *
 * NamedColor→Keyword convergence: a keyword that spells a CSS colour IS a
 * colour at a point of use (guard predicate), so `iscolor(red)` is true and
 * `iskeyword(red)` is false — matching pre-convergence Less, where `red` was
 * a `Color` node. `asColor` already folds the named-colour table.
 */
export const isColor = (a: Value): boolean => asColor(a) !== undefined || (a.type === 'FunctionCall' && a.computed && a.result === 'color');
export const isNumber = (a: Value): boolean => a.type === 'Dimension' || (a.type === 'FunctionCall' && a.computed && a.result === 'numeric');
export const isString = (a: Value): boolean => a.type === 'Quoted';
export const isKeyword = (a: Value): boolean => (a.type === 'FunctionCall' && !(a.computed && a.result !== null)) || (a.type === 'Keyword' && asColor(a) === undefined);
export const hasUnit = (a: Value, unit?: string): boolean => a.type === 'Dimension' && a.unit === unit;

/**
 * Guard type-predicate (`iscolor(@a)` / `isnumber(@a)` / …) evaluated directly by
 * kind. Covers the foundation's predicate set; predicates that key off legacy
 * machinery are out of foundation scope (return `false`).
 */
export function typeCheck(name: string, args: readonly Value[]): boolean {
  const a = args[0];
  if (a === undefined) {
    return false;
  }
  switch (name.toLowerCase()) {
    case 'iscolor': return isColor(a);
    case 'isnumber': return isNumber(a);
    case 'isstring': return isString(a);
    case 'iskeyword': return isKeyword(a);
    case 'isurl': return a.type === 'Url';
    case 'ispixel': return hasUnit(a, 'px');
    case 'ispercentage': return hasUnit(a, '%');
    case 'isem': return hasUnit(a, 'em');
    case 'isunit': return hasUnit(a, args[1] === undefined ? '' : toCssStr(args[1]));
    default: return false;
  }
}
