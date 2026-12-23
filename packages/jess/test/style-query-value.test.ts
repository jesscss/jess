import { describe, expect, it } from 'vitest';
import { Compiler } from '../src/index.js';

const DIALECTS = ['css', 'less', 'scss', 'jess'] as const;
type Dialect = typeof DIALECTS[number];

const render = async (language: Dialect, source: string, compress = false): Promise<string> =>
  String(await new Compiler(compress ? { output: { compress } } : {}).renderString(source, { language, extension: `.${language}` }))
    .replace(/\s*\n\s*/g, ' ')
    .trim();

/** The prelude `source` is written with, over a block that is not empty. */
const prelude = async (language: Dialect, source: string): Promise<string> => {
  const css = await render(language, `${source} { c { d: e; } }`);
  expect(css).toContain(' { c { d: e; } }');
  return css.slice(0, css.lastIndexOf(' { c {'));
};

/*
 * A style query's `<style-feature>` value is a `<declaration-value>`
 * (css-conditional-5 §3): the token stream a `--x:` declaration holds, kept as
 * written (ledger P2), comments included and less its edge whitespace (F12).
 */
const VALUES = [
  'url(http://b)',
  'url(b/c)',
  'b/c',
  'a<b',
  '{x:y}',
  '( x )',
  '[a:b]',
  '"x:y" b/c',
  '"\\"a/b"',
  'b/*:*/ /c',
  '/*q*/b/c',
  'a /*q*/',
  '/*q*/',
  'a  b',
  'a;b',
  'a !important',
  '//x',
  'U+26'
];

describe.each(DIALECTS)('a style() query value is written as authored: .%s', (language) => {
  it.each(VALUES)('@container style(--a: %s)', async (value) => {
    expect(await prelude(language, `@container style(--a: ${value})`)).toBe(`@container style(--a: ${value})`);
  });

  it.each(VALUES)('if(style(--a: %s): 1)', async (value) => {
    expect(await render(language, `x { y: if(style(--a: ${value}): 1); }`)).toBe(`x { y: if(style(--a: ${value}): 1); }`);
  });

  it.each([
    '@container n style(--a: b/c)',
    '@container not style(--a: b/c)',
    '@container (style(--a: b/c))',
    '@container (not style(--a: b/c))',
    '@container style(--a: b/c) and (width > 1px)',
    '@container (width > 1px) and style(--a: b/c)',
    '@container style(--a: b/c), style(--b: http://x)',
    '@container STYLE(--a: b/c)',
    '@container style(background: url(http://b))',
    '@container style((--a: b/c) and (--b: http://x))',
    '@container style(not (--a: b/c))',
    '@container style(/*k*/ --a: b/c)',
    '@container style(--a /*k*/: b/c)',
    '@container style(--a)',
    '@media style(--a: url(http://b))'
  ])('%s', async (source) => {
    expect(await prelude(language, source)).toBe(source);
  });

  it('spaces the feature colon and drops the edge whitespace, but not an escaped space', async () => {
    expect(await prelude(language, '@container style(--a:b/c)')).toBe('@container style(--a: b/c)');
    expect(await prelude(language, '@container style( --a :  b/c  )')).toBe('@container style(--a: b/c)');
    expect(await prelude(language, '@container style(--a: b\\ )')).toBe('@container style(--a: b\\ )');
  });

  it('keeps the value under compress', async () => {
    expect(await render(language, '@container style(--a: url(http://b) / c) { c { d: e; } }', true))
      .toBe('@container style(--a:url(http://b) / c){c{d:e}}');
  });
});

describe('a style() query value takes its dialect\'s interpolation', () => {
  it.each([
    ['less', '@x: q;', '@{x}'],
    ['scss', '$x: q;', '#{$x}'],
    ['jess', '$x: q;', '${x}']
  ] as const)('.%s', async (language, define, hole) => {
    const at = (source: string) => prelude(language, `${define} ${source}`);
    expect(await at(`@container style(--a: b/${hole} /*c*/ http://x)`)).toBe('@container style(--a: b/q /*c*/ http://x)');
    expect(await at(`@container style((--a: b/${hole}) or (--b: c/d))`)).toBe('@container style((--a: b/q) or (--b: c/d))');
    expect(await at(`@container style(--a-${hole}: c/d)`)).toBe('@container style(--a-q: c/d)');
  });
});

