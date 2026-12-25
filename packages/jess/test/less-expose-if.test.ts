import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Compiler } from '../src/index.js';
import { unkeyed, unkeyedNames } from './unkeyed.js';

/* eslint-disable @typescript-eslint/naming-convention -- keys are custom property names. */

/**
 * An `if()` whose condition reads an exposed variable (ledger A4, owner
 * 2026-12-24: "@less.if compiles to `var(--foo, {compiled-value})`, and `if`
 * gets bundled and the runtime sets `--foo`"), and the names of the properties
 * the runtime computes: a readable prefix, the stylesheet's key and the
 * recipe's. What the page writes for a new value is tested where its module is
 * built (`packages/rollup-plugin-jess/test/if.test.ts`).
 */

const compile = async (source: string, language: 'less' | 'jess' = 'less', filePath = `entry.${language}`, compress = false) =>
  new Compiler(compress ? { output: { compress } } : {}).renderToResult({ filePath, source, language });

/** The stylesheet `body` with `@expose` naming each of `values`. */
const exposing = (values: Readonly<Record<string, string>>, body: string): string =>
  `@expose ${Object.keys(values).join(', ')};\n${plain(values, body)}`;

const plain = (values: Readonly<Record<string, string>>, body: string): string =>
  `@use "#less";\n${Object.entries(values).map(([name, value]) => `@${name}: ${value};\n`).join('')}${body}`;

