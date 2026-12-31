/**
 * Cross-unit dimension arithmetic (E2) — a faithful port of less.js `Dimension.operate`.
 *
 * Ground truth is `less@4.6.7` run with `math: 'parens-division'` (the default paren
 * math the alpha corpus assumes). Cross-unit `*`/`/` and incompatible `+`/`-` COMPUTE
 * (they do NOT throw or fall back to `calc()`): they keep the LHS unit, converting a
 * compatible RHS first, and cancel the numerator/denominator multiset so a chained
 * op resolves the surviving unit (`8cats * 9dogs / 4cats` → `18dogs`).
 *
 * That port is now the `loose` rung. §4.7 / V18 put every operation `strict`
 * REJECTS — a non-convertible `+`/`-`, or a composed unit CSS cannot express
 * (a product, a reciprocal, a surviving ratio) — on a three-rung ladder: `loose`
 * folds like 4.x, the default `preserve` keeps a `+`/`-` as `calc(…)` and writes
 * a unit CSS does not have as its number, `strict` rejects both — so the rows below
 * name the mode they assert rather than assuming one answer.
 */
import { describe, expect, it } from 'vitest';
import { groupAsWritten, isUnexpressible, operate, preservedUnitClashes, validateFinalUnits } from '../value-operate.js';
import { makeBlock, makeDimension, makeKeyword, makeList } from '../value-factory.js';
import { UnitArithmeticError } from '../value-eval.js';
import type { EvalModes, Value } from '../value-eval.js';

const PRESERVE: EvalModes = { unitMode: 'preserve' };
const LOOSE: EvalModes = { unitMode: 'loose' };
const STRICT: EvalModes = { unitMode: 'strict' };

const dim = (n: number, u = ''): Value => makeDimension(n, u);
const bytesOf = (op: string, a: Value, b: Value, m = PRESERVE) => operate(op, a, b, m).raw;

