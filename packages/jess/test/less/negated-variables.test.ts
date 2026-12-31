import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/*
 * A minus in front of a variable (`-@x`) is math. The cases are the ones added
 * to Less 4.10.0's own tests, with Less 5's output.
 */
const compile = async (source: string, math: 'parens-division' | 'strict' = 'parens-division') => {
  const result = await new Compiler({ language: { less: { math } } })
    .renderToResult({ source, filePath: '/negated.less', language: 'less' }, { suppressWarnings: true });
  return { css: result.css, errors: result.errors.map(({ code, line, column }) => ({ code, line, column })) };
};

const VARIABLES = '@plus: 1px;\n@minus: -1px;\n@offset: -@plus;\n@custom: var(--x);\n';

describe('a minus in front of a variable', () => {
  it.each(['parens-division', 'strict'] as const)('negates a number inside calc(), math: %s', async (math) => {
    const { css, errors } = await compile(`${VARIABLES}.a {
  positive: calc(100% + (-@plus * 2));
  negative: calc(100% + (-@minus * 2));
  twice: calc(100% + (-@offset * 2));
  alone: calc(-@minus - 1.2em);
  custom: calc(100% + -@custom);
}
`, math);
    expect(errors).toEqual([]);
    expect(css).toBe(`.a {
  positive: calc(100% + (-1px * 2));
  negative: calc(100% + (1px * 2));
  twice: calc(100% + (1px * 2));
  alone: calc(1px - 1.2em);
  custom: calc(100% + -1 * var(--x));
}
`);
  });

  it.each(['parens-division', 'strict'] as const)('negates a number outside calc(), math: %s', async (math) => {
    expect((await compile(`${VARIABLES}.a { b: -@plus; c: -@minus; d: -@offset; }`, math)).css).toBe('.a {\n  b: -1px;\n  c: 1px;\n  d: 1px;\n}\n');
  });

  describe.each(['parens-division', 'strict'] as const)('math: %s', (math) => {
    it.each([
      ['-@v', 10],
      ['calc(1px + -@v)', 21],
      ['min(1px, -@v)', 19],
      ['foo(-@v)', 14]
    ])('is an error on a word and on a string, where it is written: %s', async (value, column) => {
      for (const operand of ['gap', '"gap"']) {
        expect((await compile(`@v: ${operand};\n.a {\n  width: ${value};\n}\n`, math)).errors)
          .toEqual([{ code: 'eval/invalid-operand', line: 3, column }]);
      }
    });

    it('never builds the name of a custom property from two of them', async () => {
      const { css, errors } = await compile('@name: gap;\n@prefixed: -@name;\n.a {\n  width: var(-@prefixed);\n}\n', math);
      expect(css).toBe('');
      expect(errors).toHaveLength(1);
      expect(errors[0]!.line).toBe(4);
    });
  });

  it('keeps the keywords that are numbers in CSS math', async () => {
    expect((await compile('@v: infinity;\n.a { width: calc(1px * -@v); }')).css).toBe('.a {\n  width: calc(1px * -1 * infinity);\n}\n');
  });

  it('writes an escaped string in calc() as it is', async () => {
    expect((await compile('@v: ~"var(--x)";\n.a { width: calc(1px + -@v); }')).css).toBe('.a {\n  width: calc(1px + -1 * var(--x));\n}\n');
  });
});