describe('an if() whose condition reads an exposed variable', () => {
  it('is a var() of the taken branch, and a recipe of the condition and every branch', async () => {
    const { css, runtime, errors } = await compile(exposing({ theme: 'light' }, '.a { color: @less.if((@theme = dark), white, black); }'));
    expect(errors).toEqual([]);
    expect(css).toMatch(/^\.a \{\n {2}color: var\(--theme-if-\w{5}-\w{4}, black\);\n\}\n$/);
    expect(unkeyedNames(runtime)).toMatchObject({
      defaults: { theme: 'light' },
      derived: { '--theme-if': { if: [[{ g: 'text', value: { export: 'theme' } }, 'white'], [null, 'black']] } }
    });
  });

  /* What the page still has to ask, once the compile has settled the operator and the other operand. */
  it.each([
    ['a word, by its spellings', '@x = dark', { g: 'text', value: { export: 'x' }, in: ['dark', '"dark"', '\'dark\''] }],
    ['a colour, by its names or a hex', '@x = #f00', { g: 'text', value: { export: 'x' }, in: ['"#f00"', '\'#f00\''], color: { rgb: [255, 0, 0], alpha: 1, names: ['red'] } }],
    ['a number', '10px >= @x', { g: 'number', op: '<=', value: { export: 'x' }, number: 10, unit: 'px', bytes: '10px' }],
    ['a flag', '@x', { g: 'text', value: { export: 'x' }, in: ['true'] }],
    ['a type', '@less.isnumber(@x)', { g: 'bool', value: { args: [{ export: 'x' }], body: { name: 'isNumberOf', any: true } } }],
    ['a word a function gives', '@less.e(@x) = dark', { g: 'node', value: { args: [{ export: 'x' }] }, in: ['Keyword dark', 'Any dark', 'Quoted ~"dark"', 'Quoted "dark"', 'Quoted \'dark\''] }],
    ['a stored condition, as itself', '@less.boolean(@x = dark) = false', { g: 'not', inner: { g: 'text', value: { export: 'x' } } }],
    ['only the part that reads it', '(1 = 1) and (@x = dark) or (1 = 2)', { g: 'text', value: { export: 'x' } }],
    ['the whole comparison of two exposed variables', '@x = @y', { g: 'cmp', op: '=', left: { export: 'x' }, right: { export: 'y' } }]
  ])('leaves the page %s', async (_what, condition, test) => {
    const { runtime, errors } = await compile(exposing({ x: '1px', y: '2px' }, `.a { v: @less.if((${condition}), 1, 2); }`));
    expect(errors).toEqual([]);
    expect(Object.values(runtime!.derived)).toMatchObject([{ if: [[test, expect.any(String)], [null, expect.any(String)]] }]);
  });

  it.each([
    ['in math', '.a { v: @less.if((@theme = dark), 2px, 4px) * 2; }', 'v: calc(var(--theme-if, 4px) * 2);'],
    ['as a mixin argument', '.m(@c) { color: @c; }\n.a { .m(@less.if((@theme = dark), white, black)); }', 'color: var(--theme-if, black);'],
    ['as the input of a function with a CSS form', '.a { v: @less.darken(@less.if((@theme = dark), white, black), 10%); }', 'v: hsl(from var(--theme-if, black) h s clamp(0, l - 10, 100));'],
    ['with no else, as no value', '.a { v: @less.if((@theme = dark), white); }', 'v: var(--theme-if, );'],
    ['of a branch marked !important on every side', '@i: red !important;\n.a { v: @less.if((@theme = dark), @i, @i); }', 'v: var(--theme-if, red) !important;'],
    ['once, however often it is written', '.a { v: @less.if((@theme = dark), 1, 2) @less.if((@theme = dark), 1, 2); }', 'v: var(--theme-if, 2) var(--theme-if, 2);']
  ])('works %s', async (_where, body, printed) => {
    const { css, runtime, errors } = await compile(exposing({ theme: 'light' }, body));
    expect(errors).toEqual([]);
    expect(unkeyed(css)).toContain(printed);
    expect(Object.keys(runtime!.derived)).toHaveLength(1);
  });

  it.each<[string, 'less' | 'jess', string, string]>([
    ['boolean()', 'less', '.a { v: @less.boolean(@theme = dark); }', 'v: var(--theme-boolean, false);'],
    ['boolean() in a call written out', 'less', '.a { v: foo(@less.boolean(@theme = dark)); }', 'v: foo(var(--theme-boolean, false));'],
    ['a .jess computation', 'jess', '.a { v: $($theme == dark); }', 'v: var(--theme-boolean, false);'],
    ['a .jess computation in a call written out', 'jess', '.a { v: foo($($theme == dark)); }', 'v: foo(var(--theme-boolean, false));'],
    ['a call written out, such as an if() without its module', 'less', '.a { v: if((@theme = dark), 1, 2); }', 'v: if(var(--theme-boolean, false), 1, 2);'],
    ['a written boolean()', 'less', '.a { v: boolean(@theme = dark); }', 'v: boolean(var(--theme-boolean, false));'],
    ['a list in an unknown function', 'less', '.a { v: foo(1 (@theme = dark)); }', 'v: foo(1 var(--theme-boolean, false));'],
    ['a written call in math', 'less', '.a { v: (foo(@theme = dark) + 1); }', 'v: calc(foo(var(--theme-boolean, false)) + 1);'],
    ['a variable a written call reads', 'less', '@e: (@theme = dark);\n.a { v: foo(@e); }', 'v: foo(var(--theme-boolean, false));'],
    ['the input of a computed call', 'less', '.a { v: @less.length((@theme = dark)); }', 'v: var(--theme-length, 1);']
  ])('is a var() of a condition whose own value is used: %s', async (_where, language, body, printed) => {
    const { css, errors } = await compile(language === 'less' ? exposing({ theme: 'light' }, body) : `@-expose theme;\n$theme: light;\n${body}`, language);
    expect(errors).toEqual([]);
    expect(unkeyed(css)).toContain(printed);
  });

  it('gives the runtime a colour function as written, as a hex when the runtime does not read it, and prints it as written', async () => {
    const { css, runtime } = await compile(exposing({ theme: 'light', brand: 'rgb(200, 0, 0)', list: 'a, hsl(0, 100%, 40%) hsl(0turn 100% 40%)' }, '.a { v: @less.if((@theme = dark) and (@brand = red), 1, 2) @less.length(@list) @brand; }'));
    expect(runtime!.defaults).toEqual({ theme: 'light', brand: 'rgb(200, 0, 0)', list: 'a, hsl(0, 100%, 40%) #cc0000' });
    expect(css).toContain('var(--brand, rgb(200, 0, 0));');
  });

  it('writes nothing for a missing else, for which the page sets a space', async () => {
    const { runtime } = await compile(exposing({ theme: 'dark' }, '.a { v: @less.if((@theme = dark), white); }'));
    expect(unkeyedNames(runtime!.derived)).toMatchObject({ '--theme-if': { if: [[{}, 'white'], [null, '']] } });
  });

  it('is the taken branch when its condition reads no exposed variable', async () => {
    const { css, runtime } = await compile(exposing({ theme: 'light' }, '.a { v: @less.if((1 = 1), @theme, 2); w: @less.if((1 = 2), @less.lightness(3px), 4); }'));
    expect(css).toBe('.a {\n  v: var(--theme, light);\n  w: 4;\n}\n');
    expect(runtime!.derived).toEqual({});
  });

  it('is the taken branch when what it reads cannot change it', async () => {
    const { css, runtime } = await compile(exposing({ theme: 'dark' }, '.a { v: @less.if((@theme = dark) and (1 = 2), 1, @theme); }'));
    expect(css).toBe('.a {\n  v: var(--theme, dark);\n}\n');
    expect(runtime!.derived).toEqual({});
  });

  it('leaves a CSS if() as it is', async () => {
    const { css, runtime } = await compile('@-expose brand;\n$brand: #c00;\n.a { color: if(style(--x: 1): $brand; else: blue); }', 'jess');
    expect(css).toContain('color: if(style(--x: 1): var(--brand, #c00); else: blue);');
    expect(runtime!.derived).toEqual({});
  });

  it('is decided the same way in .jess, over a chain of branches', async () => {
    const source = '$theme: light;\n.a { color: if($($theme == dark): white; $($theme == dim): gray; else: black); }';
    const { css, runtime, errors } = await compile(`@-expose theme;\n${source}`, 'jess');
    expect(errors).toEqual([]);
    expect(unkeyed(css)).toContain('color: var(--theme-if, black);');
    expect(Object.values(runtime!.derived)).toMatchObject([{ if: [[{ in: ['dark'] }, 'white'], [{ in: ['dim'] }, 'gray'], [null, 'black']] }]);
  });

  it.each([
    ['a branch that fails', '.a { v: @less.if((@theme = dark), @less.lightness(10px), 1); }', 'eval/invalid-function', 35],
    ['a branch that names nothing', '.a { v: @less.if((@theme = dark), @nope, 1); }', 'resolve/name-not-found', 35]
  ])('reports %s where it is written, though the compile does not take it', async (_what, body, code, column) => {
    const { errors } = await compile(exposing({ theme: 'light' }, body));
    expect(errors).toMatchObject([{ code, line: 4, column }]);
  });

  it.each([
    ['a mixin guard', '.m() when (@less.if((@theme = dark), true, false)) { a: b; }\n.a { .m(); }', 'outside a CSS value'],
    ['a mixin guard, through a boolean variable', '@d: @less.boolean(@theme = dark);\n.m() when (@d) { a: b; }\n.a { .m(); }', 'outside a CSS value'],
    ['an if() of blocks', '.a { @less.if((@theme = dark), { a: b; }, { c: d; }); }', 'outside a CSS value'],
    ['a selector', '@s: @less.if((@theme = dark), a, b);\n.x-@{s} { a: b; }', 'outside a CSS value'],
    ['a media query', '@s: @less.if((@theme = dark), 1px, 2px);\n@media (min-width: @s) { .a { a: b; } }', 'outside a CSS value'],
    ['an each() list', '@less.each(@less.if((@theme = dark), 1 2, 3), { .a { v: @value; } });', 'read for its parts'],
    ['a value inside a written call the condition compares', '.a { v: @less.if((foo(@theme) = dark), 1, 2); }', 'an `if()` condition or branch computes with'],
    ['a condition written out', '@e: (@theme = dark);\n.a { v: @e; }', 'outside a CSS value'],
    ['a comparison with a function, which the page cannot read', '.a { v: @less.if((@theme = foo(1)), 1, 2); }', 'a comparison with `foo(1)`'],
    ['a pick between !important and not', '@i: red !important;\n.a { v: @less.if((@theme = dark), @i, blue); }', 'one that is not']
  ])('rejects a read in %s', async (_where, body, reason) => {
    const { errors } = await compile(exposing({ theme: 'light' }, body));
    expect(errors).toMatchObject([{ code: 'eval/expose-not-a-value', reason: expect.stringContaining(reason) }]);
  });
});

