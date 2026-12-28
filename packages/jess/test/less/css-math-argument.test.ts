import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/**
 * A built-in that asks for a number reads a CSS math function over known
 * numbers as the number it is (ledger V38: "resolved when values were known"),
 * whatever the built-in. It computes as CSS does, in the types CSS gives it.
 */
async function render(source: string, language: 'less' | 'jess' = 'less', collapseNesting = false) {
  const { css, errors } = await new Compiler({ output: { collapseNesting } }).renderToResult({ filePath: `in.${language}`, source, language });
  return errors[0]?.code ?? css.replace(/\s+/g, ' ').trim();
}

describe('a CSS math function as the argument of a built-in', () => {
  it.each([
    ['min(1px, 2px)', '1px'],
    ['max(1px, 2px)', '2px'],
    ['min(1in, 90px)', '90px'],
    ['clamp(1px, 5px, 3px)', '3px'],
    ['round(1.4px, 1px)', '1px'],
    ['round(-1.5)', '-1'],
    ['round(up, 1.4px, 1px)', '2px'],
    ['round(to-zero, -1.4px, 1px)', '-1px'],
    ['mod(-7, 3)', '2'],
    ['rem(-7, 3)', '-1'],
    ['abs(-2px)', '2px'],
    ['sign(-2px)', '-1'],
    ['hypot(3px, 4px)', '5px'],
    ['sqrt(9)', '3'],
    ['pow(2, 3)', '8'],
    ['exp(0)', '1'],
    ['log(8, 2)', '3'],
    ['cos(180deg)', '-1'],
    ['atan2(1px, 1px)', '45deg'],
    ['min(max(1px, 2px), calc(1px + 3px))', '2px'],
    ['calc(min(1px, 2px) + 1px)', '2px']
  ])('reads %s as %s', async (call, value) => {
    for (const collapseNesting of [false, true]) {
      await expect(render(`@use "#less"; @a: ${call}; .a { b: @less.ceil(@a); c: @less.ceil(${call}); }`, 'less', collapseNesting)).resolves
        .toBe(`.a { b: ${value}; c: ${value}; }`);
    }
  });

  it('for every built-in that takes a number', async () => {
    await expect(render(`@use "#less"; @a: min(4px, 9px); .a {
      floor: @less.floor(@a); round: @less.round(1.2345, min(2, 3)); percentage: @less.percentage(@a); sqrt: @less.sqrt(@a);
      mod: @less.mod(@a, max(1, 3)); pow: @less.pow(@a, 2); unit: @less.unit(@a); min: @less.min(@a, 5px); extract: @less.extract(a b c, min(2, 3));
      alpha: @less.rgba(#c00, min(.1, .2)); darken: @less.darken(#c00, min(10%, 20%)); hue: @less.hsv(min(120, 130), 50%, 50%); }`)).resolves
      .toBe('.a { floor: 4px; round: 1.23; percentage: 400%; sqrt: 2px; mod: 1px; pow: 16px; unit: 4; min: 4px; extract: b; alpha: rgba(204, 0, 0, 0.1); darken: #990000; hue: #408040; }');
  });

  it('in .jess too', async () => {
    await expect(render('@-use "#less"; $a: min(1px, 2px); .a { b: $less.ceil($a); }', 'jess')).resolves.toBe('.a { b: 1px; }');
  });

  /* What CSS does not type, or only the browser can compare, has no number. */
  it.each(['min(1px, 2)', 'min(1px, 2em)', 'sqrt(4px)', 'mod(1px, 0px)', 'clamp(1px)'])('leaves %s without a number', async (call) => {
    await expect(render(`@use "#less"; .a { b: @less.ceil(${call}); }`)).resolves.toBe('eval/invalid-function');
  });

  it('keeps the form over what only the browser knows, and the call where nothing reads it', async () => {
    await expect(render('@use "#less"; @a: min(1px, 2px); .a { b: @less.ceil(min(1px, var(--x))); c: @a; }')).resolves
      .toBe('.a { b: round(up, min(1px, var(--x)), 1); c: min(1px, 2px); }');
  });
});
