import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/*
 * Ledger V35 (owner 2026-12-31): a comparison is a place where math can mean only
 * one thing, so the math on both of its sides computes in every math mode, in a
 * `when` guard and in `if()`, `boolean()`, `not()`, `and()`, `or()` alike, whatever
 * parens the author wrote around it. A slash list divides where comparing it as
 * written could not work: with a number, or for order. Two slash lists are equal
 * only as written: `2/4 = 1/2` is false, and so is `12px/1.5 = 16px/2`.
 * `isnumber(1 + 2)` takes any value, so its argument follows the math mode (V34).
 */
const MODES = ['always', 'parens-division', 'parens', 'strict'] as const;

async function output(source: string, mathMode: typeof MODES[number]): Promise<string> {
  const css = await new Compiler({ compile: { mathMode } }).renderString(source, { language: 'less', extension: '.less', suppressWarnings: true });
  return css.replace(/\s+/g, ' ').trim();
}

const guard = (condition: string): string =>
  `.m() when ${condition} { a: y } .m() when (default()) { a: n } .x { .m(); }`;
const value = (source: string): string => `.x { a: ${source}; }`;

/* `[label, source, always, parens-division, parens, strict]`, each the value of `.x { a }` */
const cases: ReadonlyArray<readonly [string, string, string, string, string, string]> = [
  ['when (1 + 2 = 3)', guard('(1 + 2 = 3)'), 'y', 'y', 'y', 'y'],
  ['when ((1 + 2) = 3)', guard('((1 + 2) = 3)'), 'y', 'y', 'y', 'y'],
  ['when (1 + 2 = 3) and (2 * 2 = 4)', guard('(1 + 2 = 3) and (2 * 2 = 4)'), 'y', 'y', 'y', 'y'],
  ['when not (1 + 2 = 3)', guard('not (1 + 2 = 3)'), 'n', 'n', 'n', 'n'],
  ['when (isnumber(1 + 2))', guard('(isnumber(1 + 2))'), 'y', 'y', 'n', 'n'],
  ['when (isnumber((1 + 2)))', guard('(isnumber((1 + 2)))'), 'y', 'y', 'y', 'y'],
  ['when (10px/2 = 5px)', guard('(10px/2 = 5px)'), 'y', 'y', 'y', 'y'],
  ['when ((10px/2) = 5px)', guard('((10px/2) = 5px)'), 'y', 'y', 'y', 'y'],
  ['when ((1 + 2 = 3))', guard('((1 + 2 = 3))'), 'y', 'y', 'y', 'y'],
  ['when (((1 + 2 = 3)))', guard('(((1 + 2 = 3)))'), 'y', 'y', 'y', 'y'],
  ['when not ((1 + 2 = 3))', guard('not ((1 + 2 = 3))'), 'n', 'n', 'n', 'n'],
  ['when ((1 + 2 = 3)) and ((2 * 2 = 4))', guard('((1 + 2 = 3)) and ((2 * 2 = 4))'), 'y', 'y', 'y', 'y'],
  ['when ((1 + 2 = 3)) and (2 * 2 = 4)', guard('((1 + 2 = 3)) and (2 * 2 = 4)'), 'y', 'y', 'y', 'y'],
  ['when (1 = 2), ((1 + 2 = 3))', guard('(1 = 2), ((1 + 2 = 3))'), 'y', 'y', 'y', 'y'],
  ['when (1 = 2), (1 + 2 = 3)', guard('(1 = 2), (1 + 2 = 3)'), 'y', 'y', 'y', 'y'],
  ['when ((1 + 2 = 3) and (2 * 2 = 4))', guard('((1 + 2 = 3) and (2 * 2 = 4))'), 'y', 'y', 'y', 'y'],
  ['when (1 + 2 = 3 and (2 * 2 = 4))', guard('(1 + 2 = 3 and (2 * 2 = 4))'), 'y', 'y', 'y', 'y'],
  ['when ((1 + 2 = 3 and 2 * 2 = 4))', guard('((1 + 2 = 3 and 2 * 2 = 4))'), 'y', 'y', 'y', 'y'],
  ['if((1 + 2 = 3), y, n)', value('if((1 + 2 = 3), y, n)'), 'y', 'y', 'y', 'y'],
  ['if(1 + 2 = 3, y, n)', value('if(1 + 2 = 3, y, n)'), 'y', 'y', 'y', 'y'],
  ['if((1 + 2) = 3, y, n)', value('if((1 + 2) = 3, y, n)'), 'y', 'y', 'y', 'y'],
  ['(if(1 + 2 = 3, y, n))', value('(if(1 + 2 = 3, y, n))'), 'y', 'y', 'y', 'y'],
  ['if((1 + 2 = 3) and (2 * 2 = 4), y, n)', value('if((1 + 2 = 3) and (2 * 2 = 4), y, n)'), 'y', 'y', 'y', 'y'],
  ['if(not (1 + 2 = 3), y, n)', value('if(not (1 + 2 = 3), y, n)'), 'n', 'n', 'n', 'n'],
  ['if((10px/2 = 5px), y, n)', value('if((10px/2 = 5px), y, n)'), 'y', 'y', 'y', 'y'],
  ['if(10px/2 = 5px, y, n)', value('if(10px/2 = 5px, y, n)'), 'y', 'y', 'y', 'y'],
  ['statement if((1 + 2 = 3), {…}, {…})', '.x { if((1 + 2 = 3), { a: y }, { a: n }); }', 'y', 'y', 'y', 'y'],
  ['statement if(1 + 2 = 3, {…}, {…})', '.x { if(1 + 2 = 3, { a: y }, { a: n }); }', 'y', 'y', 'y', 'y'],
  ['foo((10px/2 = 5px))', value('foo((10px/2 = 5px))'), 'foo(true)', 'foo(true)', 'foo(true)', 'foo(true)'],
  ['(10px/2 = 5px)', value('(10px/2 = 5px)'), '(5px = 5px)', '(10px / 2 = 5px)', '(10px / 2 = 5px)', '(10px / 2 = 5px)'],
  ['boolean(1 + 2 = 3)', value('boolean(1 + 2 = 3)'), 'true', 'true', 'true', 'true'],
  ['boolean((1 + 2 = 3))', value('boolean((1 + 2 = 3))'), 'true', 'true', 'true', 'true'],
  ['boolean((1 + 2) = 3)', value('boolean((1 + 2) = 3)'), 'true', 'true', 'true', 'true'],
  ['(boolean(1 + 2 = 3))', value('(boolean(1 + 2 = 3))'), 'true', 'true', 'true', 'true'],
  ['boolean((10px/2 = 5px))', value('boolean((10px/2 = 5px))'), 'true', 'true', 'true', 'true'],
  ['not(1 + 2 = 3)', value('not(1 + 2 = 3)'), 'false', 'false', 'false', 'false'],
  ['not((1 + 2 = 3))', value('not((1 + 2 = 3))'), 'false', 'false', 'false', 'false'],
  ['and(1 + 2 = 3, 1 = 1)', value('and(1 + 2 = 3, 1 = 1)'), 'true', 'true', 'true', 'true'],
  ['and((1 + 2 = 3), 1 = 1)', value('and((1 + 2 = 3), 1 = 1)'), 'true', 'true', 'true', 'true'],
  ['or(1 + 2 = 3, 1 = 2)', value('or(1 + 2 = 3, 1 = 2)'), 'true', 'true', 'true', 'true'],
  ['or((1 + 2 = 3), 1 = 2)', value('or((1 + 2 = 3), 1 = 2)'), 'true', 'true', 'true', 'true'],
  ['when (2/4 = 1/2)', guard('(2/4 = 1/2)'), 'y', 'n', 'n', 'n'],
  ['when ((2/4) = 1/2)', guard('((2/4) = 1/2)'), 'y', 'y', 'y', 'y'],
  ['when (2/4 < 3/4)', guard('(2/4 < 3/4)'), 'y', 'y', 'y', 'y'],
  ['when (12px/1.5 = 12px/1.5)', guard('(12px/1.5 = 12px/1.5)'), 'y', 'y', 'y', 'y'],
  ['when (12px/1.5 = 16px/2)', guard('(12px/1.5 = 16px/2)'), 'y', 'n', 'n', 'n'],
  ['when (12px/normal = 12px/normal)', guard('(12px/normal = 12px/normal)'), 'y', 'y', 'y', 'y'],
  ['if(2/4 = 1/2, y, n)', value('if(2/4 = 1/2, y, n)'), 'y', 'n', 'n', 'n'],
  ['if(1 + 2 = 2 + 1, y, n)', value('if(1 + 2 = 2 + 1, y, n)'), 'y', 'y', 'y', 'y']
];