describe('an error of an exposed variable', () => {
  const outside = 'outside a CSS value';
  it.each([
    ['the name in `@@x`', 'dark', '.a {\n  v: @@x; }', outside, 5, 6],
    ['a string a selector reads', 'dark', '@s: "x @{x}";\n.a-@{s} { a: b; }', outside, 4, 8],
    ['a map a member is read from', '{ a: 1 }', '.a { v: @x[a]; }', 'read for its parts', 4, 9],
    ['the file an @import names', 'less-expose', '@import "@{x}.less";', outside, 4, 10],
    ['the file data-uri() reads', '"less-expose-if"', '.a { v: @less.data-uri("./@{x}.test.ts"); }', 'as the name of a file to read, which a page cannot do', 4, 27]
  ])('points at the read in %s', async (_where, x, body, reason, line, column) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'less-expose-'));
    fs.writeFileSync(path.join(directory, 'less-expose.less'), '.b { c: d; }');
    fs.writeFileSync(path.join(directory, 'less-expose-if.test.ts'), '');
    try {
      const { errors } = await compile(exposing({ x }, body), 'less', path.join(directory, 'theme.less'));
      expect(errors).toMatchObject([{ code: 'eval/expose-not-a-value', reason: expect.stringContaining(reason), line, column }]);
    } finally {
      fs.rmSync(directory, { recursive: true });
    }
  });
});

