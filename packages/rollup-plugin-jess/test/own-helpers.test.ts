import { afterEach, expect, it, vi } from 'vitest';
import { element, exposing, page, pageElements } from './page.js';

afterEach(() => vi.unstubAllGlobals());

/* Another package of the project, such as `less`, can bring another version of Jess's packages to the top of `node_modules`. */
it('bundles its own copy of what the page runs, not one installed beside the stylesheet', async () => {
  const stale = (name: string): (readonly [string, string])[] => [
    [`node_modules/@jesscss/${name}/package.json`, `{ "name": "@jesscss/${name}", "type": "module", "exports": { "./*": "./index.js", ".": "./index.js" } }`],
    [`node_modules/@jesscss/${name}/index.js`, 'export const other = 1;\n']
  ];
  const { set, modules } = await page(exposing({ brand: '#c00', gap: '4px' }, '.a { opacity: @less.lightness(@brand); width: (@gap * 2); }'), 'less', [...stale('patch-css'), ...stale('fns')]);
  pageElements();
  const target = element();
  set({ brand: '#0088ff', gap: '9px' }, target);
  expect(target.own.get('--gap')).toBe('9px');
  expect(modules.filter(id => /node_modules\/@jesscss\/(patch-css|fns)\/index\.js$/.test(id))).toEqual([]);
});
