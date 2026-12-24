import { afterEach, vi } from 'vitest';
import { compiled, computed, element, exposing, page, pageElements, plain, resolved, type Values } from './page.js';

/** `css`, its `calc()` and `rem()` computed as the browser computes them: by the compiler, over values it knows. */
const computedMath = (css: string): Promise<string> =>
  compiled(`@use "#less";\n${css.replaceAll('calc(', '(').replaceAll('rem(', '@less.mod(')}`, 'less');

/**
 * `body` over `values`, exposed: the page holds what a compile of the new values
 * writes, for the values it compiled, for each of `given`, and for each set in
 * turn, with another stylesheet of the same variables on the page.
 */
async function follows(body: string, values: Values, given: readonly Values[], read: (css: string) => string | Promise<string> = css => css): Promise<void> {
  const { vars, set, css } = await page(exposing(values, body));
  const other = await page(exposing(values, `.other { v: "x"; }\n${body}`));
  const fresh = (now: Values, of = body): Promise<string> => compiled(plain({ ...values, ...now }, of), 'less');
  expect(css).toContain('var(--');
  await expect(read(resolved(css, {}))).resolves.toBe(await fresh({}));
  for (const now of given) {
    await expect(read(resolved(css, vars(now))), JSON.stringify(now)).resolves.toBe(await fresh(now));
  }
  pageElements();
  const target = element();
  let now: Values = {};
  for (const each of given) {
    now = { ...now, ...each };
    set(each, target);
    other.set(each, target);
    await expect(read(resolved(css, computed(target))), `${JSON.stringify(each)} in turn`).resolves.toBe(await fresh(now));
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A number beside a unit is in that unit, in Less; CSS adds no number to a length (css-values-4 §10.9). */
describe('math on an exposed variable and a number', () => {
  it.each<[string, string, Values, readonly Values[]]>([
    ['(@gap + 1)', 'calc(var(--gap, 4px) + 1px)', { gap: '4px' }, [{ gap: '9px' }, { gap: '-2.5px' }]],
    ['(1 - @gap)', 'calc(1px - var(--gap, 4px))', { gap: '4px' }, [{ gap: '9px' }]],
    ['(@gap * 2 + 1)', 'calc(var(--gap, 4px) * 2 + 1px)', { gap: '4px' }, [{ gap: '9px' }]],
    ['(-@gap + 1)', 'calc(-1 * var(--gap, 4px) + 1px)', { gap: '4px' }, [{ gap: '9px' }]],
    ['(@n + 1px)', 'calc(var(--n, 4) * 1px + 1px)', { n: '4' }, [{ n: '7' }]],
    ['(@n - @gap)', 'calc(var(--n, 4) * 1em - var(--gap, 1em))', { n: '4', gap: '1em' }, [{ n: '7' }, { gap: '3em' }]],
    ['(@p + 1)', 'calc(var(--p, 0.04) * 100% + 1%)', { p: '4%' }, [{ p: '14.5%' }]],
    ['(@gap % 3)', 'rem(var(--gap, 4px), 3px)', { gap: '4px' }, [{ gap: '8px' }]],
    ['(@n % 3px)', 'rem(var(--n, 4), 3)', { n: '4' }, [{ n: '8' }]],
    ['translate(@gap + 1, 0)', 'translate(calc(var(--gap, 4px) + 1px), 0)', { gap: '4px' }, [{ gap: '9px' }]]
  ])('is one unit, and what a compile writes: %s is %s', async (expression, written, values, given) => {
    const body = `.a { v: ${expression}; }`;
    await expect(compiled(exposing(values, body), 'less')).resolves.toBe(`.a {\n  v: ${written};\n}\n`);
    await follows(body, values, given, computedMath);
  });

  it('takes the unit it was compiled in, as the math is right only there', async () => {
    const { vars } = await page(exposing({ gap: '4px', n: '1' }, '.a { v: (@gap + @n); }'));
    expect(() => vars({ gap: '2em' })).toThrow('gap is read by a CSS form in px');
    expect(() => vars({ n: '2px' })).toThrow('n is read by a CSS form in a number');
  });
});
