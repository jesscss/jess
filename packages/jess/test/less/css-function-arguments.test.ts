/**
 * Owner 2026-10-09: "every CSS function should be evaluating args" (ordinary
 * declarations; a custom-property value stays as authored, P2), and of `var()`:
 * "why is var() special??". F5 was rewritten the same day: a CSS colour call stays
 * a CSS call, never converted to hex, but its arguments evaluate (`rgb(@a + 1, 2, 3)`
 * → `rgb(11, 2, 3)`).
 */
import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

const render = async (less: string): Promise<string> =>
  String(await new Compiler({ output: { collapseNesting: true } }).renderString(less, { language: 'less', suppressWarnings: true }));

/** The argument list `name(…)` is written with in `css`. */
const argsOf = (css: string, name: string): string => {
  const at = css.indexOf(`${name}(`);
  return at === -1 ? css : css.slice(at + name.length, css.indexOf(';', at));
};

describe('owner 2026-10-09: "every CSS function should be evaluating args"', () => {
  it('owner 2026-10-09: "every CSS function should be evaluating args" — `rgb(@a + 1, 2, 3)` is `rgb(11, 2, 3)`', async () => {
    await expect(render('@a: 10; .y { h: rgb(@a + 1, 2, 3); }')).resolves.toBe('.y {\n  h: rgb(11, 2, 3);\n}\n');
  });

  /*
   * A condition argument of a colour call is evaluated as it is in any other CSS
   * function's arguments (`unknown()` here, ledger F11).
   */
  for (const condition of [
    '1 and 2',
    'not ((1 = 1) or (2 = 2))',
    '((1 = 1)) or 2',
    '(1) and (2)',
    '((1) and (2))',
    '@a > 2px',
    '(@a > 2px) and (@a < 5px)',
    'not (@a = 3px)'
  ]) {
    it(`owner 2026-10-09: "every CSS function should be evaluating args" — \`rgb(${condition}, 3, 4)\` reads its argument as unknown() does`, async () => {
      const css = await render(`@a: 3px; .y { a: rgb(${condition}, 3, 4); b: unknown(${condition}, 3, 4); }`);
      expect(argsOf(css, 'rgb')).toBe(argsOf(css, 'unknown'));
    });
  }
  for (const condition of ['1 AND 2', 'NOT (1 = 1)']) {
    it(`\`rgb(${condition}, 3, 4)\` reports the keyword's case, as unknown() does`, async () => {
      for (const name of ['rgb', 'unknown']) {
        await expect(render(`.y { a: ${name}(${condition}, 3, 4); }`)).rejects.toMatchObject({ code: 'parse/condition-keyword-case' });
      }
    });
  }

  it('owner 2026-10-09: "why is var() special??" — a `var()` fallback evaluates escapes, calls and math', async () => {
    await expect(render('@a: 2px; .y { a: var(--x, e("red")); b: var(--x, (1px + 2px)); c: var(--x, ~"esc"); d: var(--w, @a + 1px); e: var(--x, darken(red, 10%)); }'))
      .resolves.toBe('.y {\n  a: var(--x, red);\n  b: var(--x, 3px);\n  c: var(--x, esc);\n  d: var(--w, 3px);\n  e: var(--x, #cc0000);\n}\n');
  });
});

const VARIABLES = '@a: 10; @w: 4px; @o: .5; @c: #123456; @p: my; @u: "a.png"; @n: u; @m: { k: "b.png"; } @i: 1;\n';

