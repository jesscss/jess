/**
 * A css-values-4 §10 math function over known numbers, computed for a built-in
 * that asks for a number (`@less.ceil(min(1px, 2px))`, ledger V38). It computes
 * as CSS does: arguments of one type, and no result where CSS has none.
 *
 * Not imported by the evaluator: a dialect's plugin gives it to
 * `buildEvaluator`, so a page's bundle, which computes no authored call, is
 * without it.
 *
 * HARD MODULE BOUNDARY: the value domain.
 */
import { isValueGroupArray, type Dimension, type FunctionCall, type ValueGroup } from './value-eval.js';
import { makeDimension } from './value-factory.js';
import { groupItems } from './value-list.js';
import { convertValue, convertible, groupOf } from './value-units.js';

/**
 * How few and how many arguments a function takes; what they are, a number or an
 * angle where they need not only be of one type; the unit of the result, `one`
 * being one of the arguments and `same` their unit; and the value.
 */
type Rule = readonly [least: number, most: number, takes: 'any' | 'number' | 'angle', gives: 'one' | 'same' | 'deg' | '', compute: (...args: number[]) => number];

const DEGREES = 180 / Math.PI;

const RULES: ReadonlyMap<string, Rule> = new Map<string, Rule>([
  ['min', [1, Infinity, 'any', 'one', Math.min]],
  ['max', [1, Infinity, 'any', 'one', Math.max]],
  ['clamp', [3, 3, 'any', 'one', (least, value, most) => Math.max(least, Math.min(value, most))]],

  /* `round()` by its strategy, `nearest` when it names none (§10.3): half way is up. */
  ['nearest', [2, 2, 'any', 'same', (a, step) => Math.floor(a / step + 0.5) * step]],
  ['up', [2, 2, 'any', 'same', (a, step) => Math.ceil(a / step) * step]],
  ['down', [2, 2, 'any', 'same', (a, step) => Math.floor(a / step) * step]],
  ['to-zero', [2, 2, 'any', 'same', (a, step) => Math.trunc(a / step) * step]],
  ['mod', [2, 2, 'any', 'same', (a, b) => a - b * Math.floor(a / b)]],
  ['rem', [2, 2, 'any', 'same', (a, b) => a % b]],
  ['abs', [1, 1, 'any', 'same', Math.abs]],
  ['hypot', [1, Infinity, 'any', 'same', Math.hypot]],
  ['sign', [1, 1, 'any', '', Math.sign]],
  ['atan2', [2, 2, 'any', 'deg', (y, x) => Math.atan2(y, x) * DEGREES]],
  ['asin', [1, 1, 'number', 'deg', value => Math.asin(value) * DEGREES]],
  ['acos', [1, 1, 'number', 'deg', value => Math.acos(value) * DEGREES]],
  ['atan', [1, 1, 'number', 'deg', value => Math.atan(value) * DEGREES]],
  ['sin', [1, 1, 'angle', '', Math.sin]],
  ['cos', [1, 1, 'angle', '', Math.cos]],
  ['tan', [1, 1, 'angle', '', Math.tan]],
  ['sqrt', [1, 1, 'number', '', Math.sqrt]],
  ['pow', [2, 2, 'number', '', Math.pow]],
  ['exp', [1, 1, 'number', '', Math.exp]],
  ['log', [1, 2, 'number', '', (value, base = Math.E) => Math.log(value) / Math.log(base)]]
]);

/** The strategy a `round()` opens with. */
const strategyOf = (value: ValueGroup | undefined): string | undefined =>
  value !== undefined && !isValueGroupArray(value) && value.type === 'Keyword' ? value.value.toLowerCase() : undefined;

/** The value of `call`, whose arguments `known` reads, or `undefined` when one has none or CSS math does not type them. */
export function knownMath(call: FunctionCall, known: (argument: ValueGroup) => Dimension | undefined): Dimension | undefined {
  const name = call.name.toLowerCase();
  const strategy = name === 'round' ? strategyOf(groupItems(call.args)[0]) : undefined;
  const items = groupItems(call.args).slice(strategy === undefined ? 0 : 1);
  const args: Dimension[] = [];
  for (const item of items) {
    const value = known(item);
    if (value === undefined) {
      return undefined;
    }
    args.push(value);
  }
  const first = args[0];
  if (name === 'round' && first?.unit === '' && args.length === 1) {
    args.push(makeDimension(1, ''));
  }
  const rule = RULES.get(name === 'round' ? strategy ?? 'nearest' : name);
  if (rule === undefined || first === undefined || args.length < rule[0] || args.length > rule[1]) {
    return undefined;
  }
  const [, , takes, gives, compute] = rule;
  const unit = takes === 'any' ? first.unit : takes === 'angle' && groupOf(first.unit) === groupOf('rad') ? 'rad' : '';
  if (!args.every(arg => convertible(arg.unit, unit))) {
    return undefined;
  }
  const numbers = args.map(arg => convertValue(arg.number, arg.unit, unit));
  const out = compute(...numbers);
  return !Number.isFinite(out) ? undefined : gives === 'one' ? args[numbers.indexOf(out)] : makeDimension(out, gives === 'same' ? unit : gives);
}