describe('a comparison computes its math in every math mode', () => {
  MODES.forEach((mode, index) => {
    describe(`mathMode: ${mode}`, () => {
      for (const [label, source, ...expected] of cases) {
        it(`${label} -> ${expected[index]}`, async () => {
          expect(await output(source, mode)).toBe(`.x { a: ${expected[index]}; }`);
        });
      }
      it('a ruleset\'s when (1 + 2 = 3) computes', async () => {
        expect(await output('.x when (1 + 2 = 3) { a: y }', mode)).toBe('.x { a: y; }');
      });
      it('a ruleset\'s when ((1 + 2 = 3)) computes in its inner group', async () => {
        expect(await output('.x when ((1 + 2 = 3)) { a: y }', mode)).toBe('.x { a: y; }');
      });
      it('a ruleset\'s when (1 = 2), ((1 + 2 = 3)) computes in its inner group', async () => {
        expect(await output('.x when (1 = 2), ((1 + 2 = 3)) { a: y }', mode)).toBe('.x { a: y; }');
      });

      it('when ((10px/2 = 5px)) divides in its inner group', async () => {
        expect(await output(guard('((10px/2 = 5px))'), mode)).toBe('.x { a: y; }');
      });
      it('a ruleset\'s when ((10px/2 = 5px)) divides in its inner group', async () => {
        expect(await output('.x when ((10px/2 = 5px)) { a: y }', mode)).toBe('.x { a: y; }');
      });
    });
  });
});