/* `U+26` is one `<unicode-range-token>` (css-syntax-3 §4.3.14), never math. */
describe.each(DIALECTS)('a unicode-range is one token wherever a value is read: .%s', (language) => {
  it.each([
    'a { b: U+26; }',
    'a { b: f(U+26); }',
    'a { b: f(u+26, U+0-7F, U+4??); }',
    'a { b: f(x U+26); }',
    'a { b: calc(U+26); }',
    'a { b: min(U+26); }',
    'a { b: U+26, U+0-7F; }',
    '@media (a: U+26) { b { c: d; } }',
    '@container (a: U+26) { b { c: d; } }',
    '@supports (a: U+26) { b { c: d; } }'
  ])('%s', async (source) => {
    expect(await render(language, source)).toBe(source);
  });
});

/* SCSS drops the parens of a group around one value, so its row is not in the table above. */
it.each(['css', 'less', 'jess'] as const)('.%s: a unicode-range in a paren group', async (language) => {
  expect(await render(language, 'a { b: (U+26); }')).toBe('a { b: (U+26); }');
});

/* The `{` of the value is not the block's, so the comment after it is not replayed in the body. */
it.each(DIALECTS)('.%s: writes a comment after a `{}` block in the value once', async (language) => {
  expect(await prelude(language, '@container style(--a: {x:y} /*c*/ z)')).toBe('@container style(--a: {x:y} /*c*/ z)');
});

describe('a comment before a Less unicode-range does not make it math', () => {
  it.each(['a { b: /*c*/U+26; }', 'a { b: /*c*/ U+26; }', 'a { b: f(/*c*/U+26); }', 'a { b: (/*c*/U+26); }', '@media (a:/*c*/U+26) { b { c: d; } }'])('%s', async (source) => {
    expect((await render('less', source)).replaceAll('/*c*/', '')).toContain('U+26');
  });
});

/*
 * A unicode-range is an operand no math is defined on, as `foo` is, written out
 * or held by a variable (ledger V36): what `foo` does in a position, `U+26` does.
 */
describe('a Less unicode-range is a word operand', () => {
  /** The CSS, or the code of the error, with `word` written as `W`. */
  const outcome = async (source: string, word: string): Promise<string> => {
    const { css, errors } = await new Compiler({}).renderToResult(
      { source: source.replaceAll('W', word), filePath: '/proj/word.less' },
      { suppressWarnings: true }
    );
    return errors[0]?.code ?? css.replace(/\s*\n\s*/g, ' ').trim().replaceAll(word, 'W');
  };

  const INVALID = 'eval/invalid-operand';
  it.each([
    ['a { b: W + 1; }', INVALID],
    ['a { b: 1 - W; }', INVALID],
    ['a { b: W * 2; }', INVALID],
    ['a { b: (W + 1); }', INVALID],
    ['a { b: (W / 2); }', INVALID],
    ['@v: W; a { b: @v + 1; }', INVALID],
    ['@v: W; a { b: (1 - @v); }', INVALID],
    ['.m(@v) { b: @v + 1; } a { .m(W); }', INVALID],
    ['@n: 2; a { b: W + @n * 2; }', INVALID],
    ['a { b: W/2; }', 'a { b: W / 2; }'],
    ['@v: W; a { b: @v/2; }', 'a { b: W / 2; }'],
    ['a { b: f(W + 1); }', 'a { b: f(W + 1); }'],
    ['@v: W; a { b: f(@v + 1); }', 'a { b: f(W + 1); }'],
    ['a { b: calc(W + 1); }', 'a { b: calc(W + 1); }'],
    ['@v: W; a { b: calc(@v + 1); }', 'a { b: calc(W + 1); }'],
    ['a { b: 1 -W; }', 'a { b: 1 -W; }'],
    ['a { b: W +W; }', 'a { b: W +W; }'],
    ['a when (W = W) { b: c; }', 'a { b: c; }']
  ])('%s', async (source, expected) => {
    for (const word of ['foo', 'U+26', '%41', 'U+26px']) {
      expect(await outcome(source, word), word).toBe(expected);
    }
  });

  it('leaves math with an escaped suffix and interpolated text alone', async () => {
    expect(await render('less', 'a { b: 10px\\9; c: 10px + 5px\\9; }')).toBe('a { b: 10px\\9; c: 15px\\9; }');
    expect(await render('less', '@n: 5; a { b: 2px * @{n}; }')).toBe('a { b: calc(2px * 5); }');
  });

  it.each([
    '@v: 7F; a { b: U+0-@v + 1; }',
    '@v: 7F; a { b: (U+0-@v + 1); }',
    '@v: 7F; a { b: 1 - U+0-@v; }',
    '@v: 7F; @w: U+0-@v; a { b: @w + 1; }',
    '@v: 7F; @w: U+0-@{v}; a { b: (@w) + 1; }',
    '@v: 7; a { b: foo-@{v} + 1; }',
    '@v: 7; @w: foo-@{v}; a { b: 1px * @w; }'
  ])('is still a word where a variable completes it: %s', async (source) => {
    await expect(render('less', source)).rejects.toMatchObject({ code: 'eval/invalid-operand' });
  });

  it('keeps such a word where no operation computes', async () => {
    expect(await render('less', '@v: 7; a { b: calc(foo-@{v} + 1); c: U+0-@v / 2; }')).toBe('a { b: calc(foo-7 + 1); c: U+0-7 / 2; }');
  });

  it('still computes math whose left operand only starts with `u`', async () => {
    expect(await render('less', '@u: 1; a { b: (@u+26); c: (2 + 26); }')).toBe('a { b: 27; c: 28; }');
  });
});

