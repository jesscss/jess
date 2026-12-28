import { describe, it, expect } from 'vitest';
import { call, node } from '../../__tests__/harness.js';
import { dimension, keyword, quoted } from '@jesscss/core';
import { convert } from '../convert.js';

describe('convert()', () => {
  it('converts compatible length, duration, and angle units', () => {
    const cm = node(call(convert, dimension(1, 'm'), quoted('cm')), 'Dimension');
    const ms = node(call(convert, dimension(2, 's'), keyword('ms')), 'Dimension');
    const deg = node(call(convert, dimension(1, 'turn'), quoted('deg')), 'Dimension');

    expect(cm.number).toBe(100);
    expect(cm.unit).toBe('cm');
    expect(ms.number).toBe(2000);
    expect(ms.unit).toBe('ms');
    expect(deg.number).toBe(360);
    expect(deg.unit).toBe('deg');
  });

  it('returns original value for missing/same/incompatible units', () => {
    const noUnit = dimension(10);
    const sameUnit = dimension(10, 'px');
    const incompatible = dimension(10, 'px');

    expect(call(convert, noUnit, quoted('cm'))).toMatchObject({ number: 10, unit: '' });
    expect(call(convert, sameUnit, quoted('px'))).toMatchObject({ number: 10, unit: 'px' });
    expect(call(convert, incompatible, quoted('s'))).toMatchObject({ number: 10, unit: 'px' });
  });
});
