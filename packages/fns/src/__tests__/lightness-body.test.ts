import { describe, expect, it } from 'vitest';
import { HEX, HSL, makeColorHsl, makeColorRgb, type Color } from '@jesscss/core';
import { emitValue, sniffUnnamed, type Value, type ValueGroup } from '@jesscss/core/value';
import * as less from '../less/index.js';
import * as bodies from '../less/bodies.js';
import { call } from './harness.js';

/** Checked colours, as the hex reader and a literal colour make them, with channels out of range and a carried HSL too. */
const colors: Color[] = [
  makeColorRgb([204, 0, 0], 1, HEX),
  makeColorRgb([0, 136, 255], 1, HEX),
  makeColorRgb([18, 0, 171], 0.5, HEX),
  makeColorRgb([-20, 300, 12.5], 1, HEX),
  makeColorHsl([120, 0.5, 0.4], 1, HSL),
  makeColorHsl([0, 0, 1.2], 1, HSL)
];

/** A value of each kind a type check tells apart. */
const values: ValueGroup[] = [...colors, ...['5', '5px', '5em', '5%', 'red', 'auto', 'px', '"px"', 'true'].map(sniffUnnamed), { type: 'Url', bytes: 'url(a)' }, [sniffUnnamed('5'), sniffUnnamed('5')]];

/** A body a generated runtime module calls directly gives what the defined function gives, on the same checked colour (DESIGN-DECISIONS-NOTES.md, "Direct body calls"). */
describe('direct bodies', () => {
  it('equals the defined function on each checked colour', () => {
    for (const c of colors) {
      expect(bodies.lightnessOf(c)).toEqual(call(less.lightness, c));
    }
  });

  it('is named where the defined function says its body is exported', () => {
    expect(less.lightness.bodyExport).toEqual({ module: '@jesscss/fns/less/bodies', name: 'lightnessOf', bytes: true });
  });

  it('equals the defined type check on a value of each kind', () => {
    const checks = Object.values(less).flatMap(fn => typeof fn === 'function' && 'bodyExport' in fn && fn.bodyExport?.bool === true ? [fn] : []);
    expect(checks.map(({ name }) => name).sort()).toEqual(['iscolor', 'isem', 'iskeyword', 'isnumber', 'ispercentage', 'ispixel', 'isstring', 'isunit', 'isurl']);
    for (const check of checks) {
      const body = Object.entries(bodies).find(([name]) => name === check.bodyExport?.name)?.[1];
      for (const value of values) {
        const args = check.params.map((_param, index) => index === 0 ? value : sniffUnnamed('px'));
        expect(Reflect.apply(body!, undefined, args), `${check.name}(${emitValue(value)})`).toEqual(call(check, ...args));
      }
    }
  });

  it('writes, for each body whose result is marked as its bytes, what the value writer writes', () => {
    const marked = new Set(Object.values(less).flatMap(fn => typeof fn === 'function' && 'bodyExport' in fn && fn.bodyExport?.bytes === true ? [fn.bodyExport.name] : []));
    expect(marked.size).toBeGreaterThan(0);
    expect(Object.keys(bodies)).toEqual(expect.arrayContaining([...marked]));
    for (const [name, body] of Object.entries(bodies).filter(([name]) => marked.has(name))) {
      for (const c of colors) {
        const result: Value = Reflect.apply(body, undefined, [c, c]);
        expect(result.bytes, `${name}(${c.bytes})`).toBe(emitValue(result));
      }
    }
  });
});
