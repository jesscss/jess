import { describe, it, expect } from 'vitest';
import { invoke } from '../../__tests__/harness.js';
import { color, RGB } from '@jesscss/core';
import { lessFns } from '../registry.js';
import { argb } from '../argb.js';

describe('argb()', () => {
  it('returns ARGB hex with alpha prefixed', () => {
    const colorNode = color([255, 0, 0], 0.5, RGB);
    const result = invoke(argb, colorNode);
    expect(result).toMatchObject({ type: 'Color', bytes: '#80ff0000' });
  });

  it('uses the canonical implementation registered for Less', () => {
    expect(lessFns.find(fn => fn.name === 'argb')).toBe(argb);
  });
});
