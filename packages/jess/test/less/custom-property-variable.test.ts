import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

const render = (source: string) => new Compiler().renderToResult(
  { source, filePath: '/x/entry.less', extension: '.less' },
  { suppressWarnings: true, breakOnError: false }
);

describe('a bare `@name` in a custom property', () => {
  it.each(['@bg', 'calc(@bg + 1px)', 'a @bg !important'])('is text, and warns where it names a variable: --x: %s', async (value) => {
    const { css, warnings } = await render(`@bg: red;\n.a { --x: ${value}; }`);
    expect(css).toContain(`--x: ${value};`);
    expect(warnings).toMatchObject([{ code: 'eval/variable-as-text', line: 2, fix: 'Write `@{bg}` for the value of the variable.' }]);
  });

  it.each(['@{bg}', '"@bg"', 'a@bg.com', '@unknown', '{ @media print { a: b } }', '/* @bg */ b'])('does not warn for --x: %s', async (value) => {
    const { errors, warnings } = await render(`@bg: red; .a { --x: ${value}; }`);
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
  });
});
