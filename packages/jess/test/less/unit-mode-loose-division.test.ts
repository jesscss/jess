/** `unitMode: 'loose'` keeps the unit of `(1em / 2em)`; the other modes cancel it (ledger V18). */
import { expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

const value = async (unitMode: 'loose' | 'preserve' | 'strict', math: string): Promise<string> => {
  const source = `.a { x: ${math}; }`;
  const { css } = await new Compiler({ compile: { unitMode } }).renderToResult({ source, filePath: 'entry.less', extension: '.less' }, {});
  return css.replace(/^[^:]*: |;[^;]*$/g, '');
};

it.each([
  ['(1em / 2em)', '0.5em', '0.5'],
  ['((10px / 5px) + 1em)', '3em', '3em'],
  ['((10px / 5px) * 3)', '6px', '6'],
  ['unit((10px / 5px))', '2', '2'],
  ['rgba(0, 0, 0, (1px / 2px))', 'rgba(0, 0, 0, 0.5)', 'rgba(0, 0, 0, 0.5)'],
  ['rgb((255px / 1px), 0, 0)', 'rgb(255, 0, 0)', 'rgb(255, 0, 0)']
])('%s', async (math, loose, others) => {
  expect(await value('loose', math)).toBe(loose);
  expect(await value('preserve', math)).toBe(others);
  expect(await value('strict', math)).toBe(others);
});
