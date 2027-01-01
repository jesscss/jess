import type { ExportRuntimeData } from '@jesscss/core';
import { describe, expect, it } from 'vitest';
import { pageModule } from '../src/page-module.js';

const brand: ExportRuntimeData = {
  sheet: 'abcde', exports: ['brand'], keys: { brand: 'brand' }, defaults: {}, units: {}, zeros: {}, ratios: [], derived: {}, own: {}, colors: [], names: false, ownNames: false, direct: true
};

describe('pageModule', () => {
  it('writes `vars`, `set` and `modifyVars` for a stylesheet that computes nothing', () => {
    expect(pageModule(brand)).toBe([
      'import { byVariable, everySheet, exposedVars, writeVars } from "@jesscss/patch-css";',
      'const spec = {"keys":{"brand":"brand"}};',
      'const own = (values) => exposedVars(spec, values);',
      'export const vars = (values, target) => everySheet(own, values, target);',
      'export const set = (values, target) => writeVars(vars, values, target);',
      'export const modifyVars = (values, target) => set(byVariable(spec, values), target);'
    ].join('\n'));
  });

  it('imports Jess\'s packages under the name a tool gives them', () => {
    expect(pageModule(brand, { from: name => name.replace('@jesscss/', 'less/runtime/') })).toContain('from "less/runtime/patch-css";');
  });

  it('asks a bundler whether the stylesheet is alone only where one can answer', () => {
    // eslint-disable-next-line @typescript-eslint/naming-convention -- a custom property's name
    const computed: ExportRuntimeData = { ...brand, defaults: { brand: '#c00' }, derived: { '--brand-x': { join: ['a', { export: 'brand' }] } } };
    expect(pageModule(computed)).toContain('export const vars = share(createVars, spec, "abcde");');
    expect(pageModule(computed, { alone: 'import.meta.x' })).toContain('export const vars = import.meta.x ? createVars(spec) : share(createVars, spec, "abcde");');
  });
});
