/**
 * SYNCHRONOUS value arithmetic for the value domain: dimension/color math and the
 * binary `operate`. Dimension math is a port of less.js `Dimension.operate`
 * — cross-unit `*`/`/` compose + cancel the numerator/denominator multiset, `+`/`-`
 * unify a compatible RHS, keeping the LHS unit — under the `unitMode` ladder
 * (V18): what `strict` rejects, `preserve` spells back and `loose` folds. The
 * `operate` seam adds the calc-splice + unoperable-keyword preserve guards, plus
 * a preserve-mode `calc()` fallback for a color-op clash.
 * Guard comparison / type-predicates live in `value-guards.ts`.
 *
 * HARD MODULE BOUNDARY: imports only the value domain, the factory, and the shared
 * units table.
 */
import { ratioOf } from '@jesscss/patch-css';
import { addExact, modExact, mulExact, subExact } from './decimal.js';
import { DimensionValueNode } from './node-ctors.js';
import { DEFAULT_MODES, DivisionByZeroError, EmptyOperandError, InvalidOperandError, NoCssForm, UnitArithmeticError, UnoperableOperandError, emitValue, incompatibleUnits, isLiteral, isValueGroupArray, unitName, writtenText, type Any, type Arithmetic, type Color, type Dimension, type EvalModes, type EvalValue, type FunctionCall, type Keyword, type Quoted, type ValueGroup, type Value, type ValueEvaluator } from './value-eval.js';
import { isMathFunctionName } from './math-functions.js';
import type { Operation } from './nodes.js';
import { copyValueLayout } from './provenance.js';
import { compressDimensionBytes } from './compress.js';
import { escapeStringQuote, stringQuoteFor } from './css-syntax.js';
import { colorWith } from './color-operate.js';
import { copyNode, makeAny, makeArithmetic, makeCalc, makeCompoundDimension, makeComputedCall, makeDimension, makeGroupedKeyword, makeKeyword, makeList, makeQuoted, makeSpelledDimension, withFields } from './value-factory.js';
import { coerceNamedColorKeyword, coerceNumberWord } from './literal-tag.js';
import { convertValue, convertible, foldUnit, unitMultisetKey } from './value-units.js';

/* --------------------------------------------------------- arithmetic */

/*
 * Re-exported, not defined here: comparison raises the same error for the same
 * defect (`2px > 1em`), and `value-guards.ts`'s module boundary does not admit
 * this module. The class lives in the value domain both import. See its JSDoc.
 */
export { UnitArithmeticError } from './value-eval.js';

/**
 * Scalar arithmetic for dimension operands — the one choke point for `+ - * / %`
 * in the AST-v2 engine. `+ - * %` run in exact base 10 and `/` stays on float,
 * by ledger V6; {@link addExact} says why.
 */
function calculate(a: number, op: string, b: number): number {
  switch (op) {
    case '+': return addExact(a, b);
    case '-': return subExact(a, b);
    case '*': return mulExact(a, b);
    case '/': return a / b;
    case '%': return modExact(a, b);
  }
  throw new TypeError(`Unknown operator ${op}`);
}

/* ---------------------------------------------------------- color math */

/** Colour arithmetic ({@link colorWith}) of `op`. */
const colorOperate = (a: Color | Dimension, b: Color | Dimension, op: string): Color => colorWith((left, right) => calculate(left, op, right), a, b);

/** A number as compressed output spells it, in kept math (docs/design/CSS-NATIVE-BUILTINS.md §3.5). */
export const spelledCompressed = (v: Value): Value =>
  v.type === 'Dimension' && v.preserved === undefined ? withFields(v, { raw: compressDimensionBytes(v.raw) }) : v;

/* ------------------------------------------------------ unit multiset */

/** A dimension's unit as a numerator/denominator multiset + `backupUnit` (less.js `Unit`). */
interface UnitSet {
  num: string[];
  den: string[];
  backup: string | undefined;
}

/** Read a dimension's unit multiset — the stored compound set, or `[unit]/[]` for a plain unit. */
function unitsOf(d: Dimension): UnitSet {
  if (d.numerator) {
    return { num: d.numerator.slice(), den: (d.denominator ?? []).slice(), backup: d.backupUnit };
  }
  return { num: d.unit ? [d.unit] : [], den: [], backup: d.unit || undefined };
}

/**
 * less.js `Unit.cancel`: remove numerator/denominator units that appear on both
 * sides. A unit cancels its own spelling first, then another spelling of it
 * (`foldUnit`, ledger V37: `10PX / 2px` is `5`), so a surviving unit keeps the
 * spelling it was written in.
 */
function cancel(u: UnitSet): void {
  const counter = new Map<string, number>();
  for (const n of u.num) {
    counter.set(n, (counter.get(n) ?? 0) + 1);
  }
  for (const d of u.den) {
    counter.set(d, (counter.get(d) ?? 0) - 1);
  }
  const num: string[] = [];
  const den: string[] = [];
  for (const [unit, count] of counter) {
    for (let i = 0; i < count; i++) {
      num.push(unit);
    }
    for (let i = 0; i < -count; i++) {
      den.push(unit);
    }
  }
  u.num = num.sort();
  u.den = den.sort();
  if (num.length !== 0 && den.length !== 0) {
    cancelAcross(num, den, sameFoldedUnit);
  }
}

/**
 * Cancel each of `nums` against a unit of `dens` that `match` accepts, removing
 * both; returns the factor the value takes (`in` over `px` is `96`).
 */
function cancelAcross(nums: string[], dens: string[], match: (n: string, d: string) => boolean): number {
  let factor = 1;
  for (let i = 0; i < nums.length;) {
    const n = nums[i]!;
    const j = dens.findIndex(d => match(n, d));
    if (j === -1) {
      i++;
      continue;
    }
    factor *= convertValue(1, n, dens[j]!);
    nums.splice(i, 1);
    dens.splice(j, 1);
  }
  return factor;
}

const sameUnit = (n: string, d: string): boolean => n === d;

const sameFoldedUnit = (n: string, d: string): boolean => foldUnit(n) === foldUnit(d);

/**
 * Dart Sass's unit cancellation: a unit cancels the same unit first, then a
 * different unit of its conversion group (`1px * 1pt / 1px` is `1pt`,
 * `6in / 3px` is `192`).
 */
function cancelConvertible(num: string[], den: string[], incomingNum: string[], incomingDen: string[]): number {
  cancelAcross(num, incomingDen, sameUnit);
  cancelAcross(incomingNum, den, sameUnit);
  return cancelAcross(num, incomingDen, convertible) * cancelAcross(incomingNum, den, convertible);
}

/**
 * Compose `b`'s unit multiset into `a`'s under `*` or `/`, then cancel — the
 * shared half of `*`/`/` unit arithmetic. Returns the factor the value takes.
 *
 * With `sassUnits` (`.scss`, ledger V32: SCSS computation follows Dart Sass) a
 * unit also cancels against a different unit of its conversion group, as
 * Dart Sass's `/` and `*` do (`6in / 3px` → `192`). Elsewhere only the same
 * unit cancels (V18): `6in / 3px` has no CSS unit.
 */
function composeUnits(u: UnitSet, bu: UnitSet, op: string, sassUnits: boolean): number {
  const num = op === '*' ? bu.num.slice() : bu.den.slice();
  const den = op === '*' ? bu.den.slice() : bu.num.slice();
  const factor = sassUnits ? cancelConvertible(u.num, u.den, num, den) : 1;
  u.num = u.num.concat(num);
  u.den = u.den.concat(den);
  cancel(u);
  return factor;
}

