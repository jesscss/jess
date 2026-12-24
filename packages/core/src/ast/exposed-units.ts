import { ERR } from '../error/diagnostics.js';
import { callSiteLocation } from './call-site-location.js';
import { isDimension, knownUnit } from './css-math.js';
import type { ExposedLane, Made } from './exposed.js';
import type { ExportRuntime } from './exposed-declare.js';
import { isValueGroupArray, type EvalValue, type Value, type ValueGroup } from './value-eval.js';
import { makeDimension } from './value-factory.js';
import { groupItems } from './value-list.js';
import { cancelPercent, mathOnDeferred, ratioOf, readsRatio } from './value-operate.js';

/*
 * The unit each exposed variable is read in ([A4], docs/architecture/core/spec/R8-browser-runtime.md):
 * CSS math is right only for the units the compile saw, so `set()` takes no other.
 */

/**
 * The ratio a `%` export's custom property holds, from its compile-time value:
 * `50%` is `0.5`, and an export that is another's read, `@b: @a`, holds that
 * one's, `var(--a, 0.25)`. Undefined for any other value. The one decision
 * that makes an export a ratio (docs/architecture/core/spec/R8-browser-runtime.md, *Percentages*).
 */
export function ratioOfHeld(held: ValueGroup | undefined): Value | undefined {
  if (held === undefined || isValueGroupArray(held)) {
    return undefined;
  }
  return isDimension(held) ? (held.unit === '%' ? makeDimension(ratioOf(held.number, 100)) : undefined) : cancelPercent(held, 100);
}

/** `name` holds its ratio, and the runtime takes only a percentage for it. */
export function noteRatio(runtime: ExportRuntime, name: string): void {
  if (runtime.asWritten.has(name)) {
    return;
  }
  runtime.ratios.add(name);
  runtime.units.set(name, '%');
}

/**
 * The unit of each export a CSS form reads, so the runtime takes no other: CSS
 * converts `2em` over `/ 1px`, where Less reads it as 2. A read is in its
 * compile-time value's unit, `reads` as an argument or a `var()` in `form`
 * inside a larger one (`(@a * 2)`); one of no known unit is in the unit its slot
 * reads: the unit the form divides it by (`var(--a, var(--y)) / 100%`), a number
 * as an operand or in `sqrt()`, a sibling's unit in `min()` ({@link slotUnit}),
 * two such units being `eval/expose-unit-conflict`. A `%` export is its ratio's
 * ({@link noteRatio}) (docs/architecture/core/spec/R8-browser-runtime.md).
 */
export function recordUnits(e: ExposedLane<unknown>, reads: ReadonlyArray<{ name: string; value: ValueGroup }>, { node, called }: Pick<Made, 'node' | 'called'>, form: EvalValue): void {
  const runtime = e.s.exports.runtime!;
  noteUnits(runtime, reads);
  formUnits(runtime, form, undefined, false, (name, unit) => {
    const had = runtime.units.get(name);
    if (had === undefined) {
      runtime.units.set(name, unit);
      runtime.slots.set(name, called);
    } else if (had !== unit && runtime.slots.has(name)) {
      throw ERR.exposeUnitConflict({ node, ...callSiteLocation(node, e.s), meta: { name, fn: called, unit: unitWord(unit), other: runtime.slots.get(name) ?? 'another function', otherUnit: unitWord(had) } });
    }
  });
}

/** Each of `reads` is taken in its compile-time value's unit alone. */
export function noteUnits(runtime: ExportRuntime, reads: ReadonlyArray<{ name: string; value: ValueGroup }>): void {
  for (const { name, value } of reads) {
    if (isDimension(value) && !runtime.ratios.has(name)) {
      runtime.units.set(name, value.unit);
    }
  }
}

/**
 * The operands of math over an export's read, a plain number beside a unit in that
 * unit, as Less computes the known values: `(@gap + 1)` of `@gap: 4px` is
 * `calc(var(--gap, 4px) + 1px)`. CSS adds no number to a length (css-values-4
 * §10.9). `%` drops the unit instead, as its result is in the dividend's. The
 * math is right only in the units the compile saw, so `set()` takes no other
 * ({@link noteUnits}).
 */
