import { describe, expect, it } from 'vitest';
import { isColorCall, readColorCall } from '../color-call.js';

/** CSS Color 4 §5.1 and §7: all commas, or spaces with a `/` before the alpha. */
describe('an rgb() or hsl() given to a page', () => {
  it.each(['rgb(1 2 3)', 'rgb(1,2,3)', 'rgb( 1 , 2 , 3 , .4 )', 'rgb(1 2 3/50%)', 'rgba(1% 2% 3% / 0.5)', 'RGB(1  2  3)', 'hsl(20deg 20% 30%)', 'hsl(-20, 20%, 30%)', 'hsla(20deg, 20%, 30%, 1)'])('reads %s', (text) => {
    expect(isColorCall(text)).toBe(true);
  });

  it.each(['rgb(1 2 3 4)', 'rgb(1, 2 3)', 'rgb(1 2, 3)', 'rgb(1/2/3)', 'rgb(1 / 2 3)', 'rgb(1deg 2 3)', 'rgb(1, 2, 3 / 4)', 'rgb(1 2 3, 4)', 'rgb(1,2,3,4,5)', 'rgb(1 2)', 'rgb()', 'rgb(1.2.3 2 3)', 'rgb(. 2 3)', 'rgb(1 2 3', 'rgb(1 2 3) 4', 'hsl(1% 2% 3%)', 'hsl(1, 2% 3%)', 'hsl(1 2deg 3%)'])('refuses %s', (text) => {
    expect(isColorCall(text)).toBe(false);
  });

  it('reads the channels and the alpha', () => {
    expect(readColorCall('rgb(1 2 3 / 50%)')).toMatchObject({ rgb: [1, 2, 3], alpha: 0.5 });
    expect(readColorCall('hsl(120deg, 100%, 50%)').rgb).toEqual([0, 255, 0]);
  });
});
