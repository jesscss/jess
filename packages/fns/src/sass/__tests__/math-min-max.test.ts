import { describe, it, expect } from 'vitest';
import { dimension, keyword, type Dimension } from '@jesscss/core';
import { sassMinMax } from '../math/min-max.js';

/**
 * Sass `min()`/`max()` — faithful to dart-sass, fold artifacts included.
 *
* Oracles: sass-spec `core_functions/math/{min,max}.hrx` (installed under
 * `packages/syntax/scss/scss-parser/node_modules/sass-spec`) where it covers the case,
* dart-sass 1.101.0 directly where it does not — marked `[binary]`.
 *
 * `ce4e942c1` claimed spec verification for a body with no unitless rule at
 * all, which § `units/and_unitless` would have caught. Its citations are not
 * trustworthy; these were re-checked.
 */
const run = (isMin: boolean, strict: boolean, ...args: Dimension[]) =>
  sassMinMax(isMin, args, strict);

describe('Sass min()/max()', () => {
  it('spec § three_args / units/same / units/compatible', () => {
    expect(run(true, true, dimension(3), dimension(1), dimension(2))).toMatchObject({ number: 1 });
    expect(run(false, true, dimension(3), dimension(1), dimension(2))).toMatchObject({ number: 3 });
    expect(run(true, true, dimension(6, 'px'), dimension(2, 'px'), dimension(10, 'px')))
      .toMatchObject({ number: 2, unit: 'px' });
    expect(run(true, true, dimension(1, 'px'), dimension(1, 'in'), dimension(1, 'cm')))
      .toMatchObject({ number: 1, unit: 'px' });
  });

  it('spec § units/and_unitless — a unitless operand compares on DISPLAY numbers', () => {
    expect(run(true, true, dimension(2, 'px'), dimension(1))).toMatchObject({ number: 1, unit: '' });

    /*
     * [binary] No conversion once a unitless operand appears: 1in does NOT
     * become 96. This is the divergence from Less, which answers 1in.
     */
    expect(run(false, false, dimension(1, 'px'), dimension(1, 'in'), dimension(2)))
      .toMatchObject({ number: 2, unit: '' });
    expect(run(true, false, dimension(1, 'px'), dimension(1, 'in'), dimension(2)))
      .toMatchObject({ number: 1, unit: 'px' });

    // [binary]
    expect(run(false, false, dimension(1, 'px'), dimension(2, 'px'), dimension(3)))
      .toMatchObject({ number: 3, unit: '' });
    expect(run(true, false, dimension(1, '%'), dimension(2), dimension(3, '%')))
      .toMatchObject({ number: 1, unit: '%' });
    expect(run(false, false, dimension(1, '%'), dimension(2), dimension(3, '%')))
      .toMatchObject({ number: 3, unit: '%' });
  });

  it('[binary] reproduces the FOLD-ORDER artifact: min succeeds where max fails', () => {
    /*
     * Identical arguments, opposite outcomes, because the running winner goes
     * unitless immediately for min and stays 6em for max. dart-sass does this;
     * a set-wide compatibility check would fail both, which is tidier and wrong.
     */
    const list: Dimension[] = [
      dimension(6, 'em'), dimension(5), dimension(4, 'ex'),
      dimension(3), dimension(2, 'pt'), dimension(1)
    ];
    expect(run(true, false, ...list)).toMatchObject({ number: 1, unit: '' });
    expect(() => run(false, false, ...list)).toThrow('have incompatible units');

    expect(run(true, false, dimension(6, 'em'), dimension(5), dimension(4, 'ex')))
      .toMatchObject({ number: 4, unit: 'ex' });
  });

  it('[binary] fails when two unit-bearing operands actually meet', () => {
    expect(() => run(false, false, dimension(1, 'px'), dimension(2, 'em')))
      .toThrow('1px and 2em have incompatible units.');
    expect(() => run(true, false, dimension(6, 'em'), dimension(4, 'ex'), dimension(2, 'pt')))
      .toThrow('have incompatible units');
    expect(() => run(true, false, dimension(1, 'px'), dimension(1, '%')))
      .toThrow('have incompatible units');
  });

  it('spec § error/too_few_args and § error/type — module wording vs global', () => {
    expect(() => sassMinMax(true, [], true)).toThrow('At least one argument must be passed.');
    expect(() => sassMinMax(true, [], false)).toThrow('min() requires at least one argument');
    expect(() => sassMinMax(true, [dimension(1), keyword('c')], true))
      .toThrow('c is not a number.');
    expect(() => sassMinMax(true, [dimension(1), keyword('c')], false))
      .toThrow('min() requires numeric arguments');
  });

  it('spec § global/trailing_comma — list flattening', () => {
    expect(sassMinMax(true, [[dimension(1, 'px'), dimension(2, 'px')]], false))
      .toMatchObject({ number: 1, unit: 'px' });
  });
});
