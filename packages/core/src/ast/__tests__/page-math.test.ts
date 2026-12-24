import { describe, expect, it } from 'vitest';
import { minus, modulo, over, plus, times } from '../page-math.js';
import { DEFAULT_MODES } from '../value-eval.js';
import { makeDimension } from '../value-factory.js';
import { operate } from '../value-operate.js';

const operators = [['+', plus], ['-', minus], ['*', times], ['/', over], ['%', modulo]] as const;
const numbers = [0, 1, -2.5, 0.1, 0.2, 7, 1e-7, 1234.5678];
const units = ['', 'px', '%', 'em'];
const values = units.flatMap(unit => numbers.map(number => makeDimension(number, unit)));

describe('the math a page computes', () => {
  it.each(operators)('%s is what the compile computes, or is refused', (op, page) => {
    let computed = 0;
    for (const left of values) {
      for (const right of values) {
        let result;
        try {
          result = page(left, right);
        } catch (error) {
          expect(error).toBeInstanceOf(TypeError);
          continue;
        }
        computed++;
        expect(result, `${left.bytes} ${op} ${right.bytes}`).toMatchObject({ bytes: operate(op, left, right, DEFAULT_MODES).bytes });
      }
    }
    expect(computed).toBeGreaterThan(numbers.length * numbers.length);
  });
});