/* What is glued to a range is the range's, so it does not end inside a name or before a `(`. */
/* Text that only looks like a word: a key and a `--x` value are opaque (ledger V3). */
describe('a Less map key and a custom-property map value are not words', () => {
  const EACH = '@s: { 0: 0px; 1: 4px; }; each(@s, #(@v, @k) {';
  it.each([
    [`${EACH} .r when not (@k = 0) { m-@{k}: -@v; } });`, '.r { m-1: -4px; }'],
    [`${EACH} .r when (@k = 1) { m-@{k}: @v; } });`, '.r { m-1: 4px; }'],
    [`${EACH} .r-@{k} { a: if((@k = 1), y, n); } });`, '.r-0 { a: n; } .r-1 { a: y; }'],
    ['@m: { --n: 5; }; .r when (@m[--n] = 5) { a: b; }', '.r { a: b; }'],
    ['@s: { 50: 0px; }; each(@s, #(@v, @k) { .r { a: @k * 1%; } });', '.r { a: calc(50 * 1%); }']
  ])('%s', async (source, css) => {
    expect(await render('less', source)).toBe(css);
  });
});

describe('the edge of a unicode-range', () => {
  it.each(DIALECTS)('.%s: keeps glued name characters', async (language) => {
    for (const value of ['U+26.1', 'U+26px', 'U+26%', 'U+0-7F-x', 'f(U+26px)', 'calc(u+0-7f%5)']) {
      expect(await render(language, `a { b: ${value}; }`)).toBe(`a { b: ${value}; }`);
    }
  });

  it.each(['u+calc(1px + 2px)', 'u+abs(1 + 2)', 'u+f-x(1 + 2)'])('is not a range where the `+` stands before a function: %s', async (value) => {
    expect(await render('css', `a { b: ${value}; }`)).toContain('(1');
    await expect(render('less', `a { b: ${value}; }`)).rejects.toMatchObject({ code: 'eval/invalid-operand' });
  });

  it.each(['U+26(x)', 'U+26-g(x)', 'f(U+26-g(x))', 'U+4??g(x)', 'calc(U+26%g(x))', 'if(media(a: U+26-g(x)): 1)'])('keeps a group glued to it: %s', async (value) => {
    for (const language of DIALECTS) {
      expect(await render(language, `a { b: ${value}; }`), language).toBe(`a { b: ${value}; }`);
    }
  });

  it.each(DIALECTS)('.%s: keeps a group glued to it in a feature', async (language) => {
    for (const at of ['@media', '@container', '@supports']) {
      expect(await prelude(language, `${at} (a: U+26-g(x))`)).toBe(`${at} (a: U+26-g(x))`);
    }
  });

  it('reads the value of a group glued to it in .less and .scss', async () => {
    for (const [language, name] of [['less', '@x'], ['scss', '$x']] as const) {
      expect(await render(language, `${name}: 1; a { b: f(U+26-g(${name}, 2)); c: U+26-g(); d: U+26(1px + 2px); }`))
        .toBe('a { b: f(U+26-g(1, 2)); c: U+26-g(); d: U+26(3px); }');
      await expect(render(language, 'a { b: U+26-g(x) + 1; }')).rejects.toMatchObject({ code: 'eval/invalid-operand' });
    }
  });

  it.each(DIALECTS)('.%s: reads a long run in linear time', async (language) => {
    const run = `U+26${'U+2222'.repeat(20_000)}`;
    const start = performance.now();
    await render(language, `a { b: ${run}(1); }`).catch(() => undefined);
    await render(language, `a { b: ${run}; }`);
    await new Compiler({}).renderString(`@container style(--a: b${' '.repeat(100_000)}c) { a { b: c; } }`, { language, extension: `.${language}` });
    expect(performance.now() - start).toBeLessThan(5000);
  });

  it('leaves a glued `@x` to css', async () => {
    expect(await render('css', 'a { b: U+26-@v; }')).toBe('a { b: U+26-@v; }');
  });

  it('ends before a glued sign that starts no name', async () => {
    expect(await render('less', 'a { b: calc(U+26- 1); c: calc(U+26-(1 + 2)); d: f(U+26-#fff); }'))
      .toBe('a { b: calc(U+26 - 1); c: calc(U+26 - (1 + 2)); d: f(U+26 - #fff); }');
    for (const language of ['css', 'jess'] as const) {
      expect(await prelude(language, '@media (a: U+26% 1)')).toBe('@media (a: U+26% 1)');
    }
  });

  it('takes the variable that ends it into the token', async () => {
    for (const end of ['@{e}', '@e']) {
      expect(await render('less', `@e: 7F; @font-face { unicode-range: U+0-${end}, U+26; }`)).toBe('@font-face { unicode-range: U+0-7F, U+26; }');
      expect(await render('less', `.m(@e) { unicode-range: U+0-${end}; } a { .m(7F); }`)).toBe('a { unicode-range: U+0-7F; }');
      expect(await render('less', `@e: 7F; a { b: calc(U+0-${end}); }`)).toBe('a { b: calc(U+0-7F); }');
      expect(await render('less', `@e: 7F; @media (a: U+0-${end}) { b { c: d; } }`)).toBe('@media (a: U+0-7F) { b { c: d; } }');
    }
  });
});