/** Each value, and what a declaration writes it as. */
const VALUES: ReadonlyArray<readonly [value: string, css: string]> = [
  ['rgb(@a * 2, 0, 0)', 'rgb(20, 0, 0)'],
  ['rgba(@a * 2, 0, 0, .5)', 'rgba(20, 0, 0, .5)'],
  ['hsl(@a * 2, 50%, 50%)', 'hsl(20, 50%, 50%)'],
  ['hsla(@a * 2, 50%, 50%, .5)', 'hsla(20, 50%, 50%, .5)'],
  ['HSL(@a * 2 50% 50%)', 'HSL(20 50% 50%)'],
  ['rgba(red(@c), green(@c), blue(@c), .5)', 'rgba(18, 52, 86, .5)'],
  ['rgb((@a - 10) 0 0 / 50%)', 'rgb(0 0 0 / 50%)'],
  ['0 0 1px rgba(0, 0, 0, (@o / 2))', '0 0 1px rgba(0, 0, 0, 0.25)'],
  ['rgb(~"1", 2, 3)', 'rgb(1, 2, 3)'],
  ['foo(rgb(@a * 2, .5, 0))', 'foo(rgb(20, .5, 0))'],
  ['rgb(from red r g calc(b * 2))', 'rgb(from red r g calc(b * 2))'],
  ['rgb(from @c r (@a * 2) b / alpha)', 'rgb(from #123456 r 20 b / alpha)'],
  ['rgba(0, 0, 0, .50)', 'rgba(0, 0, 0, .50)'],
  ['var(--w, @w * 2)', 'var(--w, 8px)'],
  ['var(--w, (@w * 2) solid)', 'var(--w, 8px solid)'],
  ['var(--x, fade(@c, 50%))', 'var(--x, rgba(18, 52, 86, 0.5))'],
  ['var(--x, ~"a b")', 'var(--x, a b)'],
  ['var(--x, "@{p}")', 'var(--x, "my")'],
  ['var(--x, @@n)', 'var(--x, "a.png")'],
  ['var(--x, foo(a @{p}))', 'var(--x, foo(a my))'],
  ['var(--x, var(--y, @w * 2))', 'var(--x, var(--y, 8px))'],
  ['var(--x, @w, b)', 'var(--x, 4px, b)'],
  ['var(--x, {a: @w})', 'var(--x, {a: 4px})'],
  ['var(--x, {@w * 2, b})', 'var(--x, {8px, b})'],
  ['var(--x, [@w * 2])', 'var(--x, [8px])'],
  ['var(--x, foo({a: @w}, b))', 'var(--x, foo({a: 4px}, b))'],
  ['var(--x, (@w * 2; b))', 'var(--x, (8px; b))'],
  ['var(--x,)', 'var(--x, )'],
  ['var(--@{p}-color)', 'var(--my-color)'],
  ['var(--@{p}-color, blue)', 'var(--my-color, blue)'],
  ['var(--x-@{p}, @w * 2)', 'var(--x-my, 8px)'],
  ['--@{p}-x 1s', '--my-x 1s'],
  ['foo(--@{p})', 'foo(--my)'],
  ['all 1s --@{p}-x', 'all 1s --my-x'],
  ['@w --@{p}', '4px --my'],
  ['var(--x, 1px --@{p}-x)', 'var(--x, 1px --my-x)'],
  ['var(--x, 1px -@{p}-x)', 'var(--x, 1px -my-x)'],
  ['var(--x, red -webkit-f(@w * 2))', 'var(--x, red -webkit-f(8px))'],
  ['var(--x, 1px --f(@w * 2))', 'var(--x, 1px --f(8px))'],
  ['var(--x, [a] -b)', 'var(--x, [a] -b)'],
  ['var(--x, @w - 1px)', 'var(--x, 3px)'],
  ['var(--x, @w -1px)', 'var(--x, 4px -1px)'],
  ['var(--x, ( a ; b ; @w * 2 ))', 'var(--x, (a ; b ; 8px ))'],
  ['var(--x, calc(1px -env(x)))', 'var(--x, calc(1px - env(x)))'],
  ['var(--x, calc(-@w * 2))', 'var(--x, calc(-4px * 2))'],
  ['var(--x, calc(1px + -(@w)))', 'var(--x, calc(1px + -4px))'],
  ['calc(-@w * 2)', 'calc(-4px * 2)'],
  ['@w+-@w', '0px'],
  ['var(--x, (a @{p}) @{p})', 'var(--x, (a my) my)'],
  ['url(@m[k])', 'url("b.png")'],
  ['url(@@n)', 'url("a.png")'],
  ['url(@u)', 'url("a.png")'],
  ['url(@p.png)', 'url(my.png)'],
  ['url(@p.com/a.png)', 'url(my.com/a.png)'],
  ['var(--x, @{i}.5rem)', 'var(--x, 1.5rem)'],
  ['var(--x, 1px.5px a.5em .5 0.50)', 'var(--x, 1px.5px a.5em .5 0.50)'],
  ['var(--x, foo(1px.5px))', 'var(--x, foo(1px.5px))'],
  ['var(--x, .5px + @w)', 'var(--x, 4.5px)'],
  ['var(--x, hsl(@a, @{a}%, 50%))', 'var(--x, hsl(10, 10%, 50%))'],
  ['var(--x, foo(@a%))', 'var(--x, foo(10%))'],
  ['var(--x, calc(@{a}% - 1px + @w))', 'var(--x, calc(10% - 1px + 4px))'],
  ['var(--x, (@{a}%))', 'var(--x, (10%))'],
  ['var(--x, foo(@w * 2"b", @w * 2))', 'var(--x, foo(8px"b", 8px))'],
  ['var(--x, (@w * 2"b", @w * 2))', 'var(--x, (8px"b", 8px))'],
  ['var(--x, foo(, @w * 2))', 'var(--x, foo(, 8px))'],
  ['var(--x, if((@a > 1) and (@w = 4px), @w, b))', 'var(--x, 4px)']
];

