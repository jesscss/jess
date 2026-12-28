import { describe, it, expect } from 'vitest';
import { call, node } from '../../__tests__/harness.js';
import { dimension, keyword, quoted } from '@jesscss/core';
import { unit } from '../unit.js';

describe('unit()', () => {
  it('removes unit when no second argument is given', () => {
    const result = node(call(unit, dimension(42, 'px')), 'Dimension');
    expect(result.number).toBe(42);
    expect(result.unit).toBe('');
  });

  it('sets unit from Any keyword and Quoted values', () => {
    const fromAny = node(call(unit, dimension(5, 'px'), keyword('em')), 'Dimension');
    const fromQuoted = node(call(unit, dimension(7, 'px'), quoted('ch')), 'Dimension');
    expect(fromAny.number).toBe(5);
    expect(fromAny.unit).toBe('em');
    expect(fromQuoted.number).toBe(7);
    expect(fromQuoted.unit).toBe('ch');
  });
});
