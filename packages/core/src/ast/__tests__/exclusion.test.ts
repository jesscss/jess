import { describe, expect, it } from 'vitest';
import { exclude, holds, noExclusions, release } from '../exclusion.js';
import { mixinCall } from '../nodes.js';

/*
 * An exclusion holds a value in a frame. A release takes back only the hold it
 * names, so a read that releases a value in one frame never frees the value an
 * enclosing read holds in another.
 */
describe('exclusion holds and releases a value per frame', () => {
  const value = mixinCall('.m');
  const outer = { name: 'outer' };
  const inner = { name: 'inner' };

  it('keeps a single hold that a release in another frame does not name', () => {
    const excluded = noExclusions<object>();
    exclude(excluded, value, outer);
    release(excluded, value, inner);
    expect(holds(excluded.get(value), outer)).toBe(true);
    release(excluded, value, outer);
    expect(excluded.has(value)).toBe(false);
  });

  it('releases one of several holds, the others staying', () => {
    const excluded = noExclusions<object>();
    exclude(excluded, value, outer);
    exclude(excluded, value, inner);
    release(excluded, value, inner);
    expect(holds(excluded.get(value), inner)).toBe(false);
    expect(holds(excluded.get(value), outer)).toBe(true);
    release(excluded, value, outer);
    expect(excluded.has(value)).toBe(false);
  });
});