const compile = async (less: string, output: { collapseNesting?: boolean; compress?: boolean } = {}): Promise<string> =>
  String(await new Compiler({ output }).renderString(less, { language: 'less', suppressWarnings: true }));

describe('a CSS function in a declaration evaluates its arguments', () => {
  for (const [value, css] of VALUES) {
    it(`${value} is ${css}`, async () => {
      for (const collapseNesting of [true, false]) {
        await expect(compile(`${VARIABLES}.y { a: ${value}; b: ${value} !important; }`, { collapseNesting }))
          .resolves.toBe(`.y {\n  a: ${css};\n  b: ${css} !important;\n}\n`);
      }
    });

    it(`${value} is the same through a guarded mixin`, async () => {
      await expect(compile(`${VARIABLES}.m(@v) when (@a > 1) { a: @v; b: ${value}; } .y { .m(~"x"); }`))
        .resolves.toBe(`.y {\n  a: x;\n  b: ${css};\n}\n`);
    });
  }

  it('a css import reads its url as a declaration does', async () => {
    await expect(compile('@p: my; @import url(@p.css);')).resolves.toBe('@import url(my.css);\n');
  });

  it('in a file with modern at-rules too', async () => {
    await expect(compile(`@use "#less";\n${VARIABLES}.y { a: rgb((@a * 2), 0, 0); b: rgba(@less.red(@c), 0, 0, .5); c: var(--w, (@w * 2)); d: var(--x, @less.fade(@c, 50%)); e: var(--@{p}-color); f: url(@m[k]); }`))
      .resolves.toBe('.y {\n  a: rgb(20, 0, 0);\n  b: rgba(18, 0, 0, .5);\n  c: var(--w, 8px);\n  d: var(--x, rgba(18, 52, 86, 0.5));\n  e: var(--my-color);\n  f: url("b.png");\n}\n');
  });

  it('with an exposed variable, which stays a runtime value', async () => {
    const css = await compile('@w: 4px;\n@expose w;\n.y { a: var(--x, (@w * 2)); b: rgb(@w, 0, 0); }');
    expect(css).toContain('a: var(--x, calc(var(--w, 4px) * 2));');
    expect(css).toContain('b: rgb(var(--w, 4px), 0, 0);');
  });

  it('compressed', async () => {
    await expect(compile(`${VARIABLES}.y { a: rgba(@a * 2, 0, 0, .5); b: var(--w, @w * 2, b); c: var(--@{p}-color, blue); }`, { compress: true }))
      .resolves.toBe('.y{a:rgba(20,0,0,.5);b:var(--w,8px,b);c:var(--my-color,blue)}');
  });

  it('a line break inside a fallback stays', async () => {
    await expect(compile('.y { a: var(--f, serif,\n    @b); @b: mono; }')).resolves.toBe('.y {\n  a: var(--f, serif,\n    mono);\n}\n');
  });

  it('leaves a custom property as written, a var() and a colour in it included', async () => {
    await expect(compile(`${VARIABLES}.y { --a: @c; --b: var(--x, @w * 2); --c: rgb(@a * 2, 0, 0); --d: var(--@{p}-color, @c); }`))
      .resolves.toBe('.y {\n  --a: @c;\n  --b: var(--x, @w * 2);\n  --c: rgb(@a * 2, 0, 0);\n  --d: var(--my-color, @c);\n}\n');
  });
});

