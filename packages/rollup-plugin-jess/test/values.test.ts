import * as compileBuild from '../../fns/lib/less/index.js';
import * as pageBuild from '../../fns/lib/less/runtime.js';
import { call, readNamed } from '@jesscss/fns/runtime';
import { emitValue, type Fn } from '@jesscss/core/value';
import { afterEach, vi } from 'vitest';
import { compiled, computed, element, exposing, follows, page, pageElements, plain, resolved, type Values } from './page.js';

/** `css`, its `calc()` and `rem()` computed as the browser computes them: by the compiler, over values it knows. */
const computedMath = (css: string): Promise<string> =>
  compiled(`@use "#less";\n${css.replaceAll('calc(', '(').replaceAll('rem(', '@less.mod(')}`, 'less');

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A number beside a unit is in that unit, in Less; CSS adds no number to a length (css-values-4 §10.9). */
describe('math on an exposed variable and a number', () => {
  it.each<[string, string, Values, readonly Values[]]>([
    ['(@gap + 1)', 'calc(var(--gap, 4px) + 1px)', { gap: '4px' }, [{ gap: '9px' }, { gap: '-2.5px' }]],
    ['(@gap + 10px)', 'calc(var(--gap, 8px) + 10px)', { gap: '8px' }, [{ gap: '0' }, { gap: '4px' }]],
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
    expect(() => vars({ gap: '2em' })).toThrow('`gap` must be in px here; got `2em`.');
    expect(() => vars({ n: '2px' })).toThrow('`n` must be a number here; got `2px`.');
  });

  it('keeps the unit of a remainder an author\'s calc() reads', async () => {
    await expect(compiled(exposing({ gap: '24px' }, '@c: (@gap % 7); .a { v: calc(50% - @c); }'), 'less')).resolves.toBe('.a {\n  v: calc(50% - rem(var(--gap, 24px), 7px));\n}\n');
  });
});

/** A channel is clamped once, at output (ledger V39), so the page computes a chain whole, not each step into a property that clamps it. */
describe('chained maths on two exposed colours', () => {
  it.each<[string, Values, readonly Values[]]>([
    ['.a { v: ((@a - @b) + #222); }', { a: '#333', b: '#444' }, [{ a: '#444' }, { b: '#111' }]],
    ['.a { v: ((@a + #ddd + @a) - #222); }', { a: '#111' }, [{ a: '#444' }, { a: '#000' }]],
    ['@x: (@a - @b); .a { v: (@x + #222); w: @x; }', { a: '#333', b: '#444' }, [{ a: '#444' }, { a: '#111', b: '#222' }]]
  ])('%s with %o', async (rules, values, given) => {
    await follows(rules, values, given);
  });
});

/** A property set to nothing is one not set, whose fallback is the compile's value; a page writes a space, which is no value of a declaration that reads it. */
describe('a computed value of nothing', () => {
  it.each<[string, Values, Values]>([
    ['@less.if((@t = "q"), white)', { t: '"q"' }, { t: '"x"' }],
    ['@less.e(@less.replace(@t, "ab", ""))', { t: '"q"' }, { t: '"ab"' }]
  ])('leaves no compiled value: %s', async (value, values, given) => {
    const { css, set } = await page(exposing(values, `.a { v: ${value}; }`));
    pageElements();
    const target = element();
    set(given, target);
    expect(resolved(css, computed(target))).toMatch(/v:\s+;/);
  });
});

describe('an exposed variable of a composed module', () => {
  it.each([
    '.m(@x) { v: @x; w: @less.lightness(@x); } .a { .m(@th.brand); }',
    '@x: @th.brand; .m(@y) { v: @y; w: @less.lightness(@y); } .a { .m(@x); }'
  ])('is passed to a mixin as one of the file is: %s', async (rules) => {
    const { css, vars } = await page(`@use "#less";\n@compose "th.less";\n${rules}`, 'less', [['th.less', '@expose brand;\n@brand: #c00;\n']]);
    await expect(compiled(plain({ brand: '#0c0' }, rules.replace('@th.brand', '@brand')), 'less')).resolves.toBe(resolved(css, vars({ brand: '#0c0' })));
  });
});

