import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/*
 * Less math against an answer key worked out here, in JavaScript, from the same
 * tree each expression is written from. One example at a time missed
 * `2px-@var`, `6px-floor(1.5px)` and `@v: 4 / 2 + 5em; @v * 2`, so this writes
 * every operand beside every other, in every spacing, and then random
 * expressions with nested groups in every place math is computed.
 */

type Term = { src: string; value: number };

const DEFINITIONS = '@n: 4;\n@m: -2;\n@h: .5;\n@ref: n;\n@map: { k: 5 };\n';
const OPERANDS: readonly Term[] = [
  { src: '6', value: 6 },
  { src: '.25', value: 0.25 },
  { src: '-3', value: -3 },
  { src: '1e1', value: 10 },
  { src: '@n', value: 4 },
  { src: '@m', value: -2 },
  { src: '@h', value: 0.5 },
  { src: '-@n', value: -4 },
  { src: '-@m', value: 2 },
  { src: '@@ref', value: 4 },
  { src: '@map[k]', value: 5 },
  { src: '$x', value: 7 },
  { src: '(6)', value: 6 },
  { src: '(@n)', value: 4 },
  { src: '-(@m)', value: 2 },
  { src: '((@h))', value: 0.5 },
  { src: 'floor(2.5)', value: 2 },
  { src: 'abs(@m)', value: 2 }
];
type Operator = '+' | '-' | '*' | '/';
const SIGNS: readonly Operator[] = ['+', '-', '*', '/'];

/** What the operator answers. Less has no answer for a division by zero, wherever in the expression it is. */
function calculate(operator: Operator, left: number, right: number): number {
  switch (operator) {
    case '+': return left + right;
    case '-': return left - right;
    case '*': return left * right;
    default: return right === 0 ? NaN : left / right;
  }
}

/** The operator as it is written: a `-` right after a name is part of the name, so there it keeps its space. */
const joined = (left: string, operator: Operator, right: string, before: string, after: string): string =>
  operator === '-' && before === '' && /[@$][\w-]+$/.test(left)
    ? `${left} - ${right}`
    : `${left}${before}${operator}${after}${right}`;

type MathMode = 'parens-division' | 'parens' | 'strict';
const MODES: readonly MathMode[] = ['parens-division', 'parens', 'strict'];

