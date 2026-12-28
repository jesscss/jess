import { afterEach, describe, expect, it, vi } from 'vitest';
import { compiled, computed, exposing, follows, page, pageElements, plain, resolved, type PageElement, type Values } from './page.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * An exposed variable whose value reads another one (`@link: @brand`) is, in every
 * value a page computes from it, what the page gives it or else its own value over
 * what the page gives the others, as `var(--link, var(--brand, …))` is in CSS
 * (ledger A4: "Every value that uses this variable or relies on it").
 */
describe('a computed value that reads an exposed variable whose own value reads another', () => {
  it.each<[string, Values, readonly Values[]]>([
    ['@less.lightness(@link)', { brand: '#c00', link: '@brand' }, [{ brand: '#fff' }, { link: '#123456' }, { brand: '#000' }]],
    ['@less.lightness(@less.mix(@link, @brand))', { brand: '#c00', link: '@brand' }, [{ brand: '#fff' }, { link: '#123456' }, { brand: '#000' }]],
    ['@less.lightness(@link)', { brand: '#c00', link: '@less.darken(@brand, 10%)' }, [{ brand: '#fff' }, { brand: '#123456', link: '#ccc' }]],
    ['@less.lightness(@less.darken(@link, 10%))', { brand: '#c00', link: '@less.darken(@brand, 10%)' }, [{ brand: '#fff' }, { link: '#ccc' }]],
    ['@less.lightness(@link)', { brand: '#c00', link: '@less.if((@brand = #c00), #fff, @brand)' }, [{ brand: '#000' }, { link: '#ccc' }]],
    ['@less.if((@link = #c00), a, b)', { brand: '#c00', link: '@brand' }, [{ brand: '#fff' }, { link: '#CC0000' }, { brand: '#000' }]],
    ['@less.if((@b = dark), a, b)', { a: 'dark', b: '@a' }, [{ a: 'light' }, { b: 'dark' }, { a: 'dark' }]],
    ['@less.if((@b = dark), a, b)', { a: '1', b: '@less.if((@a > 2), dark, light)' }, [{ a: '4' }, { b: 'light' }]],
    ['@less.if((@b = "in x"), a, b)', { a: 'x', b: '"in @{a}"' }, [{ a: 'y' }, { b: '"in x"' }]],
    ['@less.if((@b > 4px), a, b)', { a: '4px', b: '(@a + 1)' }, [{ a: '1px' }, { b: '9px' }]],
    ['@less.if((@b = 5px), a, b)', { a: '4px', b: '(@a + 1)' }, [{ a: '1px' }, { b: '5px' }]],
    ['@less.if((@b = 2), a, b)', { a: '2.4', b: '@less.round(@a)' }, [{ a: '3' }, { b: '2' }]],
    ['@less.if(@b, a, b)', { a: 'true', b: '@a' }, [{ a: 'false' }, { b: 'true' }]],
    ['@less.if((@less.ispixel(@b)), a, b)', { a: '1px', b: '@a' }, [{ a: '1em' }, { b: '2px' }]],
    ['@less.if((@m = on), @link, none)', { m: 'on', brand: '#c00', link: '@brand' }, [{ brand: '#fff' }, { m: 'off' }, { m: 'on', link: '#ccc' }]],
    ['@less.if((@m = on), @less.lightness(@link), none)', { m: 'on', brand: '#c00', link: '@brand' }, [{ brand: '#fff' }, { m: 'off' }, { m: 'on', link: '#ccc' }]],
    ['"is @{b}"', { a: 'light', b: '@a' }, [{ a: 'dark' }, { b: 'none' }, { a: 'x' }]],
    ['"is @{b}"', { a: '4px', b: '(@a + 1)' }, [{ a: '9px' }, { b: '1px' }]],
    ['"is @{b}"', { a: 'x', b: '"in @{a}"' }, [{ a: 'y' }, { b: '"on"' }]],
    ['@b', { a: 'x', b: '"in @{a}"' }, [{ a: 'y' }, { b: '"on"' }]],
    ['"is @{b}"', { a: '1', b: '@less.if((@a > 2), red, "blue")' }, [{ a: '4' }, { b: 'none' }]],
    ['"is @{b}"', { a: '#c00', b: '@less.lightness(@a)' }, [{ a: '#fff' }, { b: '20%' }]],
    ['url("@{b}.png")', { a: 'light', b: '@a' }, [{ a: 'dark' }, { b: 'none' }]],
    ['url("@{b}.png")', { a: 'light', b: '"img/@{a}"' }, [{ a: 'dark' }, { b: '"none"' }]],
    ['@{b}px', { a: '4', b: '@a' }, [{ a: '9' }, { b: '1' }]],
    ['@less.length(@b)', { a: '4px', b: '@a 2px' }, [{ a: '9px 1px' }, { b: '1px' }]],
    ['@less.extract(@b, 1)', { a: '4px', b: '@a 2px' }, [{ a: '9px' }, { b: '1px 3px' }]],
    ['@less.extract(@big, 2)', { a: '4px', b: '@a' }, [{ a: '9px' }, { b: '1px' }]],
    ['@less.if((@b * 2 > 10px), a, b)', { a: '4px', b: '@a' }, [{ a: '9px' }, { b: '1px' }]],
    ['@less.if((@b * 2 > 10px), a, b)', { a: '4px', b: '(@a * 3)' }, [{ a: '1px' }, { b: '9px' }]],
    ['@less.luma(@link)', { brand: '#c00', link: '@brand' }, [{ brand: '#fff' }, { link: '#ccc' }]],
    ['@less.if((@b > 45%), a, b)', { a: '40%', b: '@a' }, [{ a: '50%' }, { b: '10%' }]],
    ['@less.if((@less.lightness(@c) > @b), a, b)', { a: '40%', b: '@a', c: '#888' }, [{ a: '60%' }, { b: '10%' }]],
    ['@less.lightness(@link)', { brand: 'rgb(1, 2, 3)', link: '@brand' }, [{ brand: 'hsl(1, 20%, 30%)' }, { link: 'rgb(9 9 9)' }]],
    ['@less.lightness(@link)', { brand: 'red', link: '@brand' }, [{ brand: 'blue' }, { link: 'white' }]],
    ['@less.lightness(@c)', { a: '#c00', b: '@a', c: '@b' }, [{ a: '#fff' }, { b: '#ccc' }, { a: '#000' }, { c: '#999' }]],
    ['"@{c}"', { a: '4px', b: '(@a + 1)', c: '"b is @{b}"' }, [{ a: '9px' }, { b: '2px' }, { a: '1px' }, { c: '"none"' }]],
    ['@less.if((@c = b2), yes, no)', { a: '1', b: '~"b@{a}"', c: '@b' }, [{ a: '2' }, { b: 'x' }, { c: 'b2' }]],
    ['@less.lightness(@c)', { a: '#c00', d: '#00c', c: '@less.mix(@a, @d, 30%)' }, [{ a: '#fff' }, { d: '#ccc' }, { a: '#000' }, { c: '#999' }]]
  ])('%s with %o', async (value, values, given) => {
    await follows(`${value.includes('@big') ? '@big: 1px @b; ' : ''}.a { v: ${value}; }`, values, given);
  });

  it('is what the element holds, set on it or inherited, whichever was set last', async () => {
    const values: Values = { brand: '#c00', link: '@brand' };
    const body = '.a { v: @less.lightness(@link); w: "@{link}"; x: @link; }';
    const { set, css } = await page(exposing(values, body));
    const { root, card } = pageElements();
    const holds = async (target: PageElement, now: Values): Promise<void> =>
      expect(resolved(css, computed(target))).toBe(await compiled(plain({ ...values, ...now }, body), 'less'));
    set({ brand: '#fff' });
    await holds(card, { brand: '#fff' });
    set({ brand: '#000' }, card);
    await holds(card, { brand: '#000' });
    await holds(root, { brand: '#fff' });
    set({ link: '#999' });
    set({ brand: '#111' }, card);
    await holds(card, { link: '#999' });
    await holds(root, { link: '#999' });
    set({ link: '#222' }, card);
    set({ brand: '#333' }, card);
    await holds(card, { link: '#222' });
  });

  it('is an error where its own value reads one in a way the page cannot follow', async () => {
    await expect(compiled(exposing({ a: '4px', b: '@less.data-uri("@{a}.txt")' }, '.a { v: @less.length(@b); }'), 'less')).rejects.toThrow('Exposed variable');
  });
});