/** An error says which variable was given what (ledger A4: a value a page cannot take is refused before anything is written). */
describe('what a page refuses', () => {
  it.each<[string, Values, Values, string]>([
    ['.a { v: @less.lightness(@c); }', { c: '#c00' }, { c: '4px' }, '`c` received `4px`: not a hex colour'],
    ['.a { v: @less.if((@n + @m > 2), 1, 2); }', { n: '1', m: '2' }, { n: '1px', m: '2em' }, '`n` received `1px`, `m` received `2em`: `+` takes numbers in one unit here.'],
    ['.a { v: ((@a - @b) + #222); }', { a: '#333', b: '#444' }, { a: '1px', b: '2px' }, '`a` received `1px`']
  ])('names the variable: %s', async (rules, values, given, message) => {
    const { vars } = await page(exposing(values, rules));
    expect(() => vars(given)).toThrow(message);
  });

  it.each([
    ['@sizes: { sm: 4px }; @expose sizes; .a { v: @sizes[sm]; }'],
    ['@l: 1px 2px; @expose l; .m(@x, @y) { v: @x @y; } .a { .m(@l...); }'],
    ['@l: 1px 2px; @expose l; .a { @less.each(@l, { v-@{index}: @value; }); }'],
    ['@l: 1px, 2px; @expose l; @k: @l; .a { v: @k[1]; }'],
    ['@l: 1px, 2px; @expose l; @m: { a: @l; }; .a { v: @m[a][1]; }'],
    ['@l: 1px, 2px; @expose l; @k: @l, 9px; .a { v: @k[1][1]; }'],
    ['@sizes: { sm: 4px }; @expose sizes; @k: @sizes; .a { v: @k[sm]; }']
  ])('says a map or a list is read for its parts: %s', async (source) => {
    await expect(compiled(`@use "#less";\n${source}`, 'less')).rejects.toMatchObject({ reason: expect.stringContaining('`set()` could change which are there') });
  });
});

/** Text a stylesheet builds from an exposed variable is put together again, as `var()` is not read in a string, a `url()` or part of a word. */
describe('text built from an exposed variable', () => {
  const words: readonly Values[] = [{ name: 'zed' }, { name: '"two words"' }, { name: '\'it\\\'s\'' }];
  it.each<[string, Values, readonly Values[]]>([
    ['content: "text @{name}"', { name: 'home' }, words],
    ['content: "text @{name}"', { name: '"a b"' }, words],
    ['content: \'@{name}: @{n}\'', { name: '"a b"', n: '4' }, [...words, { n: '7' }, { name: '\'say "hi"\'' }]],
    ['content: "@{name}" attr(data-x) "@{n}"', { name: 'home', n: '4' }, [...words, { n: '7' }]],
    ['background: url("@{img}")', { img: '"a.png"' }, [{ img: '"b/c.png"' }, { img: '\'d.png\'' }]],
    ['background: url("i/@{img}.png") no-repeat', { img: 'a' }, [{ img: 'b' }]],
    ['background: url(@img)', { img: '"a.png"' }, [{ img: '"b/c.png"' }]],
    ['background: url("@{dir}/@{img}")', { img: '"a.png"', dir: '"../i"' }, [{ img: '"c.png"' }, { dir: '"x"' }]],
    ['width: @{n}px', { n: '4' }, [{ n: '7' }, { n: '-2.5' }]],
    ['width: ~"@{n}px"', { n: '4' }, [{ n: '7' }]],
    ['width: ~"calc(100% - @{gap})"', { gap: '4px' }, [{ gap: '7em' }]],
    ['--x: @{n}px @{name}', { n: '4', name: '"a"' }, [{ n: '7' }, { name: '"b"' }]],
    ['--x: @{name}', { name: '"a b"' }, words],
    ['--x: a, @{list}', { list: '1px, 2px' }, [{ list: '3px, 4px' }]],
    ['content: %("%d and %a", @n, @name)', { n: '4', name: 'home' }, [{ n: '7' }, { name: 'zed' }]]
  ])('%s with %o', async (declaration, values, given) => {
    await follows(`.a { ${declaration}; }`, values, given);
  });

  it.each<[string, string, Values, readonly Values[]]>([
    ['another variable', '@label: "to @{name}"; .a { content: @label; b: "@{label}!"; }', { name: 'home' }, [{ name: '"a b"' }]],
    ['a list', '@all: @n @name; .a { content: "@{all}"; }', { n: '1px', name: 'home' }, [{ n: '7px' }, { name: 'zed' }]],
    ['a function\'s result', '.a { content: "@{l}"; } @l: @less.lightness(@c);', { c: '#c00' }, [{ c: '#0c0' }, { c: '#123456' }]],
    ['a function\'s argument', '.a { b: @less.replace("x @{name}", "x", "y"); c: @less.e("x @{name}"); }', { name: 'home' }, [{ name: '"a b"' }]],
    ['a mixin argument', '.m(@t) { content: @t; } .a { .m("x @{name}"); }', { name: 'home' }, [{ name: '"a b"' }]],
    ['an if() branch', '.a { content: @less.if((@on = yes), "on @{name}", "off"); }', { name: 'home', on: 'yes' }, [{ name: '"a b"' }, { on: 'no' }]],
    ['an if() condition', '.a { b: @less.if(("@{name}" = "zed"), 1, 2); }', { name: 'home' }, [{ name: 'zed' }, { name: 'x' }]],
    ['an if() in a string', '.a { content: "is @{w}"; } @w: @less.if((@n > 5), big, "sm all");', { n: '4' }, [{ n: '7' }, { n: '2' }]]
  ])('through %s', async (_, body, values, given) => {
    await follows(body, values, given);
  });

  it('is the variable itself when it is a custom property\'s whole value', async () => {
    await expect(compiled(exposing({ brand: '#c00' }, '.a { --x: @{brand}; --y: 1px solid @brand; }'), 'less'))
      .resolves.toBe('.a {\n  --x: var(--brand, #c00);\n  --y: 1px solid @brand;\n}\n');
    await follows('.a { --x: @{brand}; }', { brand: '#c00' }, [{ brand: 'rgb(1 2 3)' }, { brand: 'blue' }]);
  });
});