describe('cross-unit arithmetic — parens-division (unit algebra vs less@4.6.7; digits per DD F6)', () => {
  it('division of incompatible units: every mode writes the number, and .scss keeps the ratio as calc (V18)', () => {
    expect(bytesOf('/', dim(4, 'em'), dim(2, 'cm'), LOOSE)).toBe('2em');
    expect(bytesOf('/', dim(14, 'px'), dim(1.4, 'em'), LOOSE)).toBe('10px');
    expect(bytesOf('/', dim(2, 'px'), dim(3, 's'), LOOSE)).toBe('0.6666666667px');

    /*
     * `em/cm` is no unit CSS has: strict rejects it at the boundary, and preserve
     * writes the number and warns there. A browser would drop `calc(4em / 2cm)`.
     */
    expect(bytesOf('/', dim(4, 'em'), dim(2, 'cm'))).toBe('2em');
    expect(bytesOf('/', dim(14, 'px'), dim(1.4, 'em'))).toBe('10px');
    expect(bytesOf('/', dim(2, 'px'), dim(3, 's'))).toBe('0.6666666667px');
    expect(operate('/', dim(4, 'em'), dim(2, 'cm'), PRESERVE, true).raw).toBe('calc(4em / 2cm)');
  });

  /* §4.7 — a PRODUCT of two united operands is an area, and CSS has no area unit. */
  it('a unit product is written as its number, and .scss keeps it as calc', () => {
    expect(bytesOf('*', dim(4, 'em'), dim(2, 'cm'))).toBe('8em');
    expect(bytesOf('*', dim(2, 'px'), dim(3, 'px'))).toBe('6px');
    expect(operate('*', dim(2, 'px'), dim(3, 'px'), PRESERVE, true).raw).toBe('calc(2px * 3px)');
    expect(bytesOf('*', dim(4, 'em'), dim(2, 'cm'), LOOSE)).toBe('8em');
    expect(bytesOf('*', dim(2, 'px'), dim(3, 'px'), LOOSE)).toBe('6px');
  });

  it('writes percentage products as their number', () => {
    expect(bytesOf('*', dim(100, '%'), dim(100, '%'))).toBe('10000%');
    expect(bytesOf('*', dim(100, '%'), dim(100, '%'), LOOSE)).toBe('10000%');
  });

  /*
   * §4 row g2. Like units CANCEL, and the cancelled result is a genuine unitless
   * number in EVERY mode — reaching for `backupUnit` there would re-attach a unit
   * the value no longer carries. less.js answers `4px`; that is the one row of
   * this file where every mode diverges from it, because the divergence is the
   * ruling rather than a mode.
   */
  it('same-unit division cancels to a unitless number in every mode', () => {
    expect(bytesOf('/', dim(8, 'px'), dim(2, 'px'))).toBe('4');
    expect(bytesOf('/', dim(4, 'em'), dim(2, 'em'))).toBe('2');
    expect(bytesOf('/', dim(8, 'px'), dim(2, 'px'), LOOSE)).toBe('4');
    expect(bytesOf('/', dim(8, 'px'), dim(2, 'px'), STRICT)).toBe('4');
  });

  it('numerator/denominator cancel across a chain, in EVERY mode', () => {
    /*
     * (8cats * 9dogs) / 4cats → 18dogs, and `preserve` is not an exception.
     *
     * The intermediate `8cats * 9dogs` has no CSS unit, but it is a computed
     * dimension carrying 72 and the multiset `cats·dogs`, so dividing by `4cats`
     * cancels `cats` and lands on a plain, expressible `18dogs`.
     *
     * An earlier revision made `preserve` DECLINE the intermediate, returning an
     * opaque `calc(8cats * 9dogs)` keyword. That answered `calc(8cats * 9dogs /
     * 4cats)` here — a chain that can never cancel, because the magnitude and the
     * multiset were thrown away at the first unexpressible step.
     */
    const prod = operate('*', dim(8, 'cats'), dim(9, 'dogs'), LOOSE);
    expect(bytesOf('/', prod, dim(4, 'cats'), LOOSE)).toBe('18dogs');
    expect(bytesOf('/', operate('*', dim(8, 'cats'), dim(9, 'dogs'), PRESERVE), dim(4, 'cats')))
      .toBe('18dogs');
  });

  it('an unexpressible intermediate still cancels back to an expressible unit', () => {
    // `1px * 1px` is an area with no CSS unit; `/ 1px` returns it to a length.
    const area = operate('*', dim(1, 'px'), dim(1, 'px'), PRESERVE);
    expect(area.raw).toBe('1px');
    expect(bytesOf('/', area, dim(1, 'px'))).toBe('1px');
  });

  it('math on a value CSS has no unit for reads it as its number, never as an invalid calc', () => {
    const ratio = operate('/', dim(2, 'em'), dim(1, 'px'), PRESERVE); // 2em
    const product = operate('*', dim(2, 'em'), dim(1, 'px'), PRESERVE); // 2em
    expect(bytesOf('+', ratio, dim(20))).toBe('22em');
    expect(bytesOf('+', dim(20), ratio)).toBe('22em');
    expect(bytesOf('-', dim(3, 'em'), product)).toBe('1em');
    expect(bytesOf('+', product, dim(1, 'vw'))).toBe('calc(2em + 1vw)');

    // each still warns, a chain on it too
    for (const value of [operate('-', dim(3, 'em'), product), operate('+', product, dim(1, 'vw')), operate('*', operate('-', dim(3, 'em'), product), dim(2))]) {
      expect(isUnexpressible(value), value.raw).toBe(true);
    }

    // `.scss` keeps the math
    expect(operate('-', dim(3, 'em'), operate('*', dim(2, 'em'), dim(1, 'px'), PRESERVE, true), PRESERVE, true).raw).toBe('calc(3em - 2em * 1px)');

    // an additive preserved operand keeps its grouping when spliced
    const sum = operate('+', dim(1, 'px'), dim(3, 'em'), PRESERVE); // calc(1px + 3em)
    expect(bytesOf('-', dim(10, 'cm'), sum)).toBe('calc(10cm - (1px + 3em))');

    expect(bytesOf('/', dim(20), product)).toMatch(/^10(em|px)$/);
    expect(bytesOf('*', dim(20), product)).toBe('40em');
  });

  it('addition/subtraction convert a compatible RHS in every mode', () => {
    expect(bytesOf('+', dim(20, 'mm'), dim(1, 'cm'))).toBe('30mm');
    expect(bytesOf('+', dim(90, 'deg'), dim(0.25, 'turn'))).toBe('180deg');
    expect(bytesOf('+', dim(20, 'mm'), dim(1, 'cm'), LOOSE)).toBe('30mm');
    expect(bytesOf('+', dim(20, 'mm'), dim(1, 'cm'), STRICT)).toBe('30mm');

    /*
     * A zero RHS converts like any other: convertibility is decided by unit
     * group, never by whether the converted magnitude happened to change.
     */
    expect(bytesOf('+', dim(1, 'cm'), dim(0, 'mm'))).toBe('1cm');
    expect(bytesOf('+', dim(1, 'cm'), dim(0, 'mm'), STRICT)).toBe('1cm');
    expect(bytesOf('-', dim(90, 'deg'), dim(0, 'turn'), STRICT)).toBe('90deg');
  });

  it('non-convertible addition/subtraction: loose adds raw magnitudes, preserve keeps calc (V18)', () => {
    expect(bytesOf('+', dim(1, 'px'), dim(1, 'em'), LOOSE)).toBe('2px');
    expect(bytesOf('-', dim(100, '%'), dim(10, 'px'), LOOSE)).toBe('90%');

    // The canonical calc() case: `1px + 3em` is not 4px in any browser.
    expect(bytesOf('+', dim(1, 'px'), dim(3, 'em'))).toBe('calc(1px + 3em)');
    expect(bytesOf('-', dim(100, '%'), dim(10, 'px'))).toBe('calc(100% - 10px)');
  });

  it('unitless operands adopt the other operand unit', () => {
    expect(bytesOf('/', dim(100, '%'), dim(4))).toBe('25%');
    expect(bytesOf('*', dim(42, 'octocats'), dim(10))).toBe('420octocats');

    /*
     * §4 row h — EXCEPT a unitless NUMERATOR over a united denominator, whose
     * result is a reciprocal unit. There is no `px⁻¹` in CSS.
     */
    expect(bytesOf('/', dim(5), dim(2, 'px'))).toBe('2.5px');
    expect(bytesOf('/', dim(5), dim(2, 'px'), LOOSE)).toBe('2.5px');
  });

  it('preserve is strict without the error: a number or a calc() where strict rejects, identical where it computes (V18)', () => {
    /*
     * strict rejects (at the operation or at the final boundary) → preserve
     * writes the number, or the calc() a browser can compute.
     */
    const rejected: ReadonlyArray<readonly [string, Value, Value, string]> = [
      ['/', dim(4, 'em'), dim(2, 'cm'), '2em'],
      ['*', dim(2, 'px'), dim(3, 's'), '6px'],
      ['+', dim(1, 'px'), dim(3, 'em'), 'calc(1px + 3em)'],
      ['-', dim(100, '%'), dim(10, 'px'), 'calc(100% - 10px)'],
      ['/', dim(5), dim(2, 'px'), '2.5px']
    ];
    for (const [op, a, b, spelled] of rejected) {
      expect(bytesOf(op, a, b, PRESERVE)).toBe(spelled);
      expect(() => validateFinalUnits(operate(op, a, b, STRICT), STRICT)).toThrow(UnitArithmeticError);
    }

    // strict computes → preserve computes the same bytes.
    const chain = (m: EvalModes) =>
      bytesOf('/', operate('*', dim(8, 'cats'), dim(9, 'dogs'), m), dim(4, 'cats'), m);
    expect(chain(PRESERVE)).toBe('18dogs');
    expect(chain(STRICT)).toBe('18dogs');
  });

  it('strict defers non-singular validation until final materialization', () => {
    const compound = operate('*', dim(2, 'px'), dim(3, 's'), STRICT);
    expect(compound.raw).toBe('6px');
    expect(() => validateFinalUnits(compound, STRICT)).toThrow(/Multiple units/);
  });

  it('strict allows intermediate units to cancel before final validation', () => {
    const first = operate('/', dim(10, 'px'), dim(5, 'em'), STRICT);
    const second = operate('/', first, dim(1, 'px'), STRICT);
    const third = operate('*', second, dim(3, 'em'), STRICT);
    const final = operate('*', third, dim(1, 'px'), STRICT);
    expect(final.raw).toBe('6px');
    expect(() => validateFinalUnits(final, STRICT)).not.toThrow();

    const unitless = operate('/', dim(1, 'px'), dim(1, 'px'), STRICT);
    expect(unitless.raw).toBe('1');
    expect(() => validateFinalUnits(unitless, STRICT)).not.toThrow();
  });

  it('validates every nested structural value group at the final boundary', () => {
    const compound = operate('*', dim(2, 'px'), dim(3, 's'), STRICT);
    const nested = makeBlock([
      makeDimension(1, 'px'),
      makeList([makeDimension(2, 'px'), compound], ',')
    ], 'square');

    expect(() => validateFinalUnits(nested, STRICT)).toThrow(/Multiple units/);
  });

  it('strict still rejects incompatible additive units immediately', () => {
    expect(() => operate('+', dim(1, 'px'), dim(1, 'em'), STRICT)).toThrow(/Incompatible units/);
  });

  it('a strict diagnostic names the whole unit multiset, not its display unit', () => {
    const product = operate('*', dim(1, 'px'), dim(1, 'em'), STRICT);
    expect(() => validateFinalUnits(product, STRICT)).toThrow('Bad unit: em*px');
    const ratio = operate('/', dim(1, 'px'), dim(3, 'em'), STRICT);
    expect(() => validateFinalUnits(ratio, STRICT)).toThrow('Bad unit: px/em');

    const squared = operate('*', dim(1, 'px'), dim(2, 'px'), STRICT);
    const mixed = operate('*', dim(3, 'em'), dim(3, 'px'), STRICT);
    expect(() => operate('+', squared, mixed, STRICT)).toThrow('Bad units: \'px*px\' and \'em*px\'.');
  });
});