describe('the names of generated properties', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const source = exposing({ theme: 'light', sizes: '1px 2px' }, '.a { color: @less.if((@theme = dark), white, black); width: @less.extract(@sizes, 1); }');
  const names = async (filePath: string, text = source, compress = false): Promise<string[]> =>
    Object.keys((await compile(text, 'less', filePath, compress)).runtime!.derived);

  it('hold a prefix, the stylesheet\'s key and the recipe\'s, the same in every compile', async () => {
    const written = await names('src/a.less');
    expect(written).toEqual([expect.stringMatching(/^--theme-if-\w{5}-\w{4}$/), expect.stringMatching(/^--sizes-extract-\w{5}-\w{4}$/)]);
    await expect(names('src/a.less')).resolves.toEqual(written);
    await expect(names('src/a.less', source, true)).resolves.toEqual(written);
    await expect(names(`${process.cwd()}/src/a.less`)).resolves.toEqual(written);
  });

  it('differ between two stylesheets, even for one computation', async () => {
    const all = await Promise.all([names('src/a/theme.less'), names('src/b/theme.less'), names('src/theme.less')]);
    expect(new Set(all.flat()).size).toBe(6);
  });

  it('stay when another computation is added above', async () => {
    const written = await names('src/a.less');
    const edited = await names('src/a.less', source.replace('.a {', '.b { width: @less.extract(@sizes, 2); }\n.a {'));
    expect(edited).toHaveLength(3);
    expect(edited).toEqual(expect.arrayContaining(written));
  });

  it('are the same under another root, and need none', async () => {
    const written = await names(`${process.cwd()}/src/a.less`);
    vi.spyOn(process, 'cwd').mockReturnValue('/somewhere/else');
    await expect(names('/somewhere/else/src/a.less')).resolves.toEqual(written);
    const outside = await names('/somewhere/a.less');
    expect(outside[0]).toMatch(/^--theme-if-\w{5}-\w{4}$/);
    expect(outside).not.toEqual(written);
  });
});