/** A built-in Less writes as a CSS form is computed on the page over the value given, without the evaluator that prints the form. */
describe('a function over text built from an exposed variable', () => {
  it.each<[string, Values, readonly Values[]]>([
    ['@less.escape(\'<svg fill="@{brand}"/>\')', { brand: '#c00' }, [{ brand: '#00c' }, { brand: 'red' }]],
    ['@less.color("#@{h}")', { h: 'c00' }, [{ h: 'fff' }, { h: '123456' }]],
    ['@less.e("@{n}px")', { n: '4' }, [{ n: '9' }]],
    ['@less.length("a @{n}")', { n: '4' }, [{ n: '9' }]],
    ['@less.lightness(@less.color("#@{h}"))', { h: 'c00' }, [{ h: 'fff' }]]
  ])('takes the text when it is all it computes from: %s', async (call, values, given) => {
    await follows(`.a { v: ${call}; }`, values, given);
  });
});

describe('a function over a function a CSS form defines', () => {
  const colors: readonly Values[] = [{ c: '#0c0' }, { c: '#123456' }, { c: '#fff' }, { c: '#11223380' }];
  it.each<[string, Values, readonly Values[]]>([
    ['@less.lightness(@less.darken(@c, 10%))', { c: '#c00' }, colors],
    ['@less.multiply(@less.darken(@less.multiply(@c, #ccc), 10%), #ddd)', { c: '#c00' }, colors],
    ['@less.lightness(@less.mix(@c, #fff, 30%))', { c: '#c00' }, colors],
    ['@less.alpha(@less.fade(@c, 50%))', { c: '#c00' }, colors],
    ['@less.multiply(@less.spin(@c, 40), #ccc)', { c: '#c00' }, colors],
    ['@less.luma(@less.tint(@c, 20%))', { c: '#c00' }, colors],
    ['@less.lightness(@less.rgb(@r, 0, 0))', { r: '200' }, [{ r: '20' }, { r: '255' }]],
    ['@less.lightness(@less.darken(#c00, @less.percentage(@n)))', { n: '0.1' }, [{ n: '0.25' }, { n: '-0.2' }]]
  ])('%s', async (expression, values, given) => {
    const body = `.a { v: ${expression}; }`;
    const { modules } = await page(exposing(values, body));
    expect(modules.filter(id => /\/ast\/(?:serialize|evaluator|nodes|css-form)\.js$/.test(id))).toEqual([]);
    await follows(body, values, given);
  });

  const isFn = (value: unknown): value is Fn => typeof value === 'function';
  const written = (functions: object, name: string, args: readonly string[]): string => {
    const fn: unknown = Reflect.get(functions, name);
    return isFn(fn) ? emitValue(call(fn, args.map(arg => readNamed(arg)))) : 'no function';
  };
  const inputs = ['#c00', '#123456', '#fff', '#808080', '#11223380', '#1234', 'red'];
  const amounts = ['0%', '10%', '33.3%', '100%', '250%', '-20%'];
  const over = (names: readonly string[], first: readonly string[], ...rest: ReadonlyArray<readonly string[]>): ReadonlyArray<readonly [string, ...string[]]> =>
    names.flatMap(name => rest.reduce<ReadonlyArray<readonly string[]>>((all, next) => all.flatMap(args => next.map(arg => [...args, arg])), first.map(arg => [arg])).map((args): [string, ...string[]] => [name, ...args]));

  it('computes what the compile does', () => {
    const calls = [
      ...over(['darken', 'lighten', 'saturate', 'desaturate', 'fade', 'fadein', 'fadeout', 'tint', 'shade'], inputs, amounts),
      ...over(['darken', 'lighten', 'saturate', 'desaturate', 'fadein', 'fadeout'], inputs, amounts, ['relative']),
      ...over(['spin'], inputs, ['0', '40', '-400', '180deg']),
      ...over(['greyscale', 'tint', 'shade'], inputs),
      ...over(['mix', 'average', 'contrast'], inputs, inputs),
      ...over(['mix'], inputs, inputs, amounts),
      ...over(['contrast'], inputs, ['#000', '#ddd'], ['#fff', '#333'], ['20%', '70%']),
      ...over(['hsv'], ['0', '200', '-30'], ['0%', '40%', '100%'], ['0%', '55.5%', '100%']),
      ...over(['hsva'], ['0', '200', '-30'], ['0%', '40%', '100%'], ['0%', '55.5%', '100%'], ['0.5', '1']),
      ...over(['ceil', 'floor', 'round', 'percentage', 'unit'], ['0', '4.5', '-2.5', '1.005', '0.1']),
      ...over(['ceil', 'floor', 'round', 'unit'], ['4.5px', '-2.51em', '33.3%']),
      ...over(['round'], ['4.556', '-2.555px', '1.005'], ['0', '1', '2', '8']),
      ...over(['unit'], ['4.5px', '3'], ['em', 'px']),
      ...over(['convert'], ['4.5in', '30px'], ['cm', 'pt', 'px', 's']),
      ...over(['mod'], ['11', '-7.5', '11cm'], ['6', '2.5', '3px'])
    ];
    const differ = calls.flatMap(([name, ...args]) => {
      const [compiled, computed] = [compileBuild, pageBuild].map(functions => written(functions, name, args));
      return compiled === computed ? [] : [`${name}(${args.join(', ')}): ${computed}, not ${compiled}`];
    });
    expect(differ).toEqual([]);
  });
});

