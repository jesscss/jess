/**
 * `sass:math` — the value-domain port (predicates).
 *
 * Every expectation is a sass-spec case (sass-spec
 * `f282e3844db9889a0747b810898f67571272e8e5`, vendored in `node_modules`),
 * cited by hrx file + section. Where sass-spec is silent the case is marked and
 * was run against dart-sass 1.101.0 (`packages/jess/node_modules/.bin/sass`).
 *
* These call the `Fn` bodies directly: there is no SCSS render-and-compare
* harness for `spec/core_functions/**`. The vendored sass-spec cache is
 * PARSE-only (`packages/syntax/scss/scss-parser/scripts/materialize-sass-spec-cache.cjs`
* keeps `input.scss` and drops `output.css`), and no Sass function registry is
 * wired into the compiler yet.
 */
import type { Dimension } from '@jesscss/core';
import { dimension } from '@jesscss/core';
import { describe, it, expect } from 'vitest';
import { abs } from '../../shared/index.js';
import { isUnitless, unitless } from '../math/is-unitless.js';
import { compatible, comparable } from '../math/compatible.js';
import { call } from '../../__tests__/harness.js';

/** A `1px * 1em`-style arithmetic result, which carries an explicit unit multiset. */
const compound = (
  number: number,
  unit: string,
  numerator: readonly string[],
  denominator: readonly string[]
): Dimension => ({ ...dimension(number, unit), numerator, denominator });

describe('sass:math — abs', () => {
  it('spec core_functions/global/math.hrx § abs (genuinely shared with Less)', () => {
    expect(call(abs, dimension(-1))).toMatchObject({ type: 'Dimension', number: 1, unit: '' });
    expect(call(abs, dimension(-10, 'px'))).toMatchObject({ type: 'Dimension', number: 10, unit: 'px' });
  });
});

describe('sass:math — is-unitless / unitless', () => {
  it('spec core_functions/math/unitless.hrx § unitless', () => {
    expect(call(isUnitless, dimension(1))).toMatchObject({ type: 'Bool', value: true });
  });

  it('spec core_functions/math/unitless.hrx § numerator', () => {
    expect(call(isUnitless, dimension(1, 'px'))).toMatchObject({ type: 'Bool', value: false });
  });

  it('spec core_functions/math/unitless.hrx § denominator — math.is-unitless(1/1px)', () => {
    expect(call(isUnitless, compound(1, 'px', [], ['px']))).toMatchObject({ type: 'Bool', value: false });
  });

  it('spec core_functions/math/unitless.hrx § numerator_and_denominator — math.is-unitless(1px/1em)', () => {
    expect(call(isUnitless, compound(1, 'px', ['px'], ['em']))).toMatchObject({ type: 'Bool', value: false });
  });

  it('treats % as a unit (dart-sass 1.101.0: unitless(10%) → false)', () => {
    expect(call(isUnitless, dimension(50, '%'))).toMatchObject({ type: 'Bool', value: false });
  });

  it('spec core_functions/math/unitless.hrx § error/wrong_name — module and global names differ', () => {
    expect(isUnitless.name).toBe('is-unitless');
    expect(unitless.name).toBe('unitless');
  });

  it('spec core_functions/global/math.hrx § unitless', () => {
    expect(call(unitless, dimension(1))).toMatchObject({ type: 'Bool', value: true });
  });
});

describe('sass:math — compatible / comparable', () => {
  it('spec core_functions/math/comparable.hrx § unitless/to_unitless', () => {
    expect(call(compatible, dimension(1), dimension(2))).toMatchObject({ value: true });
  });

  it('spec core_functions/math/comparable.hrx § unitless/to_unit', () => {
    expect(call(compatible, dimension(1), dimension(2, 'px'))).toMatchObject({ value: true });
    expect(call(compatible, dimension(2, 'px'), dimension(1))).toMatchObject({ value: true });
  });

  it('spec core_functions/math/comparable.hrx § unit/to_same', () => {
    expect(call(compatible, dimension(1, 'px'), dimension(2, 'px'))).toMatchObject({ value: true });
  });

  it('spec core_functions/math/comparable.hrx § unit/to_compatible', () => {
    expect(call(compatible, dimension(1, 'px'), dimension(2, 'in'))).toMatchObject({ value: true });
  });

  it('spec core_functions/math/comparable.hrx § unit/to_different', () => {
    expect(call(compatible, dimension(1, 'px'), dimension(2, 'em'))).toMatchObject({ value: false });
  });

  it('spec core_functions/math/comparable.hrx § unit/to_inverse — math.compatible(1px, 1/1px)', () => {
    expect(call(compatible, dimension(1, 'px'), compound(1, 'px', [], ['px']))).toMatchObject({ value: false });
  });

  it('separates conversion groups (dart-sass 1.101.0: comparable(1s, 1px) → false)', () => {
    expect(call(compatible, dimension(1, 's'), dimension(1, 'px'))).toMatchObject({ value: false });
  });

  it('treats % as its own group (dart-sass 1.101.0: comparable(1%, 1px) → false, comparable(1%, 2%) → true)', () => {
    expect(call(compatible, dimension(1, '%'), dimension(1, 'px'))).toMatchObject({ value: false });
    expect(call(compatible, dimension(1, '%'), dimension(2, '%'))).toMatchObject({ value: true });
  });

  it('spec core_functions/math/comparable.hrx § error/wrong_name — module and global names differ', () => {
    expect(compatible.name).toBe('compatible');
    expect(comparable.name).toBe('comparable');
  });

  it('spec core_functions/global/math.hrx § comparable', () => {
    expect(call(comparable, dimension(1, 'px'), dimension(1, 'in'))).toMatchObject({ value: true });
  });
});
