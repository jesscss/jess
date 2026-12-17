import { describe, expect, it } from 'vitest';
import { Compiler } from '../src/index.js';

async function render(source: string, extension = '.less', collapseNesting = false): Promise<string> {
  return String(await new Compiler({ output: { collapseNesting } }).renderString(source, { extension }));
}

describe('a `--name` is an identifier in an at-rule header (css-syntax-3 §4.3.11) in every dialect', () => {
  it.each(['.css', '.less', '.scss', '.jess'].flatMap(extension => [
    '@container --c (min-width: 1px)',
    '@container --c',
    '@keyframes --k',
    '@page :--x',
    '@page --p:--x',
    '@page --p'
  ].map(header => [extension, header] as const)))('%s: %s', async (extension, header) => {
    const body = header.startsWith('@page') ? 'a: b;' : 'from {\n    a: b;\n  }';
    const css = `${header} {\n  ${body}\n}\n`;
    expect(await render(css, extension)).toBe(css);
    expect(await render(css, extension, true)).toBe(css);
  });

  it.each(['.css', '.less', '.scss', '.jess'])('%s: calls a dashed function', async (extension) => {
    const css = 'a {\n  b: --c(1) --d;\n}\n';
    expect(await render(css, extension)).toBe(css);
  });

  it.each(['.css', '.less', '.scss', '.jess'])('%s: a `--name(` opens a query function, not a container name', async (extension) => {
    const css = '@container --c(a) {\n  from {\n    a: b;\n  }\n}\n';
    expect(await render(css, extension)).toBe(css);
  });
});