/*
 * The conditions of web-platform-tests css/css-conditional/container-queries/
 * at-container-style-parsing.html, the ones it expects to be unknown included:
 * an unknown query is `<general-enclosed>`, which parses.
 */
const WPT = [
  'style(--my-prop: foo)',
  'style(--my-prop: foo - bar ())',
  'style(not ((--foo: calc(10px + 2em)) and ((--foo: url(x)))))',
  'style((--foo: bar) or (--bar: 10px))',
  'style(--my-prop:)',
  'style(--my-prop: )',
  'style(--foo: bar !important)',
  'style(--foo)',
  'style(--my-prop: attr(data-foo))',
  'style(--foo >= --bar)',
  'style(--foo = --bar)',
  'style(--foo <= --bar)',
  'style(10px > 10em)',
  'style(--foo >= 10em)',
  'style(10px > --bar)',
  'style(10px = --bar)',
  'style(--foo < --bar)',
  'style(10px <= 10em)',
  'style(10px = 10em)',
  'style(10px <= calc(10em + 20em))',
  'style(calc(10em + 20em) < 10px)',
  'style(--foo < 10em)',
  'style(10px <= --bar)',
  'style(--foo < --bar <= --baz)',
  'style(--foo >= --bar > --baz)',
  'style(--foo > 10px > 10em)',
  'style(10px < --foo < 10em)',
  'style(10px < --foo <= 10em)',
  'style(10px <= --foo < 10em)',
  'style(10px > 10em > --foo)',
  'style(10px < 10em < 10)',
  'style(var(--p) < calc(100 + 200))',
  'style(attr(data-foo type(<number>)) < var(--p) < var(--q))',
  'style(--foo < initial)',
  'style(10px <= env(safe-area-inset-top) < 20px)',
  'style(--foo: bar;)',
  'style(style(--foo: bar))',
  'style(10px < 10em > 10)',
  'style( < 10em)',
  'style(10px < 10em !)',
  'style(10px ! < 10em)'
];

