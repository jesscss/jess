import { describe, expect, it } from 'vitest';
import type { ExportRecipe } from '@jesscss/core';
import { packageRuntime } from '../src/runtime-modules.js';

const runtime = (recipe: ExportRecipe) => ({
  exports: ['a'], keys: { a: 'a' }, defaults: {}, units: {}, ratios: [], colors: [], names: false, ownNames: false, direct: false, own: {},
  derived: { p: recipe }
});
const call = (module: string): ExportRecipe => ({ fn: { module, name: 'f' }, args: [{ export: 'a' }] });
const condition = (module: string): ExportRecipe => ({ if: [[{ g: 'not', inner: { g: 'cmp', op: '=', left: call(module), right: { text: 'z' } } }, 'x'], [null, 'y']] });

describe('packageRuntime', () => {
  it.each([['a call', call], ['a call an if() decides on', condition]])('refuses a relative module in %s', (_what, recipe) => {
    expect(() => packageRuntime(runtime(recipe('./f.js')), [])).toThrow('cannot import it from the relative module "./f.js"');
  });

  it('names the package of a function an if() decides on', () => {
    const plugin = { name: 'test', packageModule: (module: string) => module === '#less' ? '@jesscss/fns/less' : undefined };
    expect(packageRuntime(runtime(condition('#less')), [plugin]).derived).toEqual({ p: condition('@jesscss/fns/less') });
  });
});
