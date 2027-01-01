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

  it.each([
    ['infinity', 'calc(1px * -@v)', 'calc(1px * -1 * infinity)'],
    ['h', 'hsl(from var(--c) calc(-@v) s l)', 'hsl(from var(--c) calc(-1 * h) s l)'],
    ['size', 'calc-size(auto, -@v)', 'calc-size(auto, -1 * size)']
  ])('keeps a keyword that is a number in CSS math: %s', async (word, value, output) => {
    expect((await compile(`@v: ${word};\n.a { width: ${value}; }`)).css).toBe(`.a {\n  width: ${output};\n}\n`);
  });

  it.each([
    'calc-size(auto, max(-1 * size, 10px))',
    'calc-size(auto, size + -1 * size)',
    'hsl(from var(--c) mod(-1 * hue, 360) s l)',
    'foo(-1 * bar)',
    'foo(-1 + bar)',
    'foo(-1 - bar)'
  ])('leaves math the author wrote with -1 to CSS: %s', async (value) => {
    expect(await compile(`.a {\n  width: ${value};\n}\n`)).toEqual({ css: `.a {\n  width: ${value};\n}\n`, errors: [] });
  });

  it('leaves a -1 the author wrote before a variable to CSS', async () => {
    expect((await compile('@v: gap;\n.a { width: foo(-1 * @v); }')).css).toBe('.a {\n  width: foo(-1 * gap);\n}\n');
  });

  it('is an error on a group that holds only a word', async () => {
    expect((await compile('@v: gap;\n.a { width: calc(1px + -(@v)); }')).errors).toHaveLength(1);
  });

  it('writes an escaped string in calc() as it is', async () => {
    expect((await compile('@v: ~"var(--x)";\n.a { width: calc(1px + -@v); }')).css).toBe('.a {\n  width: calc(1px + -1 * var(--x));\n}\n');
  });
});

describe('a minus right after a number', () => {
  const VALUES = '@var: 1px;\n@one: 1;\n@neg: -1px;\n@ref: var;\n@map: { k: 1px };\n';

  it.each([
    ['2-1', '1'],
    ['2-@one', '1'],
    ['2- @one', '1'],
    ['2px-1px', '1px'],
    ['2px-@var', '1px'],
    ['2px-@neg', '3px'],
    ['2px-@@ref', '1px'],
    ['2px-@map[k]', '1px'],
    ['2px-$x', '1px'],
    ['2px-(@var)', '1px'],
    ['2px-.5px', '1.5px'],
    ['2px--1px', '3px'],
    ['2px- @var', '1px'],
    ['-2px-@var', '-3px'],
    ['foo(2px-@var)', 'foo(1px)'],
    ['calc(2px-@var)', 'calc(2px - 1px)'],
    ['1px 2px-@var', '1px 1px'],
    ['6px-floor(1.5px)', '5px'],
    ['6-floor(1.5)', '5'],
    ['6px-ceil(1.2)-@var', '3px'],
    ['2px-var(--x)', 'calc(2px - var(--x))']
  ])('subtracts, unit or not: %s', async (value, output) => {
    expect(await compile(`${VALUES}.a {\n  x: 1px;\n  width: ${value};\n}\n`)).toEqual({ css: `.a {\n  x: 1px;\n  width: ${output};\n}\n`, errors: [] });
  });

  it.each([['2px -@var', '2px -1px'], ['2px -1px', '2px -1px'], ['2px-foo', '2px-foo']])('is not one here: %s', async (value, output) => {
    expect((await compile(`${VALUES}.a { width: ${value}; }`)).css).toBe(`.a {\n  width: ${output};\n}\n`);
  });
});

describe('a slash in a function inside calc()', () => {
  it.each([
    ['abs(3px - 4 / 4)', '2px'],
    ['floor(5px / 6px * 5px)', '4px'],
    ['abs(8px / 2 / 2)', '2px'],
    ['percentage(1 / 2 + 1)', '150%'],
    ['(abs(3px - 4 / 4))', '2px'],
    ['max(abs(3px - 4 / 4), 1px)', '2px']
  ])('divides before the math beside it: %s', async (value, output) => {
    for (const math of ['parens-division', 'strict'] as const) {
      expect(await compile(`.a { width: calc(1px + ${value}); }`, math)).toEqual({ css: `.a {\n  width: calc(1px + ${output});\n}\n`, errors: [] });
    }
  });

  it('divides where a variable takes it into calc(), and is kept as written outside', async () => {
    expect((await compile('@v: abs(3px - 4 / 4);\n.a { b: calc(1px + @v); c: @v; }')).css)
      .toBe('.a {\n  b: calc(1px + 2px);\n  c: abs(3px - 4 / 4);\n}\n');
  });
});

describe('a stored slash', () => {
  it.each([
    ['4 / 2 + 5em', '@v', '4 / 2 + 5em'],
    ['4 / 2 + 5em', '@v * 2', '14em'],
    ['4 / 2 + 5em', '(@v)', '7em'],
    ['3px - 4 / 4', 'calc(1px + @v)', 'calc(1px + 2px)'],
    ['10px/2', '@v', '10px / 2'],
    ['10px/2', '(@v)', '5px'],
    ['10px/2', '(@v) 1px', '5px 1px'],
    ['12px/normal', '(@v)', '(12px / normal)'],
    ['1/0', '(@v)', '(1 / 0)'],
    ['10px/2', 'calc(1px + (@v))', 'calc(1px + (10px / 2))']
  ])('@v: %s; %s', async (stored, value, output) => {
    expect(await compile(`@v: ${stored};\n.a { b: ${value}; }`)).toEqual({ css: `.a {\n  b: ${output};\n}\n`, errors: [] });
  });
});
