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

/**
 * What the custom property of `name` holds, from `value`, which it is declared
 * as, and the CSS that is `held` as: a percentage's ratio, which is returned, or
 * the value as written, a bare `0` given for it in the unit it has. No read
 * decides it, as another stylesheet of the page may read the variable otherwise.
 */
export function noteForm({ asWritten, ratios, units, zeros, written }: ExportRuntime, name: string, value: ValueGroup, held: ValueGroup): Value | undefined {
  const ratio = ratioOfHeld(held);
  if (ratio === undefined) {
    written.add(name);
  } else if (!asWritten.has(name)) {
    ratios.add(name);
    units.set(name, '%');
    return ratio;
  }
  if (isDimension(value)) {
    zeros.set(name, value.unit);
  }
  return undefined;
}

/**
 * The unit CSS reads each exposed variable of a step in, from `reads`, which
 * the step was made from (docs/architecture/core/spec/R8-browser-runtime.md,
 * *Units*). A function's form, and math that gave a number a unit, is right
 * only in the unit the compile saw, as CSS converts `2em` over `/ 1px`, where
 * Less reads it as 2: the runtime takes no other. A variable whose value has no
 * known unit (`@a: var(--y)`) is read in the unit its slot in the form is
 * ({@link slotOf}), two being `eval/expose-unit-conflict`.
 */
export function recordUnits(e: ExposedLane<unknown>, reads: ReadonlyArray<{ name: string; value: ValueGroup }>, { node, called, css }: Pick<Made, 'node' | 'called' | 'css'>): void {
  const { ratios, units, slots } = e.s.exports.runtime!;
  for (const { name, value } of reads) {
    const known = isDimension(value) ? value.unit : undefined;
    const unit = known ?? (css === undefined ? undefined : slotOf(css, `--${name}`));
    if (unit === undefined || ratios.has(name)) {
      continue;
    }
    const had = units.get(name);
    if (known === undefined && had !== undefined && had !== unit && slots.has(name)) {
      throw ERR.exposeUnitConflict({ node, ...callSiteLocation(node, e.s), meta: { name, fn: called, unit: unitWord(unit), other: slots.get(name) ?? 'another function', otherUnit: unitWord(had) } });
    }
    if (known !== undefined || had === undefined) {
      units.set(name, unit);
    }
    if (known === undefined && !slots.has(name)) {
      slots.set(name, called);
    }
  }
}

/**
 * The operands of math over an export's read, a plain number beside a unit in that
 * unit, as Less computes the known values: `(@gap + 1)` of `@gap: 4px` is
 * `calc(var(--gap, 4px) + 1px)`. CSS adds no number to a length (css-values-4
 * §10.9). `%` drops the unit instead, as its result is in the dividend's.
 */
export function inOneUnit(e: ExposedLane<unknown>, op: string, left: Value, right: Value): readonly [Value, Value] {
  if (e.s.exports.runtime === undefined || (op !== '+' && op !== '-' && op !== '%') || !(readsRatio(left) || readsRatio(right))) {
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
 * The unit a form reads `property` in: that of the divisor it is under (`over`,
 * `var(--a, var(--y)) / 100%`), a number as an `operand` of math
 * (`calc(h + var(--a, var(--y)))`), or its function's ({@link slotUnit}).
 * Undefined anywhere else, where the browser reads any value.
 */
function slotOf(v: EvalValue, property: string, over?: string, operand = false): string | undefined {
  if (typeof v === 'string') {
    return undefined;
  }
  if (isValueGroupArray(v) || v.type === 'List') {
    return firstOf(isValueGroupArray(v) ? v : v.value, item => slotOf(item, property, over, operand));
  }
  if (v.type === 'Arithmetic') {
    const by = typeof v.right !== 'string' && isDimension(v.right) && v.right.unit !== '' ? v.right.unit : undefined;
    return slotOf(v.left, property, by === undefined ? over : v.op === '/' ? by : v.op === '*' ? '' : over, true) ?? slotOf(v.right, property, over, true);
  }
  if (v.type !== 'FunctionCall') {
    return undefined;
  }
  if (v.name === 'var') {
    const [name] = groupItems(v.args);
    return name !== undefined && !isValueGroupArray(name) && name.type === 'Keyword' && name.value === property ? over ?? (operand ? '' : undefined) : undefined;
  }
  const slot = slotUnit(v.name, v.args);
  return slotOf(v.args, property, slot ?? over, operand || slot !== undefined);
}

function firstOf<T>(items: readonly T[], of: (item: T) => string | undefined): string | undefined {
  for (const item of items) {
    const found = of(item);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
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
  return SHARED_SLOTS.has(name) ? firstOf(groupItems(args), argument => knownUnit(argument, true)) : undefined;
}
