import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

const render = (source: string) => new Compiler({ output: { collapseNesting: true } }).renderToResult(
  { source, filePath: '/x/entry.less', extension: '.less' },
  { suppressWarnings: true, breakOnError: false }
);

describe('a Less rule whose selector ends in a combinator', () => {
  it('puts the combinator on the rules inside it, and warns where it is written', async () => {
    const result = await render('.a {}\ntable > {\n  thead { b: c; }\n}');
    expect(result.errors).toEqual([]);
    expect(result.css).toBe('table > thead {\n  b: c;\n}\n');
    expect(result.warnings).toMatchObject([{ code: 'deprecation/trailing-combinator', line: 2 }]);
  });

  it.each(['.a { b+: c; }', '.a { b+_: c; }', '.a { .b + .c { d: e; } }', '.a { + .b { d: e; } }'])('does not warn for %s', async (source) => {
    const result = await render(source);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});
