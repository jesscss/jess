/* eslint-disable @typescript-eslint/naming-convention -- variables by the names a stylesheet gives them */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { element, exposing, page, pageElements } from './page.js';

afterEach(() => vi.unstubAllGlobals());

/** Less 4 pages called `less.modifyVars()` with a variable's own name. */
describe('modifyVars()', () => {
  const sheet = exposing({ 'gap-size': '4px', brand: '#c00' }, '.a { width: (@gap-size * 2); color: @brand; opacity: @less.lightness(@brand); }');

  it('sets what set() sets, by any name of the variable', async () => {
    const { set, modifyVars } = await page(sheet);
    pageElements();
    const expected = element();
    set({ gapSize: '9px', brand: '#0088ff' }, expected);
    for (const given of [{ '@gap-size': '9px', '@brand': '#0088ff' }, { 'gap-size': '9px', brand: '#0088ff' }, { gapSize: '9px', brand: '#0088ff' }]) {
      const target = element();
      modifyVars(given, target);
      expect(target.own).toEqual(expected.own);
    }
    expect(expected.own.get('--gap-size')).toBe('9px');
  });

  it('takes a number', async () => {
    const { modifyVars } = await page(exposing({ cols: '3' }, '.a { width: (@cols * 10px); }'));
    const target = element();
    modifyVars({ '@cols': 4 }, target);
    expect(target.own.get('--cols')).toBe('4');
  });

  it('sets the whole page when given no element', async () => {
    const { modifyVars } = await page(sheet);
    const { root } = pageElements();
    modifyVars({ '@brand': '#0088ff' });
    expect(root.own.get('--brand')).toBe('#0088ff');
  });

  it('refuses a variable the stylesheet does not expose, as the page wrote it', async () => {
    const { modifyVars } = await page(sheet);
    const target = element();
    expect(() => modifyVars({ '@brand': '#fff', '@nope': '1px' }, target)).toThrow('The stylesheet exposes no `@nope`.');
    expect(target.own.size).toBe(0);
  });
});