export function inOneUnit(e: ExposedLane<unknown>, op: string, left: Value, right: Value, keeps: boolean): readonly [Value, Value] {
  if (keeps || e.s.exports.runtime === undefined || (op !== '+' && op !== '-' && op !== '%') || !(readsRatio(left) || readsRatio(right))) {
    return [left, right];
  }
  const [from, to] = [knownUnit(left), knownUnit(right)];
  if (from === undefined || to === undefined || from === to || (from !== '' && to !== '')) {
    return [left, right];
  }
  return from !== '' ? [left, inUnit('*', right, from)] : op === '%' ? [left, inUnit('/', right, to)] : [inUnit('*', left, to), right];
}

/** A number given `unit` (`*`), `1` as `1px` and `var(--n, 1)` as `var(--n, 1) * 1px`, or a value in `unit` as its number (`/`). */
const inUnit = (op: '*' | '/', v: Value, unit: string): Value =>
  isDimension(v) ? makeDimension(v.number, op === '*' ? unit : '') : mathOnDeferred(op, v, makeDimension(1, unit));

const unitWord = (unit: string): string => unit === '' ? 'a number' : unit === '%' ? 'a percentage' : `a value in ${unit}`;

/**
 * {@link recordUnits} of each export `var()` in `v`, `over` the unit of the divisor
 * it is under, an `operand` of math or not. One of no known unit (`@a: var(--y)`)
 * takes the unit its slot reads, `reads` it: the divisor's, or a number's as an
 * operand (`calc(h + var(--a, var(--y)))`); anywhere else the browser reads any value.
 */
function formUnits(runtime: ExportRuntime, v: EvalValue, over: string | undefined, operand: boolean, reads: (name: string, unit: string) => void): void {
  if (typeof v === 'string') {
    return;
  }
  if (isValueGroupArray(v) || v.type === 'List') {
    for (const item of isValueGroupArray(v) ? v : v.value) {
      formUnits(runtime, item, over, operand, reads);
    }
  } else if (v.type === 'Arithmetic') {
    const by = typeof v.right !== 'string' && isDimension(v.right) && v.right.unit !== '' ? v.right.unit : undefined;
    formUnits(runtime, v.left, by === undefined ? over : v.op === '/' ? by : v.op === '*' ? '' : over, true, reads);
    formUnits(runtime, v.right, over, true, reads);
  } else if (v.type === 'FunctionCall' && v.name !== 'var') {
    const slot = slotUnit(v.name, v.args);
    formUnits(runtime, v.args, slot ?? over, operand || slot !== undefined, reads);
  } else if (v.type === 'FunctionCall') {
    const [name, held] = groupItems(v.args);
    const key = name !== undefined && !isValueGroupArray(name) && name.type === 'Keyword' ? runtime.properties.get(name.text) : undefined;
    if (key === undefined || runtime.ratios.has(key)) {
      return;
    }
    if (isDimension(held)) {
      if (!runtime.units.has(key)) {
        runtime.units.set(key, held.unit);
      }
      return;
    }
    const unit = over ?? (operand ? '' : undefined);
    if (unit !== undefined) {
      reads(key, unit);
    }
  }
}

/** CSS math functions that read their arguments as numbers (css-values-4 §10.4–10.5). */
const NUMBER_SLOTS: ReadonlySet<string> = new Set(['sqrt', 'pow', 'exp', 'log', 'asin', 'acos', 'atan']);

/** CSS math functions whose arguments share one type (css-values-4 §10.2, §10.6–10.7). */
const SHARED_SLOTS: ReadonlySet<string> = new Set(['min', 'max', 'clamp', 'round', 'rem', 'mod', 'hypot', 'atan2']);

/** The unit a math function's arguments are read in: a number, or the unit of an argument that knows one. */
function slotUnit(name: string, args: ValueGroup): string | undefined {
  if (NUMBER_SLOTS.has(name)) {
    return '';
  }
  if (SHARED_SLOTS.has(name)) {
    for (const argument of groupItems(args)) {
      const unit = knownUnit(argument, true);
      if (unit !== undefined) {
        return unit;
      }
    }
  }
  return undefined;
}
