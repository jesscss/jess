import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/*
 * `conditions.less` is the file Less 4 tests itself with (less/less.js
 * `tests-unit/conditions`): each condition once as a guard and once in `if()`,
 * which must agree. The CSS is Less 5's: a slash compared with a number divides
 * (ledger V35), where Less 4 compares it as written.
 */
it('means the same in if() as in a guard', async () => {
  const path = new URL('../fixtures/conditions/conditions.less', import.meta.url);
  const css = await new Compiler().renderString(readFileSync(path, 'utf8'), { filePath: path.pathname, extension: '.less' });
  expect(css).toBe(readFileSync(new URL('conditions.css', path), 'utf8'));
});
