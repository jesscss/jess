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

  it('is one token beside an operator', async () => {
    for (const source of ['a { b: f(U+26 + 1); }', 'a { b: f(1 + U+26); }', 'a { b: (U+26 + 1); }', '@media (a: U+26 + 1) { b { c: d; } }']) {
      expect(await render('less', source)).toBe(source);
    }
  });

  it('still computes math whose left operand only starts with `u`', async () => {
    expect(await render('less', '@u: 1; a { b: (@u+26); c: (2 + 26); }')).toBe('a { b: 27; c: 28; }');
  });
});

/*
 * No operation is defined over a unicode-range, so a run holding one is the
 * component values it is written as: glued tokens stay glued, and a separating
 * operator is spaced (ledger F1, P34). `[written, printed]`.
 */
const RUNS = [
  ['U+26/1', 'U+26 / 1'],
  ['1/U+26', '1 / U+26'],
  ['U+26 / U+4??', 'U+26 / U+4??'],
  ['U+26*1', 'U+26 * 1'],
  ['U+26 % 1', 'U+26 % 1'],
  ['U+26 - 1', 'U+26 - 1'],
  ['1 + 2 + U+26', '1 + 2 + U+26'],
  ['U+26 + 1 / 2', 'U+26 + 1 / 2'],
  ['U+26+1', 'U+26+1'],
  ['U+26-x', 'U+26-x'],
  ['U+26px', 'U+26px'],
  ['U+26%', 'U+26%'],
  ['U+26.1', 'U+26.1'],
  ['U+26 -x', 'U+26 -x'],
  ['1 -U+26', '1 -U+26'],
  ['U+26/*c*//1', 'U+26 / 1'],
  ['U+26/@x', 'U+26 / 5'],
  ['U+26 + @x', 'U+26 + 5']
] as const;

describe('a Less run that holds a unicode-range is written, never computed', () => {
  it.each([
    'a { b: %; }',
    'a { b: f(%); }',
    'a { b: f(g(%), 1); }',
    'a { b: min(%); }',
    'a { b: (%); }',
    'a { b: [%]; }',
    '@media (a: %) { b { c: d; } }',
    '@container (a: %) { b { c: d; } }'
  ])('%s', async (frame) => {
    for (const [written, printed] of RUNS) {
      expect(await render('less', `@x: 5; ${frame.replace('%', () => written)}`)).toBe(frame.replace('%', () => printed));
    }
  });

  it.each([
    '@v: %; a { b: @v; }',
    '.m(@a) { b: @a; } a { .m(%); }',
    '.m(@a) { b: @a; } a { .m(@a: %); }',
    '.m(@a: %) { b: @a; } a { .m(); }',
    '@m: { k: %; } a { b: @m[k]; }',
    'a { b: % !important; }'
  ])('%s', async (frame) => {
    for (const [written, printed] of RUNS) {
      expect(await render('less', `@x: 5; ${frame.replace('%', () => written)}`))
        .toBe(`a { b: ${printed}${frame.includes('!important') ? ' !important' : ''}; }`);
    }
  });

  /* In `calc()` a `-` between two operands is its operator, whatever they are (`calc(a -x)`). */
  it('a { b: calc(%); }', async () => {
    for (const [written, printed] of RUNS) {
      expect(await render('less', `@x: 5; a { b: calc(${written}); }`)).toBe(`a { b: calc(${printed.replace(' -', ' - ').replace('-  ', '- ')}); }`);
    }
  });

  it('is one operand of a guard comparison', async () => {
    expect(await render('less', 'a when (U+26/1 = U+26/1) { b: c; } d when (U+26/1 = 1) { e: f; }')).toBe('a { b: c; }');
  });
});

/*
 * An at-rule prelude interpolates with `${…}` only, at every depth (ledger P13,
 * P16). Another `$` is an error at that `$`; the parse carries on past it (P45).
 */
describe('.jess: a `$` that opens no `${…}` in a prelude function is an error at the `$`', () => {
  const report = async (source: string) => {
    const { errors } = await new Compiler({}).renderToResult(
      { source, filePath: '/proj/prelude.jess' },
      { suppressWarnings: true }
    );
    return errors.map(({ code, line, column }) => [code, line, column]);
  };

  it.each([
    ['@container style($x) {}', 18],
    ['@container style(#{$x}) {}', 20],
    ['@container style(--a-#{$x}: b) {}', 24],
    ['@container style(--a-$x: b) {}', 22],
    ['@container style($(x): b) {}', 18],
    ['@container style($[x]: b) {}', 18],
    ['@container style((--a) and ($x)) {}', 29],
    ['@container foo($x) {}', 16],
    ['@media style($x) {}', 14],
    ['@media foo([$x]) {}', 13]
  ])('%s', async (source, column) => {
    expect(await report(`$x: q;\n${source}`)).toEqual([['parse/unsupported-bare-variable-interpolation', 2, column]]);
  });

  it('carries on to the next problem', async () => {
    expect(await report('$x: q;\n@container style($x $x) {}\n@media foo($x) {}')).toHaveLength(3);
  });

  it('reads `${…}` in any prelude function, and `$` in a value, a string or an escape', async () => {
    for (const [source, css] of [
      ['@container foo(a ${x})', '@container foo(a q)'],
      ['@media foo((${x}) b/c)', '@media foo((q) b/c)'],
      ['@container style(--a: $x)', '@container style(--a: $x)'],
      ['@container style("$x")', '@container style("$x")'],
      ['@container style(\\$x)', '@container style(\\$x)']
    ] as const) {
      expect(await prelude('jess', `$x: q; ${source}`)).toBe(css);
    }
  });
});