/**
 * Whether a composed unit set has a CSS spelling — exactly the set `strict`
 * accepts at `validateFinalUnits` (V18): one numerator and NO denominator
 * (`8cats * 9dogs / 4cats` → `dogs`), or the empty set, a genuine unitless
 * number (`2px / 1px` → `2`). Anything else — a unit PRODUCT (`px·px`, `px·%`),
 * a bare reciprocal (`px⁻¹`), or a surviving RATIO (`4em / 2cm` → `em/cm`) — has
 * no CSS unit at all. Under `preserve` this is the gate for keeping the authored
 * expression, which math that reads the value writes ({@link preservedSpelling}).
 */
function expressible(u: UnitSet): boolean {
  return u.den.length === 0 && u.num.length <= 1;
}

/**
 * less.js `Unit.genCSS` display rule: a singular numerator emits that unit;
 * else the `backupUnit`; else the first denominator; else empty (a pure number).
 * Strict-mode singularity is validated only when the final value is consumed;
 * intermediate compound units must remain available for a later operation to
 * cancel. A fully cancelled result is a unitless number in `preserve` and `strict` even when
 * its intermediate `backupUnit` was authored (`2px / 1px` → `2`, §4 row g2):
 * like units cancelling is the one composition that is honestly expressible, so
 * reaching for the backup there would re-attach a unit the value no longer has.
 * `loose` does re-attach it: it is the Less 4 answer (`2px / 1px` → `2px`), and
 * libraries divide `em` by `em` to get an `em`.
 */
function displayUnit(u: UnitSet, loose: boolean): string {
  if (u.num.length === 1) {
    return u.num[0]!;
  }
  if (u.num.length === 0 && u.den.length === 0 && !loose) {
    return '';
  }
  if (u.backup) {
    return u.backup;
  }
  if (u.den.length) {
    return u.den[0]!;
  }
  return '';
}

/** The number a colour's channel is where `loose` kept the unit it cancelled (`rgba(0, 0, 0, (1px / 2px))` → `0.5`). */
export const withoutCancelledUnit = (v: ValueGroup): ValueGroup =>
  !isValueGroupArray(v) && v.type === 'Dimension' && v.numerator?.length === 0 && v.denominator?.length === 0 ? makeDimension(v.number, '') : v;

/**
 * Validate unit singularity at a final typed-value boundary. Arithmetic keeps
 * compound numerator/denominator facts through the whole operation chain so a
 * later operation can cancel them; only final materialization/emission applies
 * the singularity rule.
 *
 * Every dialect answers to `unitMode` here, `.jess` `$( … )` included: `.jess`
 * differs only in its DEFAULT, which is `strict` (owner 2026-10-06), supplied
 * as the `.jess` plugin's dialect default and overridden by an explicit
 * compile `unitMode`.
 */
export function validateFinalUnits(value: ValueGroup, modes: EvalModes): void {
  if (modes.unitMode !== 'strict') {
    return;
  }
  const bad = findFinalValue(value, hasNoCssUnit);
  if (bad?.type === 'Dimension') {
    throw new UnitArithmeticError(`Multiple units in dimension. Correct the units or use the unit function. Bad unit: ${unitName(bad)}`);
  }
}

/** A unit multiset with no CSS unit: more than one numerator unit, or any denominator (`1px * 2px`, `1 / 2px`). */
export function hasNoCssUnit(value: Value): boolean {
  return value.type === 'Dimension' && ((value.numerator?.length ?? 0) > 1 || (value.denominator?.length ?? 0) > 0);
}

/** A final value CSS cannot spell: {@link hasNoCssUnit}, or an operation `preserve` kept unevaluated ({@link preservedUnitClashes}). */
export function isUnexpressible(value: Value): boolean {
  return hasNoCssUnit(value) || preservedUnitClashes.has(value);
}

/** The units of a value CSS has no unit for: `px * px`, `em / px`, `1 / px`. */
export const unitsWritten = (value: Dimension): string =>
  [value.numerator?.join(' * ') || '1', ...value.denominator ?? []].join(' / ');

/** Whether `value` is a number whose unit CSS does not have, or one computed from it; no other number pays the lookup. */
export const isUnfitNumber = (value: Value): boolean =>
  value.type === 'Dimension' && value.numerator !== undefined && isUnexpressible(value);

/** Whether `value` holds an operation `preserve` kept unevaluated ({@link preservedUnitClashes}). */
export function holdsKeptOperation(value: ValueGroup): boolean {
  return findFinalValue(value, isKeptOperation) !== undefined;
}

/** Whether `value` is an operation `preserve` kept unevaluated; every one is written math, so no other value pays the lookup. */
export const isKeptOperation = (value: Value): boolean =>
  (value.type === 'FunctionCall' || value.type === 'Keyword' || value.type === 'Arithmetic') && preservedUnitClashes.has(value);

/**
 * The first value in `value` — through value groups, list members and blocks —
 * that `test` accepts. The one walk every final-value check uses, so the strict
 * throw and the lenient warning read the same members.
 */
