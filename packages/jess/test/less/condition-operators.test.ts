import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

const compile = (source: string) => new Compiler().renderToResult(
  { source, filePath: '/virtual/main.less', language: 'less' },
  { suppressWarnings: true }
);

/** Where each condition is written, with the condition on a line of its own so a column is easy to read. */
const PLACES: ReadonlyArray<readonly [string, (condition: string) => string]> = [
  ['if()', (condition: string) => `@a: 1;\n.a { b: if(\n${condition}, y, n); }`],
  ['boolean()', (condition: string) => `@a: 1;\n.a { b: boolean(\n${condition}); }`],
  ['a mixin guard', (condition: string) => `.m(@a) when\n${condition} { b: c; }\n.a { .m(1); }`],
  ['a rule guard', (condition: string) => `@a: 1;\n.a when\n${condition} { b: c; }`]
];

describe.each(PLACES)('an operator Less does not have, in %s', (_place, write) => {
  it.each([
    ['==', '(@a == 1)', 'Write `=`.'],
    ['===', '(@a === 1)', 'Write `=`.'],
    ['!=', '(@a != 1)', 'Negate an equality: `not (@a = 1)`.'],
    ['!==', '(@a !== 1)', 'Negate an equality: `not (@a = 1)`.'],
    ['<>', '(@a <> 1)', 'Negate an equality: `not (@a = 1)`.'],
    ['<==', '(@a <== 1)', 'Write `<=`.'],
    ['>==', '(@a >== 1)', 'Write `>=`.'],
    ['&&', '(@a > 0) && (@a < 5)', 'Write `and`.'],
    ['||', '(@a > 0) || (@a < 5)', 'Write `or`.']
  ])('%s is an error at the operator', async (operator, condition, fix) => {
    const source = write(condition);
    const lines = source.split('\n');
    const line = lines.indexOf(lines.find(text => text.startsWith(condition)) ?? '') + 1;
    const { errors } = await compile(source);
    expect(errors[0]).toMatchObject({
      code: 'parse/condition-operator',
      message: `Less has no \`${operator}\` operator.`,
      line,
      column: condition.indexOf(operator) + 1,
      fix
    });
  });

  it.each(['(@a = 1)', '(@a >= 1)', '(@a =< 1)', 'not (@a = 2)', '(@a > 0) and (@a < 5)', '(@a > 3) or (@a < 5)'])('%s still holds', async (condition) => {
    const { css, errors } = await compile(write(condition));
    expect(errors).toEqual([]);
    expect(css).toMatch(/b: (y|true|c);/);
  });
});

describe('where the same text is no condition', () => {
  it.each(['(@a == 1)', '(@a != 1)', 'foo(@a == 1)'])('%s in a value is the value error it was', async (value) => {
    const { errors } = await compile(`@a: 1;\n.a { b: ${value}; }`);
    expect(errors[0]?.code).toMatch(/^(css\/invalid-value-punctuation|parse\/condition-operator)$/);
  });

  it('a string holding one is text', async () => {
    const { css, errors } = await compile('.a { b: if((1 = 1), "a == b", n); c: ~"a || b"; }');
    expect(errors).toEqual([]);
    expect(css).toContain('b: "a == b";');
  });
});

it.each([
  ['@use "#less";\n@a: 1;\n.a { b: @less.if((@a == 1), y, n); }', 3, 22],
  ['@a: 1;\n.a { b: if((@a = 1) and (@a == 2), y, n); }', 2, 29],
  ['@a: 1;\n.a { b: if((1 <== 2), y, n); }', 2, 15],
  ['@a: 1;\n.a { if((@a == 1), { c: d; }); }', 2, 13]
])('the error is at the operator: %s', async (source, line, column) => {
  const { errors } = await compile(source);
  expect(errors[0]).toMatchObject({ code: 'parse/condition-operator', line, column });
});