/*
 * Owner 2026-10-06 (ledger V27): a unitless number added to or subtracted from a
 * dimension with a unit adopts that unit in every mode, `strict` included, as
 * Less 4.x `strictUnits` and dart-sass do. `strict` means only that two
 * different real units are an error.
 */
describe('a unitless number ± a dimension with a unit', () => {
  it('adopts the unit in every mode, and is no clash', () => {
    for (const m of [LOOSE, PRESERVE, STRICT]) {
      expect(bytesOf('+', dim(4), dim(3, 'px'), m)).toBe('7px');
      expect(bytesOf('-', dim(3, 'px'), dim(1), m)).toBe('2px');
      expect(bytesOf('-', dim(1.5), dim(1, 'rem'), m)).toBe('0.5rem');
      expect(bytesOf('+', dim(10), dim(5, '%'), m)).toBe('15%');
      expect(preservedUnitClashes.has(operate('+', dim(4), dim(3, 'px'), m))).toBe(false);
    }
  });

  it('two different real units stay a clash: preserve keeps calc(), strict raises, loose folds', () => {
    expect(bytesOf('+', dim(1, 'px'), dim(1, 'em'))).toBe('calc(1px + 1em)');
    expect(() => operate('+', dim(1, 'px'), dim(1, 'em'), STRICT)).toThrow(UnitArithmeticError);
    expect(bytesOf('+', dim(1, 'px'), dim(1, 'em'), LOOSE)).toBe('2px');
  });

  it('a unitless number added to a ratio takes the unit the ratio is written with', () => {
    const ratio = operate('/', dim(2, 'em'), dim(1, 'px'), PRESERVE);
    expect(bytesOf('+', ratio, dim(20))).toBe('22em');
  });

  it('an authored paren group keeps its parens around math kept as written, and only there', () => {
    const grouped = groupAsWritten(operate('+', makeKeyword('foo'), dim(1), PRESERVE));
    expect(grouped.raw).toBe('(foo + 1)');
    expect(operate('*', grouped, dim(2), PRESERVE).raw).toBe('(foo + 1) * 2');

    // A computed value is one value the parens no longer delimit.
    const computed = dim(7, 'px');
    expect(groupAsWritten(computed)).toBe(computed);
  });

  it('kept math chains as one calc() by precedence, never nesting one', () => {
    const kept = operate('+', dim(1, 'px'), dim(3, 'em'), PRESERVE);
    const scaled = operate('*', kept, dim(2), PRESERVE);
    expect(scaled.raw).toBe('calc((1px + 3em) * 2)');
    expect(operate('-', dim(10, 'px'), kept, PRESERVE).raw).toBe('calc(10px - (1px + 3em))');
    expect(operate('+', kept, dim(1, 'px'), PRESERVE).raw).toBe('calc(1px + 3em + 1px)');
    expect(operate('-', kept, dim(2, 'px'), PRESERVE).raw).toBe('calc(1px + 3em - 2px)');

    // The chain stays one clash, so the boundary still warns about it.
    expect(preservedUnitClashes.has(scaled)).toBe(true);
  });

  it('an authored paren group becomes the calc() parens, and a second one stays inside', () => {
    const kept = operate('+', dim(1, 'px'), dim(3, 'em'), PRESERVE);
    const grouped = groupAsWritten(kept);
    expect(grouped.raw).toBe('calc(1px + 3em)');
    expect(groupAsWritten(grouped).raw).toBe('calc((1px + 3em))');

    // The group keeps the author's precedence: `((1px + 3em) + 1px)`.
    expect(operate('+', grouped, dim(1, 'px'), PRESERVE).raw).toBe('calc((1px + 3em) + 1px)');
  });
});
