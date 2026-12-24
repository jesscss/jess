/**
 * Math on values a browser page knows (ledger A4): what `value-operate.ts`
 * computes of two numbers in one unit, or one in a unit and a plain one, and
 * nothing else, so a page bundles no unit table and no writer of kept math.
 * Each operator is its own function, so a page bundles those it uses.
 *
 * HARD MODULE BOUNDARY: the value domain.
 */
import { addExact, modExact, mulExact, subExact } from './decimal.js';
import { isValueGroupArray, type Dimension, type ValueGroup } from './value-eval.js';
import { makeDimension } from './value-factory.js';

/** `compute` of two numbers, a unit on the right taken only beside none, or the same one where `shared`. */
const math = (op: string, compute: (left: number, right: number) => number, shared: boolean) => (left: ValueGroup, right: ValueGroup): Dimension => {
  if (isValueGroupArray(left) || isValueGroupArray(right) || left.type !== 'Dimension' || right.type !== 'Dimension'
    || (right.unit !== '' && (op === '/' || (left.unit !== '' && (!shared || left.unit !== right.unit)))) || (right.number === 0 && (op === '/' || op === '%'))) {
    throw new TypeError(`The runtime does not compute \`${op}\` of these values: numbers in one unit.`);
  }
  return makeDimension(compute(left.number, right.number), op === '%' ? left.unit : left.unit || right.unit);
};

export const plus = /* @__PURE__ */ math('+', addExact, true);
export const minus = /* @__PURE__ */ math('-', subExact, true);
export const times = /* @__PURE__ */ math('*', mulExact, false);
export const over = /* @__PURE__ */ math('/', (left, right) => left / right, false);
export const modulo = /* @__PURE__ */ math('%', modExact, true);
