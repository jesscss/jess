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

/* The operator is marked by `«»` in the source, so each case shows where its error belongs. */
it.each([
  // A group before the operator.
  '.m(@i) when ((@i % 2) «==» 0) { c: d; }\n.a { .m(4); }',
  '.a when ((@a + 1) «!=» 2) { c: d; }',
  '.a when ((@a) «==» red) { c: d; }',
  '.m() when not ((@a) «==» red) { c: d; }\n.a { .m(); }',
  '.a when ((@a) «==» @a + 1) and (@a = 1) { c: d; }',
  '.a { b: if((@a % 2) «==» 0, y, n); }',
  '.a { b: if((@a) «!=» 1, y, n); }',
  '.a { b: if(((@a % 2) «==» 0) and (@a = 1), y, n); }',

  // No space around it.
  '.a { b: if((@a = 1)«||»(@b = 2), y, n); }',
  '.a { b: if(@a«||»@b, y, n); }',
  '.a { b: boolean(@a«||»@b); }',
  '.a when (@a«||»@b) { c: d; }',
  '.a { b: if((@a «==»~"dark"), y, n); }',
  '.a { b: if(@a«==»1, y, n); }',

  // Elsewhere in the condition, or in another form of it.
  '.a { b: if((@a = 1) and (@a «==» 2), y, n); }',
  '.a { if((@a «==» 1), { c: d; }); }',
  '.a { b: if(true, if((@a «==» 1), y, n), z); }',
  '.a { b: if(not (@a «==» 1), y, n); }',
  '@use "#less";\n.a { b: @less.if((@a «==» 1), y, n); }',
  '@use "#less";\n.a { b: @less.if((@a = 1) «||» (@b = 2), y, n); }'
])('the error is at the operator: %s', async (marked) => {
  const before = marked.slice(0, marked.indexOf('«')).split('\n');
  const { errors } = await compile(`${marked.replace(/[«»]/g, '')}\n@a: 1;\n@b: 2;`);
  expect(errors.map(({ code, line, column }) => ({ code, line, column }))).toEqual([
    { code: 'parse/condition-operator', line: before.length, column: before.at(-1)!.length + 1 }
  ]);
});

describe('where the same text is no condition', () => {
  it.each(['(@a == 1)', '(@a || @b)', 'foo(@a == 1)'])('%s in a value is a value error', async (value) => {
    const { errors } = await compile(`@a: 1;\n@b: 2;\n.a { b: ${value}; }`);
    expect(errors[0]?.code).toBe('css/invalid-value-punctuation');
  });

  it.each(['@v: (a || b);', '.m(@x: (a || b)) { c: d; }', '@unknown (a != b);'])('%s compiles', async (source) => {
    const { errors } = await compile(source);
    expect(errors).toEqual([]);
  });

  it('a string holding one is text', async () => {
    const { css, errors } = await compile('.a { b: if((1 = 1), "a == b", n); c: ~"a || b"; }');
    expect(errors).toEqual([]);
    expect(css).toContain('b: "a == b";');
  });
});