/** A page takes an `rgb()` or `hsl()` for an exposed variable when its stylesheet itself gives one, as it does a colour name (R8-13). */
describe('a colour function given for an exposed variable', () => {
  const colors = [
    'rgb(0, 200, 0)', 'rgb(18 52 86)', 'rgba(1, 2, 3, .5)', 'rgb(1 2 3 / 50%)', 'rgb(10%, 20.5%, 30%)', 'rgb(300, -5, 0)', 'RGB(1,2,3)', 'rgb(127.5 0 0)',
    'hsl(210, 50%, 40%)', 'hsl(210.5 50.5% 40%)', 'hsl(-30deg 50% 40% / .5)', 'hsla(400, 120%, 40%, 25%)', 'hsl(210 50 40)', 'hsl(90, 0%, 33%)', '#c00', '#11223380'
  ];
  it.each<[string, Values, readonly string[]?]>([
    ['.a { v: @less.lightness(@c); }', { c: 'rgb(200, 0, 0)' }],
    ['.a { v: @less.lightness(@c); }', { c: 'hsl(210 50% 40%)' }],
    ['.a { v: @less.multiply(@c, #ccc) @less.multiply(@less.darken(@c, 10%), #ddd); }', { c: 'rgb(200 0 0 / .5)' }],
    ['.a { v: @less.length(@c) @less.luma(@less.extract(@c, 1)); }', { c: 'rgb(200, 0, 0)' }],
    ['.a { v: @less.if((@c = #12345680), 1, 2) @less.if((@c = rgb(0, 200, 0)), 1, 2); }', { c: 'rgb(200, 0, 0)' }],
    ['.a { v: @less.if((@less.lightness(@c) > 39%), 1, 2); }', { c: 'hsl(210 50% 40%)' }],
    ['.a { v: @less.if((@less.iscolor(@c)), 1, 2) @less.lightness(@c); }', { c: 'red', d: 'rgb(200, 0, 0)' }, []]
  ])('%s with %o', async (body, values, given = colors) => {
    await follows(body, values, given.map(c => ({ c })));
  });

  it('is refused on a page whose stylesheet gives none, which bundles no reader for it', async () => {
    const { vars, code } = await page(exposing({ c: '#c00' }, '.a { v: @less.lightness(@c); }'));
    expect(() => vars({ c: 'rgb(1, 2, 3)' })).toThrow('`c` received `rgb(1, 2, 3)`');
    expect(code).not.toContain('hslToRgb');
  });

  it('is refused when the page cannot read it', async () => {
    const { vars } = await page(exposing({ c: 'rgb(200, 0, 0)' }, '.a { v: @less.lightness(@c); }'));
    for (const c of ['hwb(210 20% 30%)', 'oklch(60% 0.2 30)', 'rgb(none 0 0)', 'rgb(from red r g b)', 'hsl(.5turn 50% 40%)', 'rgb(1 2 3 4)', 'rgb(1, 2 3)', 'rgb(1/2/3)', 'rgb(1deg 2 3)', 'rgb(1 2)', 'rgb(1 2 3', 'calc(1px)', 'red']) {
      expect(() => vars({ c }), c).toThrow(`\`c\` received \`${c}\``);
    }
  });
});

