/** A mixin call, or a lookup on one, as another mixin's argument or as what `@less.each()` loops over. */
import { describe, expect, it } from 'vitest';
import lessPlugin from '@jesscss/plugin-less';
import { Compiler } from '../../src/index.js';

const less = async (source: string) =>
  String(await new Compiler({ plugins: [lessPlugin()] }).renderString(source, { extension: '.less' })).replace(/\s+/g, ' ').trim();

const MIXINS = `
  #ns { .m() { a: 1; b: 2; } .k(@v) { a: @v; } .in { .m() { a: 9; } } }
  .m() { a: 1; b: 2; }
  .map(@v) { r: @v[a]; }
  .value(@v, @w: 0) { r: @v; w: @w; }
`;

describe('a mixin call as a mixin argument', () => {
  it.each([
    ['.map(.m())', 'r: 1;'],
    ['.map(#ns.m())', 'r: 1;'],
    ['.map(#ns > .m())', 'r: 1;'],
    ['.map(#ns.in.m())', 'r: 9;'],
    ['.map(#ns.k(7))', 'r: 7;'],
    ['.map(@v: #ns.m())', 'r: 1;'],
    ['.value(.m()[a])', 'r: 1; w: 0;'],
    ['.value(#ns.m()[a] + 1, 3)', 'r: 2; w: 3;'],
    ['.value(#fff)', 'r: #fff; w: 0;'],
    ['.value(#abc .5px)', 'r: #abc 0.5px; w: 0;']
  ])('%s', async (call, expected) => {
    expect(await less(`${MIXINS} .a { ${call}; }`)).toBe(`.a { ${expected} }`);
  });

  it('is an error in math', async () => {
    await expect(less(`${MIXINS} .a { .value(#ns.m() + 1); }`)).rejects.toMatchObject({ message: 'A mixin is not a value' });
  });

  it.each(['each', '@less.each'])('%s loops over the declarations of a namespaced call', async (each) => {
    const use = each === 'each' ? '' : '@use "#less";';
    expect(await less(`${use} ${MIXINS} .a { ${each}(#ns.m(), { x-@{key}: @value; }); }`)).toBe('.a { x-a: 1; x-b: 2; }');
  });
});