describe.each(DIALECTS)('every web-platform-tests style query is written as authored: .%s', (language) => {
  it.each(WPT)('%s', async (query) => {
    const written = query.replace('(--my-prop:)', '(--my-prop: )');
    for (const frame of ['@container %', '@media %', '@container (%)', '@container not %', '@container % and (width > 1px)']) {
      expect(await prelude(language, frame.replace('%', () => query))).toBe(frame.replace('%', () => written));
    }
  });

  it.each(['--a:', '--a: ', '--a:\n', '--a : ', '--a:/*c*/'])('an empty value: %j', async (feature) => {
    const css = await prelude(language, `@container style(${feature})`);
    expect(css).toMatch(/^@container style\(--a ?: ?(\/\*c\*\/)?\)$/);
    expect(await prelude(language, css)).toBe(css);
  });

  it('keeps a backslash before a newline, in a string or not', async () => {
    for (const value of ['a\\\nb', '(a\\\nb)', '"a\\\nb"']) {
      const { css } = await new Compiler({}).renderToResult({ source: `@container style(--a: ${value}) { c { d: e; } }`, filePath: `/x.${language}` });
      expect(css).toContain(`style(--a: ${value})`);
      expect(await render(language, `a { --b: ${value}; }`)).toContain('a\\ b');
    }
  });

  it('keeps an escaped parenthesis in a url', async () => {
    for (const query of ['(foo(url(a\\)b)))', '(style(--x: url(a\\)b)))', 'style(--x: url(a\\)b))', 'foo(url(a\\)b))']) {
      expect(await prelude(language, `@container ${query}`)).toBe(`@container ${query}`);
    }
  });
});

/*
 * A style query's value is a custom property's at every depth (ledger P38): only
 * `${…}` interpolates, and any other `$` is text.
 */
it.each(DIALECTS)('.%s: writes a `//` in a condition function as written', async (language) => {
  for (const query of ['@container selector(a//b)', '@container scroll-state(a//b)', '@media font-tech(a//b)']) {
    expect(await prelude(language, query)).toBe(query);
  }
});

describe('.jess: a `$` in a style() value is text', () => {
  it.each([
    'style(--a: $x)',
    'style(--a: $(x))',
    'style(--a: $[x])',
    'style(--a: ${1})',
    'style((--a: $x) and (--b: 1))',
    'style(not (--a: $x))',
    'style((--a: url(a$b.png)) and (--b: 1))',
    'style((--a: $(x)) and (--b: 1))',
    'style(a$b)',
    'style(a$b: c)',
    'style(--a$b: c)',
    'style(url($x))'
  ])('%s', async (query) => {
    for (const at of ['@container', '@media']) {
      expect(await prelude('jess', `$x: q; ${at} ${query}`)).toBe(`${at} ${query}`);
    }
  });

  it.each(['foo(url(a$b.png))', 'foo(url($x))', 'foo(a$b)', 'selector(a[href$="x"])', 'foo(a$=b)', 'style("$x")', 'style(\\$x)'])('%s keeps a `$` that opens nothing', async (query) => {
    for (const at of ['@container', '@media']) {
      expect(await prelude('jess', `$x: q; ${at} ${query}`)).toBe(`${at} ${query}`);
    }
  });

  it('reads `${…}` in any prelude function', async () => {
    expect(await prelude('jess', '$x: q; @container foo(a ${x})')).toBe('@container foo(a q)');
    expect(await prelude('jess', '$x: q; @media foo((${x}) b/c)')).toBe('@media foo((q) b/c)');
  });
});

/*
 * Outside such a value a prelude interpolates with `${…}` only, at every depth
 * (ledger P13, P16). A bare `$x` is an error at that `$`; the parse carries on
 * past it (P45).
 */
describe('.jess: a bare `$x` in a prelude function is an error at the `$`', () => {
  const report = async (source: string) => {
    const { errors } = await new Compiler({}).renderToResult(
      { source, filePath: '/proj/prelude.jess' },
      { suppressWarnings: true }
    );
    return errors.map(({ code, line, column }) => [code, line, column]);
  };

  it.each([
    ['@container style($x) {}', 18],
    ['@container style((--a) and ($x)) {}', 29],
    ['@container foo($x) {}', 16],
    ['@media style($x) {}', 14],
    ['@media foo([$x]) {}', 13],
    ['@container foo(myurl($x)) {}', 22],
    ['@container foo(my($x)) {}', 19],
    ['@supports foo($x) {}', 15],
    ['@supports foo([$(x)]) {}', 16]
  ])('%s', async (source, column) => {
    expect(await report(`$x: q;\n${source}`)).toEqual([['parse/unsupported-bare-variable-interpolation', 2, column]]);
  });

  it('carries on to the next problem', async () => {
    expect(await report('$x: q;\n@container style($x $x) {}\n@media foo($x) {}')).toHaveLength(3);
  });
});