/** Math a function, a condition or text reads is computed again on the page, as the compile computes it. */
describe('math on an exposed variable inside a value the page computes', () => {
  it.each<[string, Values, readonly Values[]]>([
    ['@less.if((@n * 2 > 10), a, b)', { n: '4' }, [{ n: '7' }, { n: '5' }, { n: '5.01' }]],
    ['@less.if((@n + 1 > 10px), a, b)', { n: '4px' }, [{ n: '9px' }, { n: '9.5px' }]],
    ['@less.if((@n - @m = 0), a, b)', { n: '4', m: '3' }, [{ n: '3' }, { m: '3.5' }, { n: '3.5', m: '3.5' }]],
    ['@less.if(((@n + 1) * 2 > 10) and (@n / 2 < 4), a, b)', { n: '4' }, [{ n: '7' }, { n: '9' }]],
    ['@less.if((@n / 2 < 4), a, b)', { n: '4' }, [{ n: '9' }, { n: '7' }]],
    ['@less.if((@n / 2 = 2), a, b)', { n: '4' }, [{ n: '9' }]],
    ['@less.if((@d > 4), a, b); @d: @n / 2', { n: '4' }, [{ n: '12' }]],
    ['@less.if((@n / 4 = 1/2), a, b)', { n: '2' }, [{ n: '1' }, { n: '3' }]],
    ['@less.if((@n = 1/2), a, b)', { n: '3' }, [{ n: '0.5' }, { n: '1/2' }, { n: '2/4' }]],
    ['@less.if((@n % 3 = 0), a, b)', { n: '4' }, [{ n: '9' }]],
    ['@less.if((@n * 2 > 50%), a, b)', { n: '4%' }, [{ n: '30%' }]],
    ['@less.if((@less.lightness(@c) * 2 > 90%), a, b)', { c: '#c00' }, [{ c: '#ccc' }, { c: '#000' }]],
    ['@less.if((-@n + 1 > 0), a, b)', { n: '4' }, [{ n: '-2' }, { n: '.5' }]],
    ['@less.if((@less.lightness(@less.darken(@c, (@n + 1) * 1%)) > 30%), a, b)', { n: '4', c: '#c00' }, [{ n: '11' }, { c: '#0f0' }]],
    ['"@{d}px"; @d: @n * 2', { n: '4' }, [{ n: '7' }, { n: '.25' }]],
    ['@less.if((@d > 10), "@{d}px", a); @d: @n + @n', { n: '4' }, [{ n: '7' }]]
  ])('%s with %o', async (value, values, given) => {
    await follows(`.a { v: ${value}; }`, values, given);
  });

  it('is an error where the page cannot compute it, and refuses what a compile converts', async () => {
    await expect(compiled(exposing({ n: '1in' }, '.a { v: @less.if((@n + 1px > 2in), a, b); }'), 'less')).rejects.toThrow('Exposed variable');
    const { vars } = await page(exposing({ n: '4px' }, '.a { v: @less.if((@n + 1px > 10px), a, b); }'));
    expect(() => vars({ n: '1in' })).toThrow('numbers in one unit');
    expect(() => vars({ n: 'red' })).toThrow('numbers in one unit');
  });
});