export function findFinalValue(value: ValueGroup, test: (value: Value) => boolean): Value | undefined {
  if (isValueGroupArray(value)) {
    for (const item of value) {
      const found = findFinalValue(item, test);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  }
  if (test(value)) {
    return value;
  }
  if (value.type === 'List') {
    return findFinalValue(value.value, test);
  }
  return value.type === 'Block' ? findFinalValue(value.value, test) : undefined;
}

/**
 * Unit-aware dimension arithmetic (dimension ⊕ dimension) — a port of less.js
 * `Dimension.operate`: `+`/`-` unify the RHS to the LHS unit, `*`/`/` compose the
 * numerator/denominator multiset and cancel. The modes part company only where
 * the units are incompatible (V18): `loose` folds to the LHS unit like 4.x
 * (`4em / 2cm` → `2em`, `1px + 3em` → `4px`); `strict` and `preserve` both
 * REJECT a non-convertible `+`/`-` here — strict as an error, preserve as `null`,
 * which `operate` keeps ({@link keptClash}) — and a non-singular `*`/`/` result
 * keeps computing so a chain can cancel (`8cats * 9dogs / 4cats` → `18dogs`).
 * Strict rejects one that reaches the boundary; preserve writes its number there
 * and warns, since a browser drops a `calc()` of units CSS does not have
 * (`calc(0.7px * 8px)`). `.scss` writes the `calc()`, as Dart Sass does.
 *
 * A unitless `+`/`-` operand adopts the other operand's unit in every mode and
 * every dialect (`4 + 3px` → `7px`, `1.5 - 1rem` → `0.5rem`), as Less 4.x
 * `strictUnits` and Sass do: `strict` rejects only two different real units
 * (owner 2026-10-06, ledger V27).
 */
function dimensionOperate(a: Dimension, b: Dimension, op: string, modes: EvalModes, sassUnits: boolean): Dimension | null {
  const isStrict = modes.unitMode === 'strict';
  if (b.number === 0 && op === '/') {
    throw new DivisionByZeroError(`${a.raw} / ${b.raw}`);
  }

  /* A colour channel's math is read, never written out ({@link ColorChannels}). */
  if (a.unit === '' && b.unit === '' && (a.raw === '' || b.raw === '')) {
    return new DimensionValueNode(calculate(a.number, op, b.number), '', '') as Dimension;
  }

  let u = unitsOf(a);
  const bu = unitsOf(b);
  let value = calculate(a.number, op, b.number);

  /* The value CSS has no unit for that this one's number was computed from, whatever its own units become. */
  let unfit = a.numerator === undefined && b.numerator === undefined ? undefined : preservedUnitClashes.get(a) ?? preservedUnitClashes.get(b);
  let mixed = false;

  if (op === '+' || op === '-') {
    if (u.num.length === 0 && u.den.length === 0) {
      // Unitless LHS: adopt the RHS unit (keeping the LHS backup if it had one).
      u.num = bu.num;
      u.den = bu.den;
      u.backup = u.backup ?? bu.backup;
    } else if (bu.num.length === 0 && bu.den.length === 0) {
      // Unitless RHS: keep the LHS unit; value already computed on raw magnitudes.
    } else if (singular(u) && singular(bu)) {
      // Both carry one unit: convert the RHS toward the LHS unit before operating.
      const target = u.num[0] ?? '';
      const from = bu.num[0] ?? '';
      const bVal = convertValue(b.number, from, target);
      if ((isStrict || modes.unitMode === 'preserve') && !convertible(from, target)) {
        if (!isStrict) {
          return null;
        }
        throw incompatibleUnits(a, b);
      }
      value = calculate(a.number, op, bVal);
    } else if ((isStrict || modes.unitMode === 'preserve') && !sameMultiset(u, bu)) {
      /*
       * A compound operand (`2em * 1px`) has no single unit to convert toward;
       * `+`/`-` is only defined on an identical multiset. Loose keeps the 4.x
       * fold on raw magnitudes under the LHS unit. Preserve reads it as the
       * number it is written as, and the sum keeps its units, so what is
       * computed from the sum still warns.
       */
      if (isStrict) {
        throw incompatibleUnits(a, b);
      }
      if (sassUnits || !convertible(a.unit, b.unit)) {
        return null;
      }
      mixed = true;
      unfit ??= singular(u) ? b : a;
      if (singular(u)) {
        value = calculate(convertValue(a.number, a.unit, b.unit), op, b.number);
        u = bu;
      } else {
        value = calculate(a.number, op, convertValue(b.number, b.unit, a.unit));
      }
    }
  } else if (op === '*' || op === '/') {
    value *= composeUnits(u, bu, op, sassUnits);
    if (op === '*' && modes.unitMode === 'preserve' && !sassUnits) {
      u.backup ??= bu.backup;
    }
  }

  const unit = displayUnit(u, modes.unitMode === 'loose' && !sassUnits);

  /*
   * Persist the multiset only when it isn't a plain single numerator (so chained
   * ops can still cancel); a singular/empty unit round-trips through `makeDimension`.
   *
   * An expressible result NEVER carries a preserved spelling, which is what lets
   * a chain come back from an unexpressible intermediate: `1px * 1px` has no CSS
   * unit and preserves, then `/ 1px` cancels the multiset to a plain `px` and the
   * value is spelled `1px` again. Dropping the spelling here is the whole reason
   * the ladder can afford to keep computing.
   */
  if (u.num.length === 1 && u.den.length === 0) {
    if (unfit === undefined) {
      return makeDimension(value, unit);
    }
  }
  const spelling = modes.unitMode === 'preserve' && !mixed && !expressible(u) ? preservedSpelling(a, op, b) : undefined;
  const out = makeCompoundDimension(value, unit, u.num, u.den, u.backup, spelling, sassUnits);
  if (unfit !== undefined) {
    preservedUnitClashes.set(out, unfit);
  }
  return spelling !== undefined && (op === '+' || op === '-' || a.preservedSum === true || b.preservedSum === true) ? withFields(out, { preservedSum: true }) : out;
}

/**
 * The authored expression for a preserved result, in AUTHORED OPERAND ORDER
 * (`10% * 1px` stays `10% * 1px`; dart-sass reorders it, we do not).
 *
 * An operand that is itself preserved contributes its own spelling rather than
 * its bytes, which is what flattens a chain into ONE expression
 * (`(1.4em * 14px) * 10cm` → `1.4em * 14px * 10cm`) instead of nesting `calc()`
 * inside `calc()`. CSS flattens nested calc anyway, so the flat form is also the
 * one CSS would have produced.
 */
const singular = (u: UnitSet): boolean => u.num.length === 1 && u.den.length === 0;

const sameMultiset = (u: UnitSet, bu: UnitSet): boolean =>
  unitMultisetKey(u.num, u.den) === unitMultisetKey(bu.num, bu.den);

function preservedSpelling(a: Dimension, op: string, b: Dimension): string {
  const right = b.preserved !== undefined && op === '/' ? `(${b.preserved})` : b.preserved ?? b.raw;
  return `${a.preserved ?? a.raw} ${op} ${right}`;
}

/* -------------------------------------------------------- calc guards */

/**
 * A single `calc(...)` wrapper: the capture group is its inner expression.
 * Calc-keyword operands are always singly wrapped (guard 1 fires before guard 2
 * whenever both sides are calc, and the unit-clash fallback wraps a single
 * composed operation), so the greedy capture never mis-splits a composed
 * `calc(a) + calc(b)`.
 */
const CALC_WRAP_RE = /^calc\(([\s\S]*)\)$/;

/**
 * If `bytes` is a `calc(...)` wrapper, return its inner expression; otherwise
 * `null`. CSS flattens nested calc, so a `calc(...)` operand composing into an
 * outer operation has its inner expression spliced in directly, yielding one flat
 * `calc(...)` rather than `calc(calc(...) op Y)`. A paren-delimited Block-wrapped inner
 * expression keeps its paren (`calc((a - b))` -> `(a - b)`).
 *
 */
export const calcInner = (bytes: string): string | null => {
  const m = CALC_WRAP_RE.exec(bytes.trim());
  return m ? m[1]! : null;
};

/** The inside of a `calc()` a value spells: a keyword's bytes, or a call named `calc`. */
export const writtenCalcInner = (v: Value): string | null =>
  v.type === 'Keyword' || (v.type === 'FunctionCall' && v.name.toLowerCase() === 'calc') ? calcInner(v.raw) : null;

/**
 * The values `operate` produced for an operation `preserve` kept unevaluated:
 * a non-convertible `+`/`-` written as `calc(…)` ({@link keptMathOf}, V18), and
 * every value composed from one —
 * each mapped to the kept operation its chain started from. Written math carries
 * no unit facts, so the consuming boundary asks this map instead; it is what
 * keeps the additive rung of the §4.7 ladder from being silent
 * ({@link isUnexpressible}), and the chain's start lets the boundary report one
 * kept operation once however many values it reaches. Identity-keyed: the
 * value object travels unchanged to the
 * boundary.
 */
export const preservedUnitClashes = new WeakMap<Value, Value>();

/**
 * The values kept AS WRITTEN rather than computed: an operation `operate` kept
 * (an un-operable keyword operand, `foo + 1`), a call no callable computed,
 * written out as-is ({@link keepAsWritten}), and a word a template spells
 * (`foo-@{n}`). Each maps to the operator at its top
 * level, or to `''` when it is self-delimiting (a call, or an authored paren group
 * around one); {@link Arithmetic} says its own. Such a value keeps its precedence wherever it lands: nothing in an
 * authored paren group around it computed, so the group keeps its parens
 * ({@link groupAsWritten}) — `(foo + 1) * 2` does not print as `foo + 1 * 2`,
 * nor `(var(--a))` as `var(--a)`; and as the operand of another operation it is
 * grouped by precedence ({@link operandAsWritten}), so `@x * 2` with
 * `@x: foo + 1` is `(foo + 1) * 2` too.
 */
const keptAsWritten = new WeakMap<Value, string>();

/**
 * Text `v` (an escaped string, ledger V3; an unquoted string in `.scss`) in one
 * more paren group the author wrote: a new value with `v`'s bytes, still text,
 * carrying the group in its `groups` field. Text is never a resolved
 * calculation (ledger J16), so the group is written where the text is written:
 * an escaped string's in a value and in math ({@link emitValue}), an unquoted
 * `.scss` string's only in math ({@link mathText}); a splice or a callable reads
 * the text alone.
 */
export function groupText(v: Any | Keyword | FunctionCall): Value {
  if (v.type === 'Any') {
    const grouped = makeAny(v.raw, v.escapedQuote, v.groups + 1);
    return keptAsWritten.has(v) ? keepAsWritten(grouped) : grouped;
  }
  return makeGroupedKeyword(v.raw, v.type === 'FunctionCall' ? 1 : v.groups + 1);
}

/** `value` spelled `bytes`, the parens written around it. A call in parens is the same call, read as itself (J16). */
export const inParens = (value: Value, bytes: string): Value => withFields(value, { raw: bytes });

/** A call spelled as it is inside the parens {@link inParens} wrote around it, which is what a callable reads (J16). */
export function insideParens(call: FunctionCall): FunctionCall {
  let depth = 0;
  while (call.raw.charCodeAt(depth) === 40 /* ( */) {
    depth++;
  }
  return depth === 0 ? call : keepAsWritten(withFields(call, { raw: call.raw.slice(depth, -depth) }));
}

/**
 * `bytes`, the spelling of `v` ({@link emitValue}: an escaped string's already
 * in its groups), as `v` is written into math: an unquoted `.scss` string in the
 * groups written around it too.
 */
export function mathText(v: Value, bytes = emitValue(v)): string {
  return v.type === 'Keyword' ? writtenText(v, bytes) : bytes;
}

/**
 * A `calc()` over arithmetic `spelling` with top-level operator `op`, of operands
 * `left` and `right`. `op` is `''` for an authored group around kept math, whose
 * own parens are the `calc()`'s ({@link groupAsWritten}). `kept`: see {@link keptMathOf}.
 */
function calcOf(spelling: string, op: string, left: Value, right: Value, kept: boolean): FunctionCall {
  return carriedClash(makeCalc(makeArithmetic(op, left, right, kept, spelling), calcBytes(spelling, op), kept && (isComputedCall(left) || isComputedCall(right))), left, right, op);
}

/** Math whose two units do not convert, kept as a `calc()` (V18). */
function keptClash(op: string, left: Value, right: Value, compress: boolean | undefined): FunctionCall {
  const a = compress === true ? spelledCompressed(left) : left;
  const b = compress === true ? spelledCompressed(right) : right;
  const preserved = calcOf(`${mathSpelling(a, op, false)} ${op} ${mathSpelling(b, op, true)}`, op, left, right, true);
  if (!preservedUnitClashes.has(preserved)) {
    preservedUnitClashes.set(preserved, preserved);
  }
  return preserved;
}

const calcBytes = (spelling: string, op: string): string => op === '' ? `calc${spelling}` : `calc(${spelling})`;

/**
 * `out`, composed from `left` and `right`: a preserved clash in either makes it one too, so the boundary still warns about a chain and not only about its first link.
 * So does a value CSS has no unit for in a `+` or `-`. A `*` or `/` may cancel its units in the browser (`(100px * 8px) / var(--w)`).
 */
function carriedClash<T extends Value>(out: T, left: Value, right: Value, op?: string): T {
  const kept = preservedUnitClashes.get(left) ?? preservedUnitClashes.get(right) ?? (!isAdditive(op) ? undefined : hasNoCssUnit(left) ? left : hasNoCssUnit(right) ? right : undefined);
  if (kept !== undefined) {
    preservedUnitClashes.set(out, kept);
  }
  return out;
}

/**
 * `out`, written from `left` and `right` without operating on them (an
 * operation kept inside a math function, or the `calc()` around one), marked as
 * the preserved clash an operand is ({@link preservedUnitClashes}), so the
 * boundary still warns once for kept math a math function reads
 * (`calc(@x * 2)` with `@x: 1px + 1em`). Math authored inside the math function
 * has no such operand.
 */
export function carryKeptClash(out: Value, left: ValueGroup | string, right: ValueGroup | string): Value {
  const kept = clashOf(left) ?? clashOf(right);
  if (kept !== undefined) {
    preservedUnitClashes.set(out, kept);
  }
  return out;
}

const clashOf = (v: ValueGroup | string): Value | undefined =>
  typeof v === 'string' || isValueGroupArray(v) ? undefined : preservedUnitClashes.get(v);

/** The arithmetic a call holds, its structure, if it holds any. */
const arithmeticOf = (call: FunctionCall): Arithmetic | undefined =>
  !isValueGroupArray(call.args) && call.args.type === 'Arithmetic' ? call.args : undefined;

/**
 * Kept math's arithmetic as an operand of math reads it, or `undefined` for any
 * other value. Kept math is arithmetic in a `calc()` the compile wrote, because
 * its units cannot compute (V18, V27) or an operand only the browser knows (V38),
 * and so is a built-in's CSS form that is one. Its own `calc()` is not written
 * inside a math function, where it is its arithmetic, grouped by precedence
 * ({@link operandAsWritten}): `@x * 2` and `calc(@x * 2)` with `@x: 1px + 1em` are
 * both `calc((1px + 1em) * 2)`, `calc(percentage(var(--p)))` is
 * `calc(var(--p) * 100%)`. An outermost authored group around kept math is the
 * `calc()`'s own parens: `(1px + 1em - 2px)` is `calc(1px + 1em - 2px)`,
 * `((1px + 1em) / 2)` is `calc((1px + 1em) / 2)`. Only a call pays the read.
 */
export const keptMathOf = (v: Value): string | undefined => keptMath(v)?.raw;

/** {@link keptArithmetic}, or the one call a built-in's form holds in its `calc()` (`convert(var(--a), px)` is `calc(var(--a))`). */
function keptMath(v: Value): Arithmetic | FunctionCall | undefined {
  const kept = keptArithmetic(v);
  return kept === undefined && v.type === 'FunctionCall' && v.computed && v.name === 'calc' && !isValueGroupArray(v.args) && v.args.type === 'FunctionCall' ? v.args : kept;
}

function keptArithmetic(v: Value): Arithmetic | undefined {
  if (v.type !== 'FunctionCall') {
    return undefined;
  }
  const math = arithmeticOf(v);
  return math !== undefined && (math.kept || v.computed) ? math : undefined;
}

/**
 * Kept math an authored `calc()` holds (`calc(@x)` with `@x: 1px + 1em`): the call
 * written out as-is, a new self-delimiting value, so the kept math itself keeps
 * its own precedence wherever else it is read.
 */
export function writtenCalc(v: Value): Value {
  const math = keptArithmetic(v);
  if (math === undefined) {
    return keepAsWritten(v);
  }
  return keepAsWritten(carriedClash(makeCalc(withFields(math, { kept: false }), calcBytes(math.raw, math.op)), v, v));
}

/** `v`, marked as written out as-is rather than computed (see {@link keptAsWritten}); a call is self-delimiting. */
export function keepAsWritten<T extends Value>(v: T): T {
  keptAsWritten.set(v, '');
  return v;
}

/** `v` as an object of its own, with what is kept beside it. */
export function copyValue(v: ValueGroup): ValueGroup {
  if (isValueGroupArray(v)) {
    return copyValueLayout(v, [...v]);
  }
  const copy = copyValueLayout(v, copyNode(v));
  const written = keptAsWritten.get(v), clash = preservedUnitClashes.get(v);
  if (written !== undefined) {
    keptAsWritten.set(copy, written);
  }
  if (clash !== undefined) {
    preservedUnitClashes.set(copy, clash);
  }
  return copy;
}

/** `*`, `/` and `%` bind tighter than `+` and `-`. */
export const precedence = (op: string): number => (op === '+' || op === '-' ? 1 : 2);

/**
 * `v`'s bytes as the left or right operand of `op`. An operation kept as
 * written is grouped when its own top operator binds looser than `op`, or as
 * loosely on the right of an operator that does not associate (`-`, `/`, `%`),
 * so the bytes say the arithmetic that was kept: `2 * (foo + 1)`,
 * `10px - (foo + 1)`, but `foo + 1 + 1px`. Kept math ({@link keptMathOf}) is its
 * self-delimiting `calc(…)` there, except `inMath` — an operand of math kept
 * as one `calc()`, or of an operation written inside a math function — where it
 * is its arithmetic, grouped the same way (`calc((1px + 1em) * 2)`). Text is
 * written in the groups written around it ({@link mathText}).
 */
export function operandAsWritten(v: Value, op: string, isRight: boolean, bytes = emitValue(v), inMath = false): string {
  const kept = keptMath(v);
  if (kept !== undefined && !inMath) {
    return bytes;
  }
  const spelled = kept?.raw ?? mathText(v, bytes);
  const inner = v.type === 'Arithmetic' ? v.op : kept === undefined ? keptAsWritten.get(v) : kept.type === 'Arithmetic' ? kept.op : '';
  if (!inner) {
    return spelled;
  }
  const looser = precedence(inner) < precedence(op)
    || (isRight && precedence(inner) === precedence(op) && op !== '+' && op !== '*');
  return looser ? `(${spelled})` : spelled;
}

/**
 * A keyword composed from `left` and `right`, kept as written with top-level
 * operator `asWritten`.
 */
function composedKeyword(bytes: string, left: Value, right: Value, asWritten: string): Value {
  const out = makeKeyword(bytes);
  keptAsWritten.set(out, asWritten);
  return carriedClash(out, left, right);
}

/**
 * The value of an authored paren group whose content computes or was kept: a
 * value kept as written keeps the author's parens — kept math keeps them in its
 * arithmetic ({@link keptMathOf}), arithmetic is in them — and anything else (a
 * computed value, a `calc(…)` an operation spelled) is one value the parens no
 * longer delimit.
 */
export function groupAsWritten(v: Value): Value {
  if (v.type === 'Arithmetic') {
    return carriedClash(makeArithmetic('', v, v, v.kept, `(${v.raw})`), v, v);
  }
  if (v.type === 'FunctionCall') {
    const math = arithmeticOf(v);
    return math?.kept === true ? calcOf(`(${math.raw})`, '', v, v, true) : keptAsWritten.has(v) ? keepAsWritten(inParens(v, `(${v.raw})`)) : v;
  }
  return v.type === 'Keyword' && keptAsWritten.has(v) ? composedKeyword(`(${v.raw})`, v, v, '') : v;
}

/**
 * What an operand is when an operation is not defined on it (ledger V36), or
 * `null`. Never one: a number, `null`, math kept as written or in a `calc()`,
 * an unoperated slash (`10px / 2`, a `/` list, which Less writes as kept
 * math), in Less a value kept as text that is no escaped string (an
 * unoperated `18 / 2` a mixin argument binds), and an operation kept as
 * written whose operands the rule did not reject (`foo / bar`). In every
 * dialect that computes: a keyword (`foo`,
 * `auto`), a string, quoted or escaped, and a call of a known other type written
 * out as-is. Other math on a call is CSS's: what only the browser knows is in a
 * `calc()` ({@link mathOnDeferred}, V38). A colour, a named one included (V13), only
 * in `.scss` (`scss`; owner 2026-10-23: *"ya keep it an error in .scss"*):
 * Less and `.jess` keep colour math. A boolean, a list and a map in `.scss`
 * and `.jess` (`sass`).
 */
function invalidOperand(v: ValueGroup, sass: boolean, scss: boolean): string | null {
  if (isValueGroupArray(v)) {
    return sass ? 'list' : null;
  }
  switch (v.type) {
    case 'Keyword':
      if (coerceNamedColorKeyword(v) !== v) {
        return scss ? 'color' : null;
      }
      if (calcInner(v.raw) !== null) {
        return null;
      }
      return !keptAsWritten.has(v) ? 'keyword' : keptAsWritten.get(v) === '' ? 'function call' : null;
    case 'FunctionCall':
      return writtenCalcInner(v) === null && (v.result === 'color' || v.result === 'other') ? 'function call' : null;
    case 'Color':
      return scss ? 'color' : null;
    case 'Quoted':
      return 'string';
    case 'Any':
      return v.raw !== '' && (sass || v.escapedQuote !== '') ? 'string' : keptAsWritten.has(v) ? 'keyword' : null;
    case 'Url':
      return sass ? 'string' : 'function call';
    case 'Bool':
      return sass ? 'boolean' : 'keyword';
    case 'List':
      return sass && v.sep !== '/' ? 'list' : null;
    case 'Collection':
      return sass ? 'map' : null;
    default:
      return null;
  }
}

/**
 * The value of a quoted string template whose text is `text`: in `quote`, or
 * in the other quote where `text` holds `quote` unescaped and not the other
 * one; a quote left unescaped is escaped. Only a spliced value, or an `.scss`
 * string built with `+` (ledger V36), whose literals keep their own quotes,
 * holds one: `"a" + 'b"c'` and `"a" + $x` with `$x: 'b"c'` are `'ab"c'`, `"a"
 * + 'b"c' + "d'e"` is `"ab\"cd'e"`.
 */
export function quotedText(text: string, quote: string): Quoted {
  const chosen = stringQuoteFor(text, quote);
  return makeQuoted(escapeStringQuote(text, chosen), chosen, false);
}

/** A lone interpolation of kept math in a string is that string's text: only an escaped string is the value it spells. */
export const keptInString = (content: ValueGroup, node: { readonly escaped: boolean; readonly quote: string }): ValueGroup =>
  !node.escaped && !isValueGroupArray(content) && content.type === 'FunctionCall' ? quotedText(content.raw, node.quote) : content;

/** The bytes of {@link quotedText}, for the bytes lane. */
export function quotedBytes(text: string, quote: string): string {
  const chosen = stringQuoteFor(text, quote);
  return `${chosen}${escapeStringQuote(text, chosen)}${chosen}`;
}

/** A string's content, out of its quotes; other text as it is. */
export const unquoted = (text: string): string => text.trim().replace(/^(["'])((?:\\.|(?!\1)[^\\])*)\1$/s, '$2');

/**
 * The value of an `.scss` string built with `+` whose leading operand is only
 * known at evaluation (`$prefix + "-x"`; ledger V36): quoted as Dart Sass
 * quotes it, from that operand. A quoted string gives a quoted result, an
 * unquoted string or a word an unquoted one; anything else leaves `text` to
 * the template's own quoting. `lead` is `undefined` for every other template.
 */
export function quotedFromLead(lead: EvalValue | undefined, text: string): EvalValue {
  if (lead === undefined || isLiteral(lead) || isValueGroupArray(lead)) {
    return text;
  }
  if (lead.type === 'Quoted' && !lead.escaped) {
    return quotedText(text, lead.quote);
  }
  return lead.type === 'Any' || (lead.type === 'Keyword' && invalidOperand(lead, true, false) === 'keyword') ? makeAny(text) : text;
}

/**
 * The operand rule of ledger V36, run where an operation computes, before
 * {@link operate}: an operand the operation is not defined on
 * ({@link invalidOperand}) raises {@link InvalidOperandError}, unless
 * `keepsMath` (an argument of a CSS math function or a call written out
 * as-is), and a `/` that divides with no group asking it to (Less
 * `math: always`), which is also CSS's separator (`grid-column: auto / span
 * 2`): the caller says so in `keepsMath`. In `.scss` and `.jess` (`sass`) it
 * does not cover `/`, a separator there or unoperated division; it covers
 * `-` (owner 2026-10-23, asked whether `foo - bar` is an error: *"yes"*). A
 * string joins only where `.scss` writes a string literal in a `+` chain,
 * which its parser reads as an interpolated string. `null` means
 * {@link operate} decides.
 */
export function checkedOperation(op: string, left: ValueGroup, right: ValueGroup, ev: Pick<ValueEvaluator, 'sassOperands' | 'sassCalculations'>, keepsMath: boolean): null {
  return keepsMath || (ev.sassOperands === true && op === '/' && !isDeferredOperand(left) && !isDeferredOperand(right)) ? null : operandRule(op, left, right, ev);
}

/**
 * {@link checkedOperation}'s rule for an operation known to compute. A slash
 * list that math reads divides ({@link mathOperand}), so that division is
 * checked in every dialect, `/` included.
 */
export function operandRule(op: string, left: ValueGroup, right: ValueGroup, ev: Pick<ValueEvaluator, 'sassOperands' | 'sassCalculations'>): null {
  const sass = ev.sassOperands === true;
  if ((!isValueGroupArray(left) && left.type === 'Null') || (!isValueGroupArray(right) && right.type === 'Null')) {
    return null;
  }
  const scss = sass && ev.sassCalculations === true;
  const call = !isValueGroupArray(left) && !isValueGroupArray(right) && (left.type === 'FunctionCall' || right.type === 'FunctionCall');
  const leftKind = invalidOperand(left, sass, scss);
  const kind = leftKind ?? invalidOperand(right, sass, scss) ?? (call && colourAndDeferred(left, right) ? 'function call' : null);
  if (kind !== null && (scss || !call || !isColourOnDeferred(left, right))) {
    throw new InvalidOperandError(`\`${emitValue(left)} ${op} ${emitValue(right)}\`: \`${op}\` is not defined on a ${kind} (\`${emitValue(leftKind === null ? right : left)}\`).`);
  }
  return null;
}

/** A call only the browser computes, which no `calc()` around it yet writes ({@link mathOnDeferred}). */
const isDeferredOperand = (v: ValueGroup): boolean =>
  !isValueGroupArray(v) && v.type === 'FunctionCall' && writtenCalcInner(v) === null;

const isColourOperand = (v: ValueGroup): boolean =>
  !isValueGroupArray(v) && (v.type === 'Color' || (v.type === 'Keyword' && coerceNamedColorKeyword(v) !== v));

/**
 * A side {@link isColourOnDeferred} needs one of: a colour, a keyword that may name
 * one, or a colour only the browser knows. A caller checks it first so that maths
 * with no colour never calls {@link isColourOnDeferred} (parseman
 * `docs/future/perf-attempts.md`, "Jess core: move the relative-colour hook off the
 * known-operand path").
 */
export const isColourSide = (v: Value): boolean => v.type === 'Color' || v.type === 'Keyword' || (v.type === 'FunctionCall' && v.result === 'color');

/** A colour never adds to what only the browser knows: `calc()` holds no colour. */
const colourAndDeferred = (left: ValueGroup, right: ValueGroup): boolean =>
  (isColourOperand(left) && isDeferredOperand(right)) || (isColourOperand(right) && isDeferredOperand(left));

/** A colour only the browser knows: an exposed colour's `var()`, or a colour form over one. */
const isUnknownColour = (v: ValueGroup): boolean => !isValueGroupArray(v) && v.type === 'FunctionCall' && v.result === 'color' && writtenCalcInner(v) === null;

/** A call only the browser knows that is no colour, a `calc()` included, which colour maths reads as a number. */
const isDeferredNumber = (v: ValueGroup): boolean => !isValueGroupArray(v) && v.type === 'FunctionCall' && v.result !== 'color' && v.result !== 'other';

/**
 * Colour maths with one side only the browser knows and the other known (V39), which `colour-math.ts` writes.
 * Every pair it accepts has a side {@link isColourSide} accepts, and a `FunctionCall` side; `operatedIn` relies on both.
 */
export function isColourOnDeferred(left: ValueGroup, right: ValueGroup): boolean {
  if (isValueGroupArray(left) || isValueGroupArray(right)) {
    return false;
  }
  if (isUnknownColour(left)) {
    return isColourOperand(right) || right.type === 'Dimension';
  }
  if (isUnknownColour(right)) {
    return isColourOperand(left) || left.type === 'Dimension';
  }
  return (isDeferredNumber(right) && isColourOperand(left)) || (isDeferredNumber(left) && isColourOperand(right));
}

/**
 * A `var()` that stands for the value `held`, of that value's type, so that math
 * on a known wrong type fails as it does on the value (V36).
 */
export function standingFor(call: Value, held: ValueGroup): Value {
  if (call.type !== 'FunctionCall') {
    return call;
  }
  const result = isColourOperand(held) || (!isValueGroupArray(held) && held.type === 'FunctionCall' && held.result === 'color')
    ? 'color'
    : isValueGroupArray(held) || held.type === 'List' || invalidOperand(held, false, false) !== null
      ? 'other'
      : held.type === 'Dimension' ? 'numeric' : null;
  return result === null ? call : keepAsWritten(withFields(call, { result }));
}

/** Math on what only the browser knows is defined over one value, and a list is not one (V36). */
function rejectList(op: string, left: Value, right: Value): void {
  if (left.type === 'List' || right.type === 'List') {
    throw new InvalidOperandError(`\`${op}\` is not defined on a list (\`${emitValue(left.type === 'List' ? left : right)}\`).`);
  }
}

export const MINUS_ONE = new DimensionValueNode(-1, '', '-1');

/** What only the browser knows, written with a glued minus (`-var(--x)`, one function token to CSS), as the math it means: `calc(-1 * var(--x))`. */
export function negated(v: Value): Value {
  if (v.type !== 'FunctionCall' || v.name.charCodeAt(0) !== 45) {
    return v;
  }
  const name = v.name.slice(1);
  return isNegatable(name) ? negatedMath(withFields(v, { name, raw: v.raw.slice(1) })) : v;
}

/** Whether a glued minus on a call of `name` (`-var(--x)`, `-abs(…)`) is a number only the browser knows, negated. */
export function isNegatable(name: string): boolean {
  const lower = name.toLowerCase();
  return lower === 'var' || lower === 'env' || lower === 'attr' || isMathFunctionName(lower);
}

export const negatedMath = (v: Value): Value => mathOnDeferred('*', MINUS_ONE, v);

/**
 * Math on an operand only the browser knows is CSS's math, in a `calc()`: the
 * sugar an operator is (V38, owner 2026-11-01): `(var(--a) * 2)` is
 * `calc(var(--a) * 2)`.
 */
export function mathOnDeferred(op: string, left: Value, right: Value): Value {
  rejectList(op, left, right);
  const ratio = op === '/' ? overPercent(left, right) : undefined;
  if (ratio !== undefined) {
    return ratio;
  }
  if (op === '/' && right.type === 'Dimension' && right.unit === '%' && readsRatio(left)) {
    throw new NoCssForm(`\`${emitValue(left)} / ${emitValue(right)}\` divides a percentage the property resolves first`);
  }
  const spelling = `${mathSpelling(left, op, false)} ${op} ${mathSpelling(right, op, true)}`;
  return carriedClash(makeCalc(makeArithmetic(op, left, right, true, spelling), calcBytes(spelling, op), true), left, right, op);
}

/**
 * `calc(var(--a, 0.5) * 100%) / 1%`, a `%` export's read over a percentage, is
 * its ratio times the quotient, `var(--a, 0.5) * 100`, through any product of
 * plain numbers around it (`(@a * 2)`, `-@a`) and any sum of such products and
 * percentages (`(@a + 1%)` is `var(--a, 0.5) * 100 + 1`): no percentage is left
 * for the property to resolve before the division reads it. A form over an
 * export's read that does not fold has none ({@link mathOnDeferred})
 * (docs/architecture/core/spec/R8-browser-runtime.md, *Percentages*).
 */
export function overPercent(left: Value, right: Value): Value | undefined {
  return right.type === 'Dimension' && right.unit === '%' && right.number !== 0 ? cancelPercent(left, right.number) : undefined;
}

/** Whether `v` holds an exposed variable's `var()` of a number ({@link isRatioProduct}). */
export function readsRatio(v: EvalValue): boolean {
  if (typeof v === 'string') {
    return false;
  }
  if (isValueGroupArray(v) || v.type === 'List') {
    return (isValueGroupArray(v) ? v : v.value).some(readsRatio);
  }
  return v.type === 'FunctionCall' ? (v.name === 'var' && v.result === 'numeric') || readsRatio(v.args) : v.type === 'Arithmetic' && (readsRatio(v.left) || readsRatio(v.right));
}

/** An export's ratio read (its `var()`, typed by its compile-time number), times or over plain numbers (`-1 * var(--a, 0.5)`), in a `calc()` or a group or not. */
function isRatioProduct(v: EvalValue): v is Value {
  if (typeof v === 'string' || isValueGroupArray(v)) {
    return false;
  }
  if (v.type === 'FunctionCall') {
    return v.name === 'var' ? v.result === 'numeric' : v.name === 'calc' && isRatioProduct(v.args);
  }
  return v.type === 'Arithmetic' && (v.op === ''
    ? isRatioProduct(v.left)
    : (v.op === '*' || v.op === '/') && ((isPlainNumber(v.left) && isRatioProduct(v.right)) || (isPlainNumber(v.right) && isRatioProduct(v.left))));
}

const isPlainNumber = (v: EvalValue): v is Dimension =>
  typeof v !== 'string' && !isValueGroupArray(v) && v.type === 'Dimension' && v.unit === '';

export function cancelPercent(v: EvalValue, by: number): Value | undefined {
  if (typeof v === 'string' || isValueGroupArray(v)) {
    return undefined;
  }
  if ((v.type === 'FunctionCall' && v.name === 'calc') || (v.type === 'Arithmetic' && v.op === '')) {
    return cancelPercent(v.type === 'Arithmetic' ? v.left : v.args, by);
  }
  if (v.type === 'Arithmetic' && isAdditive(v.op)) {
    const left = percentTerm(v.left, by);
    const right = left === undefined ? undefined : percentTerm(v.right, by);
    return right === undefined ? undefined : mathOnDeferred(v.op, left!, right);
  }
  if (v.type !== 'Arithmetic' || (v.op !== '*' && v.op !== '/') || typeof v.right === 'string' || isValueGroupArray(v.right)) {
    return undefined;
  }
  if (v.op === '*' && v.right.type === 'Dimension' && v.right.unit === '%' && isRatioProduct(v.left)) {
    const factor = ratioOf(v.right.number, by);
    return factor === 1 ? v.left : mathOnDeferred('*', v.left, makeDimension(factor));
  }
  if (isPlainNumber(v.left) && v.op === '*') {
    const inner = cancelPercent(v.right, by);
    return inner === undefined ? undefined : mathOnDeferred('*', v.left, inner);
  }
  const inner = isPlainNumber(v.right) ? cancelPercent(v.left, by) : undefined;
  return inner === undefined ? undefined : mathOnDeferred(v.op, inner, v.right);
}

export { ratioOf };

const isAdditive = (op: string | undefined): boolean => op === '+' || op === '-';

/** A term of a sum over a percentage: a percentage is its quotient, a ratio read is folded ({@link cancelPercent}). */
const percentTerm = (v: EvalValue, by: number): Value | undefined =>
  typeof v !== 'string' && !isValueGroupArray(v) && v.type === 'Dimension' && v.unit === '%' ? makeDimension(ratioOf(v.number, by)) : cancelPercent(v, by);

/** What a `calc()` around `v` holds: the math it is written as, or its number. */
export const insideCalc = (v: Dimension): string => v.preserved !== undefined && v.raw.startsWith('calc(') ? v.preserved : v.raw;

/** `v` spelled as a `calc()` around `text`. The copy came from the operation `v` did, which `owners` says. */
export function asCalc(v: Dimension, text: string, owners: Map<object, Operation>): Dimension {
  const out = makeSpelledDimension(v, text);
  const from = owners.get(v);
  if (from !== undefined) {
    owners.set(out, from);
  }
  return out;
}

/**
 * A number that keeps a spelling, as an operand: a sum stays one computation, and
 * a product is grouped where it divides. One CSS has no unit for is its number,
 * except where `*` or `/` may cancel its units in the browser
 * (`(100px * 8px) / var(--w)`).
 */
function preservedOperand(v: Dimension, spelled: string, op: string, isRight: boolean): string {
  if (op !== '*' && op !== '/' && insideCalc(v) === v.raw) {
    return v.raw;
  }
  return v.preservedSum === true || (isRight && v.numerator !== undefined && op === '/') ? `(${spelled})` : spelled;
}

/**
 * `v` as an operand of math written in one `calc()`, grouped from its structure
 * so the value holds on either side of any operator: `2 / calc(a * 3)` is
 * `calc(2 / (a * 3))`. An authored `calc()` is what it holds, and a sum in one
 * stays one computation (`calc(a + 2px) - 2px` is `calc((a + 2px) - 2px)`). Text
 * in a `calc()` has no structure to read, so it is grouped whatever it says. A
 * number that spells kept math is that math, never a nested `calc()`.
 */
function mathSpelling(v: Value, op: string, isRight: boolean): string {
  if (keptMath(v) === undefined) {
    if (v.type === 'Dimension' && v.preserved !== undefined) {
      return preservedOperand(v, v.preserved, op, isRight);
    }
    const inner = writtenCalcInner(v);
    if (inner !== null) {
      const body = v.type === 'FunctionCall' ? v.args : undefined;
      if (body === undefined || isValueGroupArray(body) || (body.type !== 'Arithmetic' && body.type !== 'FunctionCall' && body.type !== 'Dimension')) {
        return `(${inner})`;
      }
      return body.type === 'Arithmetic' && isAdditive(body.op) ? `(${body.raw})` : body.type === 'Arithmetic' ? operandAsWritten(body, op, isRight, body.raw, true) : body.raw;
    }
  }
  return operandAsWritten(v, op, isRight, v.raw, true);
}

/**
 * Less `%` over what only the browser knows: `rem()`, which takes the dividend's
 * sign as `%` does (the reason `mod()` is `rem()`, Q4). CSS math has no `%`
 * operator, so it is never written in a `calc()`.
 */
export function remOn(left: Value, right: Value, modes: EvalModes): Value {
  rejectList('%', left, right);
  const separator = modes.compress === true ? ',' : ', ';
  return carriedClash(makeComputedCall('rem', makeList([left, right], ','), `rem(${mathSpelling(left, ',', false)}${separator}${mathSpelling(right, ',', false)})`), left, right);
}

/** Whether an operand is one only the browser knows, and neither is absent. */
export const isMathOnDeferred = (left: Value, right: Value): boolean =>
  (isDeferredOperand(left) || isDeferredOperand(right)) && left.type !== 'Null' && right.type !== 'Null';

const isComputedCall = (v: Value): boolean => v.type === 'FunctionCall' && v.computed;

/** An operand as arithmetic writes it: a number that spells kept math is that math, its `calc()` being the arithmetic's. */
const writtenOperand = (v: Value, op: string, isRight: boolean, inMath: boolean): string =>
  inMath && v.type === 'Dimension' && v.preserved !== undefined ? preservedOperand(v, v.preserved, op, isRight) : operandAsWritten(v, op, isRight);

/**
 * Binary operation. `sassUnits` is `.scss`'s unit rule for `*` and `/`
 * ({@link composeUnits}). Guard order (byte-faithful):
 *   1. a `calc(...)` operand → splice its inner expression (flat calc);
 *      kept math splices its arithmetic ({@link keptMathOf}),
 *   2. an un-operable keyword operand → preserve source `l op r`,
 *   3. a §4.7 unexpressible unit composition in `preserve` mode → its number,
 *      with a warning (`calc(l op r)` in `.scss`),
 *   4. else direct arithmetic; a unit-clash `TypeError` in `preserve` mode →
 *      kept math `calc(l op r)`.
 *
 * Where the operation's value is read does not enter: an operation written
 * inside a math function never reaches here (its `inMathFunction` fact keeps it
 * as written), and any other operation — inside a `$( … )` or a variable that a
 * `calc()` reads — answers `unitMode` exactly as it does anywhere else.
 */
export function operate(op: string, left: Value, right: Value, modes: EvalModes = DEFAULT_MODES, sassUnits = false): Value {
  if (left.type === 'Dimension' && right.type === 'Dimension') {
    return dimensionOperate(left, right, op, modes, sassUnits) ?? keptClash(op, left, right, modes.compress);
  }

  /*
   * Guard 1: calc-wrapper keyword operand → flat calc splice.
   * byte-faithful: opaque operand, no structured node — at the seam a calc
   * operand is always an already-materialized keyword (the structured `calc(...)`
   * FunctionCall was folded to bytes upstream), and a computed preserve-mode
   * `calc(...)` fallback result has no node at all, so both are string-unwrapped.
   */
  /*
   * [null] `null` is ABSENT, not an operand: it contributes nothing and the other
   * side stands (§4.3, measured on dart-sass 1.101.0 — `b: 1 + null` is `b: 1`).
   * Two nulls stay null. This sits ABOVE the calc/keyword guards so `null` never
   * gets spliced into a preserved `calc(…)` as the bare text `null`.
   */
  if (left.type === 'Null') {
    return right;
  }
  if (right.type === 'Null') {
    return left;
  }
  if ((left.type === 'Any' && left.raw === '') || (right.type === 'Any' && right.raw === '')) {
    throw new EmptyOperandError(`An operand of "${op}" is empty — a function returned nothing — so there is nothing to operate on.`);
  }

  /*
   * NamedColor→Keyword convergence: an arithmetic operand that is a named-color
   * keyword (`red`) is a color HERE, at the point of use. This restores less's
   * `red + #111` → `#ff1111`, `red * 2` → `#ff0000`, `(red / 2)` → `#800000`, and
   * bare `red / 2` under `math: always` → `#800000` (the bare-slash promotion in
   * serialize.ts admits the named-color leaf, then this fold runs) — matching hex
   * colors and lessc 4.x. A non-color keyword still hits the preserve guard below.
   * Coercion runs before the calc/keyword guards so the color operand reaches
   * `colorOperate` instead of being preserved as bytes. See DESIGN-DECISIONS V13.
   */
  left = coerceNumberWord(coerceNamedColorKeyword(left));
  right = coerceNumberWord(coerceNamedColorKeyword(right));
  if (left.type === 'Dimension' && right.type === 'Dimension') {
    return operate(op, left, right, modes, sassUnits);
  }

  const kept = keptMathOf(left) !== undefined || keptMathOf(right) !== undefined;
  if (kept || writtenCalcInner(left) !== null || writtenCalcInner(right) !== null) {
    return calcOf(`${mathSpelling(left, op, false)} ${op} ${mathSpelling(right, op, true)}`, op, left, right, kept);
  }

  /*
   * Guard 2: an un-operable keyword operand → preserve source. A `.scss`
   * unquoted string in a group is text, which no operation computes, so it is
   * kept as math in its group, as Less text is: `(unquote("1px + 2px")) * 2`
   * is `calc((1px + 2px) * 2)`, never `1px + 2px * 2` ({@link groupText}).
   */
  const written = left.type === 'FunctionCall' || right.type === 'FunctionCall' || left.type === 'Arithmetic' || right.type === 'Arithmetic';
  if (written || (left.type === 'Keyword' && left.groups === 0) || (right.type === 'Keyword' && right.groups === 0)) {
    const bytes = `${writtenOperand(left, op, false, written)} ${op} ${writtenOperand(right, op, true, written)}`;
    return written ? carriedClash(makeArithmetic(op, left, right, false, bytes), left, right, op) : composedKeyword(bytes, left, right, op);
  }

  /*
   * §4.7's ladder is deliberately NOT a guard here: an
   * operated value must compute in every mode, and `dimensionOperate` is what
   * computes it. Declining the operation here instead (returning an opaque
   * `calc(…)` keyword) discarded the magnitude and the unit multiset at the first
   * unexpressible INTERMEDIATE, so `1px * 1px / 1px` could never cancel back to
   * `1px`, `8cats * 9dogs / 4cats` could never reach `18dogs`, and `unit()` — a
   * function whose entire job is to read the magnitude and replace the unit — got
   * a keyword it had to decline, emitting `unit(calc(…))` into the stylesheet.
   *
   * The rungs part company on the RESULT, at the consuming boundary: `loose` and
   * `preserve` write its number and warn, and `strict` rejects it
   * ({@link validateFinalUnits}).
   */
  try {
    if ((left.type === 'Color' && (right.type === 'Color' || right.type === 'Dimension')) || (left.type === 'Dimension' && right.type === 'Color')) {
      return colorOperate(left, right, op);
    }
    throw new UnoperableOperandError(`\`${op}\` is not defined on a ${left.type === 'Dimension' || left.type === 'Color' ? right.type : left.type}.`);
  } catch (err) {
    if (err instanceof TypeError && modes.unitMode === 'preserve') {
      return calcOf(`${mathSpelling(left, op, false)} ${op} ${mathSpelling(right, op, true)}`, op, left, right, true);
    }
    throw err;
  }
}
