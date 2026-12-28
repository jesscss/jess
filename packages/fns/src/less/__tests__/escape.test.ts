import { describe, expect, it } from 'vitest';
import { ctx } from '../../__tests__/harness.js';
import { any, quoted } from '@jesscss/core';
import { lessFns } from '../registry.js';
import { escape } from '../escape.js';

describe('escape()', () => {
  it('URL-encodes a typed value using the canonical value callable', () => {
    const result = escape([quoted('a b=x:y#z;()')], ctx);

    expect(result).toEqual(any('a%20b%3Dx%3Ay%23z%3B%28%29'));
  });

  it('uses the canonical implementation registered for Less', () => {
    expect(lessFns.find(fn => fn.name === 'escape')).toBe(escape);
  });
});