/** A function that takes a number divides a slash it is given, on a page as in the compile (ledger P35). */
describe('a slash given to a function that takes a number', () => {
  it.each<[string, Values, readonly Values[]]>([
    ['.a { v: @less.percentage(@n / 2); }', { n: '1' }, [{ n: '3' }, { n: '0.5' }]],
    ['.a { v: @less.percentage(2 / @n); }', { n: '4' }, [{ n: '8' }]],
    ['.a { v: @less.percentage(@n / @m); }', { n: '1', m: '4' }, [{ n: '3' }, { m: '2' }]],
    ['.a { v: @less.percentage(@n / 2 + 1); }', { n: '1' }, [{ n: '3' }]],
    ['.a { v: @less.percentage(@n * 3 / 2); }', { n: '1' }, [{ n: '3' }]],
    ['.a { v: @less.percentage(@half); } @half: @n / 2;', { n: '1' }, [{ n: '3' }]],
    ['.a { v: @less.percentage(@n / 2 / 2); }', { n: '1' }, [{ n: '3' }]],
    ['.a { v: @less.unit(@gap / 2, em); }', { gap: '5px' }, [{ gap: '9px' }]],

    /* A side that is a slash itself divides first, whichever side is exposed. */
    ['@ratio: 16 / 9; .a { v: @less.percentage(@n / @ratio); w: @less.percentage(@ratio / @n); }', { n: '1' }, [{ n: '3' }]],
    ['.col(@i, @c) { v: @less.percentage(@i / @c); } .a { .col(@n / 2, 12); }', { n: '1' }, [{ n: '3' }]],
    ['@h: @n / 2; @k: @h / 3; .a { v: @less.percentage(@h / 3); w: @less.percentage(@k); x: @less.percentage((@k)); }', { n: '1' }, [{ n: '3' }]],

    /* A function that takes a list reads both sides. */
    ['.a { v: @less.length(@n / 2); w: @less.extract(@n / 2, 1); }', { n: '1' }, [{ n: '3' }]]
  ])('%s with %o', async (rules, values, given) => {
    await follows(rules, values, given, computedMath);
  });

  /* One the browser can compute needs no script: the division is in the CSS. */
  it.each<[string, Values, string]>([
    ['@less.ceil(@gap / 2)', { gap: '5px' }, 'round(up, var(--gap, 5px) / 2, 1px)'],
    ['@less.min(1px, @gap / 2)', { gap: '5px' }, 'min(1px, var(--gap, 5px) / 2)'],
    ['@less.darken(#c00, @p / 2)', { p: '20%' }, 'hsl(from #c00 h s clamp(0, l - var(--p, 0.2) * 100 / 2, 100))']
  ])('%s with %o is CSS', async (value, values, written) => {
    await expect(compiled(exposing(values, `.a { v: ${value}; }`), 'less')).resolves.toBe(`.a {\n  v: ${written};\n}\n`);
  });
});

