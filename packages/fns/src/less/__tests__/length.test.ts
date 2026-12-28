import { describe, it, expect } from 'vitest';
import { call, node } from '../../__tests__/harness.js';
import { keyword, type ValueGroup } from '@jesscss/core';
import length from '../length.js';

describe('length()', () => {
  it('counts structural value groups without recovering rendered text', () => {
    const list = (value: ValueGroup) => node(call(length, value), 'Dimension');

    expect(list([keyword('a'), keyword('b'), keyword('c')]).number).toBe(3);
    expect(list([keyword('x'), keyword('y')]).number).toBe(2);
    expect(list(keyword('a b c')).number).toBe(1);
    expect(list(keyword('z')).number).toBe(1);
  });
});