const valuesOf = async (cases: ReadonlyArray<{ source: string }>, mathMode: MathMode = 'parens-division'): Promise<string[]> => {
  const source = `${DEFINITIONS}${cases.map((item, index) => item.source.replaceAll('.c ', `.c${index} `).replaceAll('@v', `@v${index}`)).join('\n')}`;
  const { css, errors } = await new Compiler({ compile: { mathMode } }).renderToResult({ source, filePath: '/sweep.less', language: 'less' }, { suppressWarnings: true });
  expect(errors.map(error => `${error.line}: ${error.reason ?? error.message} | ${source.split('\n')[error.line! - 1]}`)).toEqual([]);
  const found = new Map([...css.matchAll(/\.c(\d+) \{\s+(?:x: 7;\s+)?b: ([^;]*);/g)].map(match => [Number(match[1]), match[2]!]));
  return cases.map((_, index) => found.get(index) ?? 'nothing');
};

const wrongIn = (cases: ReadonlyArray<{ source: string; value: number }>, printed: readonly string[]): string[] =>
  cases.flatMap(({ source, value }, index) => {
    const got = Number(printed[index]);
    return Math.abs(got - value) <= 1e-6 * Math.max(1, Math.abs(value)) ? [] : [`${source} is ${value}, printed ${printed[index]}`];
  });

describe('Less math, every operand beside every other', () => {
  it.each([['glued', '', ''], ['spaced', ' ', ' '], ['a space after', '', ' ']])('%s', async (_name, before, after) => {
    const cases = OPERANDS.flatMap(left => SIGNS.flatMap(operator => OPERANDS.map(right => ({
      source: `.c { x: 7; b: (${joined(left.src, operator, right.src, before, after)}); }`,
      value: calculate(operator, left.value, right.value)
    }))));
    expect(cases).toHaveLength(1296);
    expect(wrongIn(cases, await valuesOf(cases))).toEqual([]);
  });
});

describe('Less math with units, every operand beside every other', () => {
  const lengths: readonly Term[] = [
    { src: '6px', value: 6 },
    { src: '.25px', value: 0.25 },
    { src: '-3px', value: -3 },
    { src: '@l', value: 4 },
    { src: '-@l', value: -4 },
    { src: '(@l)', value: 4 },
    { src: '@half', value: 5 },
    { src: '(@half)', value: 5 },
    { src: 'ceil(1.5px)', value: 2 }
  ];
  it.each([['glued', '', ''], ['spaced', ' ', ' '], ['a space after', '', ' ']])('%s', async (_name, before, after) => {
    const cases = lengths.flatMap(left => SIGNS.flatMap(operator => (operator === '+' || operator === '-' ? lengths : OPERANDS).map(right => ({
      source: `.c { x: 7; b: unit((${joined(left.src, operator, right.src, before, after)}), px); }`,
      value: calculate(operator, left.value, right.value)
    }))));
    const printed = await valuesOf([...cases, { source: '@l: 4px;\n@half: 10px/2;' }]);
    expect(wrongIn(cases, printed.map(value => value.replace(/px$/, '')))).toEqual([]);
  });
});

/** Mulberry32: the same expressions on every run. */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** A condition that holds only where the expression has the value: 1, or the rule that is not written. */
const near = (expression: string, value: number): string => `(${expression} > ${value - 0.001}) and (${expression} < ${value + 0.001})`;

/** Where only math can be meant: it computes in every math mode, with no parentheses of its own. */
const EVERY_MODE: ReadonlyArray<readonly [name: string, write: (expression: string, value: number) => string, holds?: true]> = [
  ['a group', expression => `.c { x: 7; b: (${expression}); }`],
  ['a variable, then a group', expression => `.c { x: 7; @v: ${expression}; b: (@v); }`],
  ['a mixin argument, then a group', expression => `.c { x: 7; .grouped(${expression}); }`],
  ['a mixin argument', expression => `.c { x: 7; .echo((${expression})); }`],
  ['a function argument', expression => `.c { x: 7; b: unit(${expression}); }`],
  ['if()', (expression, value) => `.c { x: 7; b: if(${near(expression, value)}, 1, 0); }`, true],
  ['a guard', (expression, value) => `.c when ${near(expression.replaceAll('$x', '7'), value)} { b: 1; }`, true]
];

/** Where the math mode decides: the default computes it. */
const DEFAULT_MODE: typeof EVERY_MODE = [
  ['a variable, then math', expression => `.c { x: 7; @v: ${expression}; b: @v * 1; }`],
  ['a negated variable', expression => `.c { x: 7; @v: ${expression}; b: -@v * -1; }`],
  ['a mixin argument, then math', expression => `.c { x: 7; .times(${expression}); }`]
];
const PLACES = [
  ...MODES.flatMap(mode => EVERY_MODE.map(([name, write, holds]) => ({ name, mode, write, holds }))),
  ...DEFAULT_MODE.map(([name, write, holds]) => ({ name, mode: MODES[0]!, write, holds }))
];

describe('Less math, random expressions with nested groups', () => {
  it.each(PLACES)('in $name, math: $mode', async ({ write, mode, holds }) => {
    const random = randomFrom(20261231);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
    const operand = (depth: number): Term => {
      const kind = random();
      if (depth === 0 || kind < 0.45) {
        return pick(OPERANDS);
      }
      const inner = expression(depth - 1);
      if (kind < 0.75) {
        return { src: `(${inner.src})`, value: inner.value };
      }
      return kind < 0.9
        ? { src: `-(${inner.src})`, value: -inner.value }
        : { src: `abs((${inner.src}))`, value: Math.abs(inner.value) };
    };

    /** Products bind before sums, and each from left to right. */
    const expression = (depth: number): Term => {
      let { src, value: product } = operand(depth);
      let sum = 0;
      for (let count = 1 + Math.floor(random() * 3); count > 0; count--) {
        const operator = pick(SIGNS);
        const right = operand(depth);
        const [before, after] = pick([['', ''], [' ', ' '], [' ', ' '], ['', ' ']] as const);
        src = joined(src, operator, right.src, before, after);
        if (operator === '*' || operator === '/') {
          product = calculate(operator, product, right.value);
        } else {
          sum += product;
          product = operator === '-' ? -right.value : right.value;
        }
      }
      return { src, value: sum + product };
    };

    const cases: Array<{ source: string; value: number }> = [];
    while (cases.length < 250) {
      const { src, value } = expression(2);
      if (Number.isFinite(value) && Math.abs(value) < 1e6) {
        cases.push({ source: write(src, value), value: holds ? 1 : value });
      }
    }
    expect(wrongIn(cases, await valuesOf([...cases, { source: '.echo(@z) { b: @z; } .grouped(@z) { b: (@z); } .times(@z) { b: @z * 1; }' }], mode))).toEqual([]);
  });
});