/** Parens around a variable that holds a slash divide it, so the page writes a division the browser computes, never `(4px / 2)`. */
describe('parens around a variable that divides an exposed one', () => {
  it.each([
    ['(@half)', 'calc(var(--n, 4px) / 2)'],
    ['0 (@half)', '0 calc(var(--n, 4px) / 2)'],
    ['((@half))', 'calc(var(--n, 4px) / 2)'],
    ['[(@half)]', '[calc(var(--n, 4px) / 2)]'],
    ['@group; @group: (@half)', 'calc(var(--n, 4px) / 2)'],
    ['@half', 'var(--n, 4px) / 2']
  ])('%s', async (value, css) => {
    expect(await compiled(exposing({ n: '4px' }, `.a { v: ${value}; } @half: @n/2;`), 'less')).toContain(`v: ${css};`);
  });
});

/** A list an exposed variable is an item of is made again on the page, as the compile makes it. */
describe('a function over a list that holds an exposed variable', () => {
  it.each<[string, Values, readonly Values[]]>([
    ['.a { v: @less.length(@big); } @big: @gap 2px;', { gap: '4px' }, [{ gap: '8px' }, { gap: '1px 2px' }]],
    ['.a { v: @less.length(@big); w: @less.extract(@big, 1); x: @less.extract(@big, 2); } @big: @gap 2px;', { gap: '4px' }, [{ gap: '8px' }]],
    ['.a { v: @less.extract(@big, 2); } @big: @a, 2px @b, "c, d";', { a: '4px', b: '3px' }, [{ a: '8px' }, { b: 'x' }, { a: '1px', b: '2px' }]],
    ['.a { v: @less.lightness(@less.extract(@big, 2)); } @big: red, @c, #00f;', { c: '#c00' }, [{ c: '#ccc' }, { c: '#000' }]],
    ['.a { v: @less.lightness(@less.extract(@big, 1)); } @big: red, @c;', { c: '#c00' }, [{ c: '#ccc' }]],
    ['.a { v: @less.if((@less.length(@big) > 2), a, b); } @big: @gap 2px;', { gap: '4px' }, [{ gap: '8px' }]],
    ['.a { v: @less.if((@less.extract(@big, 1) > 5px), a, b); } @big: @gap 2px;', { gap: '4px' }, [{ gap: '8px' }]],
    ['.a { v: @less.length(@big); } @big: @gap, 2px; @gap: 5px 6px;', { gap: '4px' }, [{ gap: '8px 1px' }, { gap: '8px' }]],
    ['.m(@l) { v: @less.length(@l); w: @less.extract(@l, 1); } .a { .m(@gap 2px); }', { gap: '4px' }, [{ gap: '8px' }]],
    ['.a { v: @less.extract(@big, 1); } @big: "a@{n}" 2px;', { n: '4' }, [{ n: '7' }]],
    ['.a { v: @less.extract(@big, 1); } @big: @gap @gap;', { gap: '4px' }, [{ gap: '7px' }]],
    ['.a { v: @less.length(@big); w: @less.extract(@big, 1); x: @less.extract(@big, 2); } @big: @gap / 2px;', { gap: '4px' }, [{ gap: '7px' }]],
    ['.a { v: @less.length(@gap); w: @less.extract(@gap, 1); }', { gap: '4px / 1px' }, [{ gap: '7px / 8px / 9px' }, { gap: '1px' }, { gap: '1px 2px/3px 4px' }]],
    ['.a { v: @less.length(@big); w: @less.extract(@big, 1); x: @less.extract(@big, 2); } @big: @gap linear-gradient(red, blue);', { gap: '4px' }, [{ gap: '7px' }]],
    ['.a { v: @less.length(@big); w: @less.extract(@big, 1); x: @less.extract(@big, 2); } @big: @gap, url(a.png);', { gap: '4px' }, [{ gap: '7px' }]]
  ])('%s with %o', async (rules, values, given) => {
    await follows(rules, values, given);
  });

  it('is an error where the list holds what the page cannot read', async () => {
    await expect(compiled(exposing({ gap: '4px' }, '@big: @gap @less.data-uri("@{gap}.txt"); .a { v: @less.length(@big); }'), 'less')).rejects.toThrow('Exposed variable');
  });
});
