import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

const matches = async (written: string, target: string): Promise<boolean[]> => Promise.all(['', ' all'].map(async (all) => {
  const { css } = await new Compiler().renderToResult(
    { source: `${written} { x: 1; }\n.s:extend(${target}${all}) {}`, filePath: '/virtual/main.less', language: 'less' },
    { suppressWarnings: true }
  );
  return css.includes('.s');
}));

/* Ledger X6: how an attribute value is quoted makes no difference to extend. */
describe(':extend() and attribute quotes', () => {
  it.each([
    ['[t=x]', '[t="x"]'],
    ['[t=\'x y\']', '[t="x y"]'],
    ['[t="x" i]', '[t=x i]'],
    ['[t=\'x\'i]', '[ t = x i ]'],
    ['[t~=x]', '[t~="x"]'],
    ['[t=""]', '[t=\'\']'],
    ['[t=\\@x]', '[t="@x"]'],
    ['[t=\\31 0]', '[t="10"]'],
    ['[t=a\\62 c]', '[t="abc"]'],
    ['[t=\'a\\\'b\']', '[t="a\'b"]'],
    ['[*|t=x]', '[*|t="x"]']
  ])('%s is %s', async (written, target) => {
    expect(await matches(written, target)).toEqual([true, true]);
  });

  it.each([
    ['[t="x i"]', '[t=x i]'],
    ['[t=a\\62 i]', '[t="ab" i]'],
    ['[t=a\\62  i]', '[t=a\\62 i]'],
    ['[t=x]', '[t=y]'],
    ['[t=x]', '[t~=x]'],
    ['[t=x]', '[t]']
  ])('%s is not %s', async (written, target) => {
    expect(await matches(written, target)).toEqual([false, false]);
  });

  it('prints each selector as it was written', async () => {
    const { css } = await new Compiler().renderToResult(
      { source: '[t=\'x\'] { a: 1; }\n[t=x] { b: 1; }\n.s:extend([t="x"]) {}', filePath: '/virtual/main.less', language: 'less' },
      { suppressWarnings: true }
    );
    expect(css).toBe('[t=\'x\'],\n.s {\n  a: 1;\n}\n[t=x],\n.s {\n  b: 1;\n}\n');
  });
});
