/**
 * Colour arithmetic (ledger V13), which the compile (`value-operate.ts`) and a
 * browser page (`page-math.ts`) share.
 *
 * HARD MODULE BOUNDARY: the value domain.
 */
import { HEX } from './color.js';
import type { Color, Dimension } from './value-eval.js';
import { colorRawRgb, makeColorRgb } from './value-factory.js';

/**
 * `compute` per channel of a colour with a colour, or with a number as each
 * channel, whose unit is not read (`#ff0000 + 10px` is `#ff0a0a`); the alphas of
 * two colours compose. The result is a new colour with no authored spelling, so
 * it prints as hex whatever format its operands were written in.
 */
export function colorWith(compute: (left: number, right: number) => number, a: Color | Dimension, b: Color | Dimension): Color {
  const [left, right] = [a, b].map(v => v.type === 'Color' ? colorRawRgb(v) : [v.number, v.number, v.number] as const);
  const [from, to] = [a, b].map(v => v.type === 'Color' ? v.alpha : 1);
  return makeColorRgb(
    [compute(left![0], right![0]), compute(left![1], right![1]), compute(left![2], right![2])],
    b.type === 'Color' ? from! * (1 - to!) + to! : from!,
    HEX
  );
}
