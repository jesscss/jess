import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/** `isdefined()` answers for what a chain reads (`@map[key]`), as it does for a variable: a read that finds nothing is not defined. */
async function defined(source: string, collapseNesting: boolean) {
  const { css, errors } = await new Compiler({ output: { collapseNesting } }).renderToResult({ filePath: 'in.less', source, language: 'less' });
  return errors[0]?.code ?? /w: (.*);/.exec(css)?.[1];
}

const MAP = '@map: { a: 1; @v: 2; @sub: { b: 3; } i: 4 !important; };\n#ns { .m() { k: @unbound; } }\n@key: v;\n@none: zz;\n';

describe('isdefined() of a map lookup', () => {
  it.each([
    ['@map[a]', 'true'],
    ['@map[nope]', 'false'],
    ['@map[@v]', 'true'],
    ['@map[@nope]', 'false'],
    ['@map[$a]', 'true'],
    ['@map[$nope]', 'false'],
    ['@map[@@key]', 'true'],
    ['@map[@@none]', 'false'],
    ['@map[@sub][b]', 'true'],
    ['@map[@sub][nope]', 'false'],
    ['@map[nope][b]', 'false'],
    ['@nope[a]', 'false'],
    ['@map[i]', 'true'],
    ['#ns.m()[k]', 'true'],
    ['#ns.m()[nope]', 'false'],
    ['#ns.nope()[k]', 'false']
  ])('isdefined(%s) is %s', async (read, answer) => {
    for (const collapseNesting of [false, true]) {
      await expect(defined(`${MAP}.a { w: isdefined(${read}); }`, collapseNesting)).resolves.toBe(answer);
      await expect(defined(`@use "#less";\n${MAP}.a { w: @less.isdefined(${read}); }`, collapseNesting)).resolves.toBe(answer);
    }
  });

  it('decides a condition', async () => {
    await expect(defined(`${MAP}.a { w: if((isdefined(@map[nope])), @map[nope], none); }`, false)).resolves.toBe('none');
  });

  it('is true of a module call, which reads no binding', async () => {
    await expect(defined('@use "#less"; .a { w: @less.isdefined(@less.ceil(1.2px)); }', false)).resolves.toBe('true');
  });
});