describe('what follows a `--name` is kept, or is an error', () => {
  it.each([
    ['@container --c style(--x: 1) { b { c: d } }', '@container --c style(--x: 1) {'],
    ['@container --c scroll-state(stuck: top) { b { c: d } }', '@container --c scroll-state(stuck: top) {'],
    ['@supports (a: --c d) { b { c: d } }', '@supports (a: --c d) {'],
    ['@media (a: --c d) { b { c: d } }', '@media (a: --c d) {'],
    ['@media (a: --c#{1}) { b { c: d } }', '@media (a: --c1) {'],
    ['b { c: --d e; f: --g#{1} h }', 'c: --d e;\n  f: --g1 h;']
  ])('%s', async (source, emitted) => {
    expect(await render(source, '.scss')).toContain(emitted);
    expect(await render(source, '.scss', true)).toContain(emitted);
  });

  it.each(['.css', '.less', '.scss', '.jess'].flatMap(extension => [
    '@container --a --b (x: y)',
    '@container --c d (x: y)',
    '@container --c #{1} (x: y)'
  ].map(header => [extension, header] as const)))('%s: rejects two names in %s', async (extension, header) => {
    await expect(render(`${header} { b { c: d } }`, extension)).rejects.toMatchObject({ code: expect.stringMatching(/^parse\//) });
  });

  it('rejects `not` and other text after a name in SCSS', async () => {
    await expect(render('@container --c not (a) { b { c: d } }', '.scss')).rejects.toMatchObject({ code: expect.stringMatching(/^parse\//) });
    await expect(render('@keyframes --a b { from { c: d } }', '.scss')).rejects.toMatchObject({ code: expect.stringMatching(/^parse\//) });
  });
});

describe('`@custom-selector`', () => {
  it.each(['.css', '.less', '.scss', '.jess'])('%s: is kept', async (extension) => {
    const css = '@custom-selector :--foo h1 > .a, h2[a="b"];\n';
    expect(await render(css, extension)).toBe(css);
  });
});

describe('Less `@custom-selector`', () => {
  it.each([
    '@custom-selector :foo h1;',
    '@custom-selector :--foo h1, h2;',
    '@custom-selector :--foo h1 > .a, h2[a="b"];',
    '@CUSTOM-SELECTOR :--foo h1;'
  ])('is the at-rule when a gap precedes its colon: %s', async (source) => {
    expect(await render(source)).toBe(`${source}\n`);
    expect(await render(`.a { ${source} }`)).toBe(`.a {\n  ${source}\n}\n`);
    expect(await render(`.a { ${source} }`, '.less', true)).toContain(source);
  });

  it('interpolates, and rejects a bare `@name`, as any at-rule prelude does', async () => {
    expect(await render('@x: y; @custom-selector :--@{x} .@{x};')).toBe('@custom-selector :--y .y;\n');
    await expect(render('@x: y; @custom-selector :--a @x;')).rejects.toMatchObject({ code: 'parse/unsupported-bare-variable-interpolation' });
  });

  it('is kept with a block, and with no `;`', async () => {
    expect(await render('@custom-selector :--f h1 { a: b }')).toBe('@custom-selector :--f h1 {\n  a: b;\n}\n');
    expect(await render('.a { @custom-selector :--f h1 }')).toBe('.a {\n  @custom-selector :--f h1;\n}\n');
  });

  it('is a variable when the colon is glued to the name', async () => {
    expect(await render('@custom-selector: x; a { b: @custom-selector }')).toBe('a {\n  b: x;\n}\n');
  });

  it('leaves `@name :value;` a variable for every other name', async () => {
    expect(await render('@unknown-thing :foo h1; a { b: @unknown-thing }')).toBe('a {\n  b: foo h1;\n}\n');
  });
});

describe('a Less at-rule with no grammar of its own: its prelude is tokens', () => {
  const vars = '@x: y; @m: { k: v }; @l: 1px 2px; @q: "s t"; ';

  it.each([
    'z (1 + 1)',
    'fn(1+1,b)',
    'lighten(red, 10%)',
    'percentage(0.5)',
    'a and(b)',
    'selector(a > b)',
    'calc(1px + 1px)',
    'a,b',
    'a .b c',
    '~"a b"',
    'url( a )',
    'url(a@b/@x)',
    '(http://a@b/)',
    '"@x"',
    '(a: "@x")',
    'z (it]s a) [b)c]',
    'z (a:a@x)',
    'z (mailto:me@x.com)',
    'z (a:url(@x/b))',
    'z (a:b@@l)',
    'z (a:.mx()[r])',
    'z (a } b) (a {b: c; d: "}"})',
    'a @ b',
    '= `js`',
    '~`js`',
    '(a: `js`)',
    '(a)`js`',
    '(a) `js`',
    'z [`js`]',
    'url(a\\)b)',
    'z url(a\\)b) (url(\\)))',
    'url(a{b}) url(a;b) url()',
    'url("a" b(c))',
    'z (@media (hover: hover) { @slot; } a { b: @x })',
    '(a: {@x; (b: @x)})'
  ])('computes nothing in `%s` (ledger P2)', async (prelude) => {
    expect(await render(`${vars}@foo ${prelude} { c: d }`)).toBe(`@foo ${prelude} {\n  c: d;\n}\n`);
    expect(await render(`${vars}@foo ${prelude};`)).toBe(`@foo ${prelude};\n`);
    expect(await render(`${vars}.q { @foo ${prelude} { c: d } }`, '.less', true)).toContain(`@foo ${prelude} {`);
  });

  it.each([
    ['@{x} z (1 + @{x}) [@{x}] fn(@{x})', 'y z (1 + y) [y] fn(y)'],
    ['"@{x}" url(@{x}/b) url("@{x}")', '"y" url(y/b) url("y")'],
    ['z (a { b: @x @{x} })', 'z (a { b: @x y })'],
    ['z // c\n @{x} (a // d\n @{x})', 'z y (a y)'],
    ['z (@{x}//c) (a "@{x}"//d)\n)', 'z (y//c) (a "y" )'],
    ['z a(@{x}//c\n) (a: @{x}//d) [@{x}//e]', 'z a(y//c ) (a: y//d) [y//e]'],
    [':first (@{x})', ':first (y)'],
    ['(a) b (@{x}) "@{x}" fn(@{x})', '(a) b (y) "y" fn(y)']
  ])('interpolates `%s` at any depth (ledger P2)', async (prelude, emitted) => {
    expect(await render(`${vars}@foo ${prelude} { c: d }`)).toBe(`@foo ${emitted} {\n  c: d;\n}\n`);
  });

  it.each([
    ['(a: @x)', '(a: y)'],
    ['z (a:@x)', 'z (a:y)'],
    ['z ( /* c */ a /* d */ : @x b)', 'z ( /* c */ a /* d */ : y b)'],
    ['z (@{x}: @x) (a@{x}: @x) (-@{x}: @x)', 'z (y: y) (ay: y) (-y: y)'],
    ['z (a: url("b" @x))', 'z (a: url("b" y))'],
    ['z ((a: @x) and fn(--b: 1 + (@x)))', 'z ((a: y) and fn(--b: 1 + (y)))'],
    ['z (a: @m[k]/@l)', 'z (a: v/1px 2px)'],
    ['z (a:b, @x) (not (a:@x))', 'z (a:b, y) (not (a:y))'],
    ['(a) (b: @x)', '(a) (b: y)'],
    ['z (a: @q)', 'z (a: "s t")'],
    ['z (a: @m[k]//c)\n)', 'z (a: v )'],
    ['z (a: @m[k]// note\n and b)', 'z (a: v and b)'],
    ['z (a: @x()//c)\n)', 'z (a: y )'],
    ['z (a:@x//c)\n)', 'z (a:y )'],
    ['z ( //c)\n a //d)\n: @x)', 'z ( a : y)'],
    [':first (a: @x)', ':first (a: y)']
  ])('reads the variable in the value of `%s` (ledger P7)', async (prelude, emitted) => {
    expect(await render(`${vars}@foo ${prelude} { c: d }`)).toBe(`@foo ${emitted} {\n  c: d;\n}\n`);
  });

  it.each(['@x', 'a @x', 'z (@x)', 'z (a @x)', 'fn(@x)', 'z [a: @x]', 'z (@x: b)', 'z ((a: b) @x)', 'z (a b: @x)', 'z [color:@x]', 'z (1: @x)', 'z ([a]: @x)', 'z (url(a): @x)', 'z url("a" @x)', 'z ("a":@x)', 'z (a/b:@x)', 'z (a, b:@x)', 'z (@x...)', '(a) fn(@x)'])(
    'rejects the bare `@name` in `%s` (ledger P7)',
    async (prelude) => {
      for (const tail of [' { c: d }', ';', ' { $$$ }']) {
        await expect(render(`${vars}@foo ${prelude}${tail}`)).rejects.toMatchObject({ code: 'parse/unsupported-bare-variable-interpolation' });
      }
    }
  );

  /* The call reading of the group right after the name, where `@{…}` does not resolve (ledger P52). */
  it.each([
    ['("@{x}")', 'parse/unresolved-prelude-interpolation'],
    ['(a:"@{x}")', 'parse/unresolved-prelude-interpolation'],
    ['(a:url(b@{x}))', 'parse/unresolved-prelude-interpolation'],
    ['(var(--q, "@{x}" c))', 'parse/unresolved-prelude-interpolation'],
    ['(@{x})', 'parse/syntax-error'],
    ['(@{x}) b', 'parse/syntax-error'],
    ['(@{x} > b)', 'parse/syntax-error'],
    ['(@x)', 'parse/unsupported-bare-variable-interpolation'],
    ['(a:@x)', 'parse/unsupported-bare-variable-interpolation'],
    ['(mailto:me@x.com)', 'parse/unsupported-bare-variable-interpolation']
  ])('stops at `%s` right after the name', async (prelude, code) => {
    await expect(render(`${vars}@foo ${prelude} { c: d }`)).rejects.toMatchObject({ code });
    await expect(render(`${vars}.q { @foo ${prelude} { c: d } }`, '.less', true)).rejects.toMatchObject({ code });
  });

  it('still passes a glued `a:b` to a mixin called through a variable', async () => {
    expect(await render('.mx(@a) { c: "@{a}" } @d: .mx; .q { @d(a:b); }')).toMatch(/^\.q \{\n  c: "a ?: ?b";\n\}\n$/);
  });

  it.each(['`js`', 'a`js` b', 'a, `js`', '(`js`)', 'z (`js`)', 'fn(`js`)'])('still reports removed inline JavaScript in %s', async (prelude) => {
    await expect(render(`@foo ${prelude} { c: d }`)).rejects.toMatchObject({ code: 'parse/unsupported-inline-javascript' });
  });

  it.each([
    '@x :red\n.b { c: d }',
    '@x:red\n.b { c: d }',
    '@x: red\n.b { c: d }',
    '@x:red\n[data-x] { c: d }',
    '@x:red\n@{b} { c: d }',
    '@x:red\na-@{b} { c: d }',
    '@x:red\na::after { c: d }',
    '@x:red\n::selection { c: d }',
    '@x:first-@{b} { c: d }',
    '@x:red\n@b: 2;',
    '@x:red\n@media screen { a { c: d } }',
    '@x:red\n.m();',
    '@x:red\ncolor: blue;',
    '@x:red\ncolor: blue'
  ])('reports %j, a variable with no `;`, at its colon', async (source) => {
    const at = { code: 'parse/syntax-error', message: expect.stringContaining('Missing semicolon'), line: 1 };
    await expect(render(source)).rejects.toMatchObject({ ...at, column: source.indexOf(':') + 1 });
    await expect(render(`.q { ${source} }`)).rejects.toMatchObject({ ...at, column: source.indexOf(':') + 6 });
  });

  it.each([
    ['.m() { @foo url(a { c: d } }\n.q { .m(); }', 'parse/syntax-error', 2, 8],
    ['@foo url(@{x) { c: d }', 'parse/syntax-error', 1, 10],
    ['@foo (a { c: d }', 'parse/syntax-error', 1, 9],
    ['@foo z [(a { c: d }', 'parse/syntax-error', 1, 12],
    ['@foo (a "b) { c: d }', 'parse/unterminated-string', 1, 9]
  ])('reports an unclosed token: %j', async (source, code, line, column) => {
    await expect(render(source)).rejects.toMatchObject({ code, line, column });
  });
});

describe('a `//` in a Less prelude', () => {
  it.each([
    ['@property --x', '{ a: b }'],
    ['@counter-style x', '{ a: b }'],
    ['@page toc', '{ a: b }'],
    ['@utility foo', '{ a: b }'],
    ['@variant dark', '{ a: b }'],
    ['@include foo', '{ a: b }'],
    ['@position-try --x', '{ a: b }'],
    ['@layer a', '{ a { b: c } }'],
    ['@layer a!1', '{ a { b: c } }'],
    ['@foo a/b', '{ a: b }'],
    ['@foo a%', '{ a: b }'],
    ['@custom-media --x screen', ';'],
    ['@tailwind base', ';'],
    ['@layer a, b', ';'],
    ['.a { @apply px-2', '; }'],
    ['@foo z a(b', ' d) { a: b }'],
    ['@foo z a(', ' b) { a: b }'],
    ['@foo z [a', ' b] { a: b }'],
    ['@foo z (a', ': b) { a: b }'],
    ['@foo z (a: 1px', ') { a: b }'],
    ['@foo z (a: {b', '}) { a: b }'],
    ['@foo z (width >= 1px', ') { a: b }'],
    ['@foo (b', ' d) { a: b }']
  ])('is a comment glued to the end of `%s`', async (before, after) => {
    const read = (source: string) => render(`@x: y; ${source}`).catch(() => 'an error');
    for (const newline of ['\n', '\r\n']) {
      const css = await read(`${before}//c${newline}${after}`);
      expect(css).not.toContain('//');
      expect(css).toBe(await render(`@x: y; ${before}${newline}${after}`));
    }
    const atEnd = await read(`${before}//c`);
    expect(atEnd).not.toContain('//');
    expect(atEnd).toBe(await read(before));
  });

  it.each(['http://a.b/c', 'z (a: url(http://a//b))', 'z (http://a.b/c)', 'z [a:b://c]', '"a//b"', 'url(//a)', '(a: url(http://a//b))'])(
    'is text in `%s`',
    async (prelude) => {
      expect(await render(`@foo ${prelude};`)).toBe(`@foo ${prelude};\n`);
    }
  );

  it('is text glued to an `@{…}`, whose value may end in a `:`', async () => {
    const css = '@foo https://a.b/c;\n.d {\n  e: f;\n}\n';
    expect(await render('@s: ~"https:"; @foo @{s}//a.b/c;\n.d { e: f }')).toBe(css);
    expect(await render('@s: ~"https:"; @foo z (@{s}//a.b/c);\n.d { e: f }')).toBe(css.replace('https://a.b/c', 'z (https://a.b/c)'));
    expect(await render('@s: ~"https:"; @layer @{s}//a.b/c;\n.d { e: f }')).toBe(css.replace('@foo', '@layer'));
  });

  it.each(['a//b', 'z (c//d)', 'z (a: @x//b)'])('takes the rest of the line, so `@foo %s;` is an error', async (prelude) => {
    await expect(render(`@x: y; @foo ${prelude};`)).rejects.toMatchObject({ code: 'parse/syntax-error' });
    await expect(render(`@x: y; @foo ${prelude} { c: d }`)).rejects.toMatchObject({ code: 'parse/syntax-error' });
  });
});

describe('a Less `@layer` header', () => {
  it.each([
    ['a.--b', 'a.--b'],
    ['a,b', 'a, b'],
    ['A.b.c , d', 'A.b.c, d'],
    ['@{x}', 'y'],
    ['a.@{x}, @{x}.b', 'a.y, y.b'],
    ['~"a b"', 'a b'],
    ['~"@{x}.b", c', 'y.b, c'],
    ['a. b, c .d', 'a.b, c.d'],
    ['a@{x}-b.@{x}1', 'ay-b.y1'],
    ['"@{x}", url(@{x}), a(@{x})', '"y", url(y), a(y)'],
    ['~"a".@{x}', 'a.y'],
    ['@{x}//c, b.@{x}//d', 'y//c, b.y//d'],
    ['', '']
  ])('%s', async (header, emitted) => {
    const prelude = emitted === '' ? '' : ` ${emitted}`;
    expect(await render(`@x: y; @layer ${header};`)).toBe(`@layer${prelude};\n`);
    expect(await render(`@x: y; .q { @layer ${header} { b { c: d } } }`)).toContain(`@layer${prelude} {`);
  });

  it.each([
    'a', 'A.b.c', '--a.--b', 'a\\.b', 'é', 'a, b.c', 'a b', 'a, ,b', 'a,,b', ',a', 'a,',
    '"a"', '\'a  b\'', 'a, "b"', 'url(a)', 'url(a\\)b)', 'url("a" b)', 'a url(http://b/c)',
    '1', '1.0', '+.50px', '50%', '1e3', 'a 1', 'a.1', '1a', 'a(b)', 'a()', 'a(1 + 1)', 'lighten(red, 10%)', 'a (1 + 1)', 'a (b: c)', 'a [b;c]', '[a]', '(a: b)',
    'a:b', 'a: b', 'a:first', 'a::b', 'a and(b)', 'a not (b)',
    'a..b', 'a.', '.a', 'a/b', 'a / b', 'a!b', '&', '*', '#a', 'a + b', 'a>b', 'a=b', '$a', '|a', '-', 'a~b', 'a ~ b', 'a~~b', '1~b', 'a~ b', 'a @ b', 'http:', '<!-- a -->',
    '/* c */ a', 'a /* c */ b', 'a(/* c */ b)', '"/* c */"', 'a)', 'a]', '(a', '"a'
  ])('with no Less syntax reads as in CSS: `%s`', async (header) => {
    for (const source of [`@layer ${header};`, `@layer ${header} { b { c: d } }`, `.q { @layer ${header} { b { c: d } } }`]) {
      const read = (extension: string) => render(source, extension).catch(() => 'an error');
      expect(await read('.less')).toBe(await read('.css'));
    }
  });

  it.each(['a~"b"', '~"a"b'])('sets a glued `~"…"` apart: %s', async (header) => {
    expect(await render(`@layer ${header};`)).toBe('@layer a b;\n');
  });

  it('writes the gaps between names one way', async () => {
    expect(await render('@layer a,b , c .d,"e";')).toBe('@layer a, b, c.d, "e";\n');
    expect(String(await new Compiler({ output: { compress: true } }).renderString('@layer a , b. c;', { extension: '.less' }))).toBe('@layer a,b.c;');
  });

  it.each([
    ['~a', 'parse/syntax-error'],
    ['a ~b', 'parse/syntax-error'],
    ['~`js`', 'parse/syntax-error'],
    ['`js`', 'parse/unsupported-inline-javascript'],
    ['"a" `js`', 'parse/unsupported-inline-javascript'],
    ['@x', 'parse/unsupported-bare-variable-interpolation'],
    ['a, @x', 'parse/unsupported-bare-variable-interpolation']
  ])('rejects `%s`', async (header, code) => {
    await expect(render(`@layer ${header};`)).rejects.toMatchObject({ code });
    await expect(render(`@layer ${header} { b { c: d } }`)).rejects.toMatchObject({ code });
  });

  it('reports a variable that lost its `;` at its colon', async () => {
    await expect(render('@layer:red\n.b { c: d }')).rejects.toMatchObject({ code: 'parse/syntax-error', line: 1, column: 7 });
  });
});

describe('Less `@{…}` glued to a media term', () => {
  it.each([
    ['@s: een;', 'scr@{s}', 'screen'],
    ['@s: creen;', 's@{s} and (min-width: 1px)', 'screen and (min-width: 1px)'],
    ['@s: een;', 'scr@{s}, print', 'screen, print'],
    ['@s: scr;', '@{s}een', 'screen'],
    ['@s: r; @t: ee;', 'sc@{s}@{t}n', 'screen'],
    ['@s: een;', 'not scr@{s}', 'not screen'],
    ['@s: screen;', 'a @{s}', 'a screen'],
    ['@s: y;', '@{s}foo(bar)', 'yfoo(bar)'],
    ['@s: scr;', '@{s}een(a)', 'screen(a)'],
    ['@s: cr;', 's@{s}een(a) and (b: c)', 'screen(a) and (b: c)'],
    ['@s: y;', '@{s}(a)', 'y (a)'],
    ['@s: y;', 'a@{s}(b) and (c)', 'ay(b) and (c)'],
    ['@s: y;', 'foo(bar)@{s}', 'foo(bar) y'],
    ['', 'foo(bar)baz', 'foo(bar) baz']
  ])('%s @media %s', async (vars, query, emitted) => {
    const rule = '{ .a { b: c } }';
    expect(await render(`${vars} @media ${query} ${rule}`)).toBe(`@media ${emitted} {\n  .a {\n    b: c;\n  }\n}\n`);
    expect(await render(`${vars} .q { @media ${query} ${rule} }`, '.less', true)).toBe(`@media ${emitted} {\n  .q .a {\n    b: c;\n  }\n}\n`);
    expect(await render(`${vars} @import "a.css" ${query};`)).toBe(`@import "a.css" ${emitted};\n`);
  });

  it('takes no number glued to a function', async () => {
    await expect(render('@media foo(bar)1 { a { b: c } }')).rejects.toMatchObject({ code: 'parse/syntax-error' });
  });
});

describe('Less statements that once lost output or a location', () => {
  it('keeps any keyframe stop name, interpolated or not', async () => {
    expect(await render('@keyframes x { foo { a: b } }')).toBe('@keyframes x {\n  foo {\n    a: b;\n  }\n}\n');
    expect(await render('@s: from; @keyframes x { @{s} { a: b } }')).toBe('@keyframes x {\n  from {\n    a: b;\n  }\n}\n');
  });

  it.each([
    ['\n\n.x { v: @{nope}x; }', 3, 9],
    ['\n\n.@{nope} { a: b }', 3, 2],
    ['.a { v: "@{nope}"; }', 1, 10]
  ])('points at an undefined interpolation: %j', async (source, line, column) => {
    await expect(render(source)).rejects.toMatchObject({ code: 'resolve/name-not-found', line, column });
  });

  it.each([
    ['.a { b: 1; boolean(true) }', 12],
    ['@media screen { b: 1; boolean(true) }', 23]
  ])('reports a value that stands as a statement: %s', async (source, column) => {
    await expect(render(source)).rejects.toMatchObject({ code: 'eval/invalid-statement', line: 1, column });
  });

  it.each([
    '.x { a: selector(1px) { b: c; } }',
    '.x { a:hover selector(1px) { b: c; } }',
    '.x { a:b selector(1px), .c { d: e } }'
  ])('reports a rule whose prelude is not a selector: %s', async (source) => {
    await expect(render(source)).rejects.toMatchObject({
      code: 'parse/invalid-rule-prelude',
      message: expect.stringContaining('This rule\'s prelude is not a selector'),
      line: 1,
      column: 6
    });
  });
});