/* css-variables-1 §3: a fallback takes any balanced content (owner 2026-10-16: valid, balanced syntax parses). */
describe('a var() fallback holding what no other Less value may is written as authored', () => {
  const declared = async (value: string, collapseNesting = true): Promise<string> =>
    (await compile(`.y { a: ${value}; }`, { collapseNesting })).slice('.y {\n  a: '.length, -';\n}\n'.length);

  for (const fallback of [
    '{a: b}', '{}', '{ }', '{a, b}', '{ a, b }', '{a; b: c;}', '{ .a { color: red } }', '{a.b}', '{a > b}', '{a = b}', '{!important}', '{@media screen { a: b }}',
    '{a: "}"}', '{\\}}', 'a {b}c', '({a})', '(a, {b})', '({a}, {b; c})',
    '(a; b)', '(;)', '(a;)', '(a, b; c)', '()', '(, a)',
    '[]', '[a: b]', '[a, b]', '[@media]', '([a: b])',
    'foo(/img)', 'foo({a, b})', 'foo({a: b})', 'foo({})', 'foo(@media)', 'foo(!important)', 'foo([a: b])', 'foo((a; b))', 'foo(a {b})', 'foo(bar({a; b}))',
    'linear-gradient(rgba(0, 0, 0, .5)0%, #fff)', 'foo(,)', 'foo(, a)', 'foo(a,, b)', 'foo(;)', 'foo(a;; b)', 'foo(a and)', 'foo(a or, b)', 'foo(a =)',
    'foo(a"b")', 'foo(a[b])', 'foo([a][b])', 'foo([a]"b")', 'foo(1px#fff)', 'foo(a{b})', 'foo(--v{a})', 'foo(-"s")', 'foo(rgb(0, 0, 0)0% 2px)', 'foo(a "b"[c] d)',
    '("a""b")', '(a[b])', '([a][b])', '(bar(1)2px)', '(a and)', '(a "b"[c] d)', '(a, b"c")', 'calc(1 2)', 'calc(1px, 2px)', 'calc()', 'calc((1 2))', 'calc(a"b")',
    '//b', 'a //b', '{//b}', '(* a)', '* a', '1 + * 2'
  ]) {
    for (const collapseNesting of [true, false]) {
      it(`${fallback} (collapseNesting: ${collapseNesting})`, async () => {
        expect(await declared(`var(--x, ${fallback})`, collapseNesting)).toBe(`var(--x, ${fallback})`);
      });
    }
  }

  it('keeps the text after a //, which starts no comment there', async () => {
    expect(await declared('var(--x, a // c\n b)')).toMatch(/^var\(--x, a \/\/ c\s+b\)$/);
    expect(await declared('var(--x, // c\n b)')).toMatch(/^var\(--x, \/\/ c\s+b\)$/);
  });

  for (const fallback of ['{a', '{a)', '(a]', '[a', '{(}', 'foo({)']) {
    it(`${fallback} is unbalanced, an error`, async () => {
      await expect(declared(`var(--x, ${fallback})`)).rejects.toThrow('Missing closing');
    });
  }

  /* A mixin argument loses its parens, so there a `;` would end the declaration. */
  it('leaves a (a; b) group outside a fallback an error', async () => {
    await expect(compile('.m(@v) { a: @v; } .y { .m((1; 2)); }')).rejects.toThrow();
  });

  for (const fallback of ['a.b', 'a:b', '1 > 2', 'foo(a.b)', '(a.b)']) {
    it(`${fallback} is punctuation no CSS value takes, an error`, async () => {
      await expect(declared(`var(--x, ${fallback})`)).rejects.toThrow('is not valid in any CSS value');
    });
  }
});

describe('a space-separated colour called through its module', () => {
  for (const [value, css] of [
    ['@less.hsl(120 50% 50%)', 'hsl(120 50% 50%)'],
    ['@less.hsla(120 50% 50% / .5)', 'hsla(120 50% 50% / 0.5)'],
    ['@less.rgb(1 0 0)', 'rgb(1 0 0)'],
    ['@less.rgba(1 0 0 / 50%)', 'rgba(1 0 0 / 50%)'],
    ['@less.rgb(from red r g b)', 'rgb(from red r g b)'],
    ['@less.fade(@less.hsl(120 50% 50%), 50%)', 'rgb(64 191 64 / 0.5)']
  ] as const) {
    it(`${value} is ${css}`, async () => {
      await expect(compile(`@use "#less";\n.y { a: ${value}; }`)).resolves.toBe(`.y {\n  a: ${css};\n}\n`);
    });
  }

  it('is an error where the function has no such CSS form', async () => {
    await expect(compile('@use "#less";\n.y { a: @less.hsv(120 50% 50%); }')).rejects.toThrow();
  });
});
