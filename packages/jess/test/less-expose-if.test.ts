import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExportArg, ExportIf, ExportRecipe, Fn } from '@jesscss/core';
import * as less from '@jesscss/fns/less';
import { call, color, createRuntime, emitValue, pick, readNamed, readUnnamed, type Derived, type Reader, type RuntimeRecipe } from '@jesscss/fns/runtime';
import { holdRatio } from '@jesscss/patch-css';
import { Compiler } from '../src/index.js';
import { unkeyed, unkeyedNames } from './unkeyed.js';

/* eslint-disable @typescript-eslint/naming-convention -- keys are custom property names. */

/**
 * An `if()` whose condition reads an exposed variable (ledger A4, owner
 * 2026-12-24: "@less.if compiles to `var(--foo, {compiled-value})`, and `if`
 * gets bundled and the runtime sets `--foo`"), and the names of the properties
 * the runtime computes: a readable prefix, the stylesheet's key and the
 * recipe's.
 */
const functions: Readonly<Record<string, unknown>> = less;

const compile = async (source: string, language: 'less' | 'jess' = 'less', filePath = `entry.${language}`, compress = false) =>
  new Compiler(compress ? { output: { compress } } : {}).renderToResult({ filePath, source, language });

/** The stylesheet `body` with `@expose` naming each of `values`. */
const exposing = (values: Readonly<Record<string, string>>, body: string): string =>
  `@expose ${Object.keys(values).join(', ')};\n${plain(values, body)}`;

const plain = (values: Readonly<Record<string, string>>, body: string): string =>
  `@use "#less";\n${Object.entries(values).map(([name, value]) => `@${name}: ${value};\n`).join('')}${body}`;

/** The exports a recipe reads, as the generated module lists them. */
const readBy = (recipe: ExportArg): string[] =>
  typeof recipe === 'string' || 'color' in recipe ? [] : 'export' in recipe ? [recipe.export] : recipe.args.flatMap(readBy);

const branches = <V extends string | number>(recipe: ExportIf, holds: (value: string | number) => value is V) =>
  recipe.if.flatMap(([guard, value]) => holds(value) ? [[guard, value] as const] : []);

function toRuntime(recipe: ExportArg, read: Reader): RuntimeRecipe {
  if (typeof recipe === 'string' || 'export' in recipe) {
    return recipe;
  }
  if ('color' in recipe) {
    return [color(recipe.color, recipe.rgb, recipe.alpha), []];
  }
  const args = recipe.args.map(arg => toRuntime(arg, read));
  if ('if' in recipe) {
    return pick(readBy(recipe), branches(recipe, value => typeof value === 'number'), args, read);
  }
  const fn = functions[recipe.fn.name];
  if (typeof fn !== 'function') {
    throw new Error(`No ${recipe.fn.name}`);
  }
  return [call(fn as Fn), args];
}

/** A property's recipe: an `if()` there is written as its branch's text. */
const toDerived = (recipe: ExportRecipe, read: Reader): Derived =>
  'if' in recipe ? pick(readBy(recipe), branches(recipe, value => typeof value === 'string'), recipe.args.map(arg => toRuntime(arg, read)), read) : toRuntime(recipe, read);

/** `css` as the browser resolves it on an element holding `properties`. */
function resolved(css: string, properties: Readonly<Record<string, string>>): string {
  const next = css.replace(/var\((--[\w-]+), ((?:[^()]|\([^()]*\))*)\)/g, (_match, name: string, fallback: string) => properties[name] ?? fallback);
  return next === css ? css : resolved(next, properties);
}

describe('an if() whose condition reads an exposed variable', () => {
  it('is a var() of the taken branch, and a recipe of the condition and every branch', async () => {
    const { css, runtime, errors } = await compile(exposing({ theme: 'light' }, '.a { color: @less.if((@theme = dark), white, black); }'));
    expect(errors).toEqual([]);
    expect(css).toMatch(/^\.a \{\n {2}color: var\(--theme-if-\w{5}-\w{4}, black\);\n\}\n$/);
    expect(unkeyedNames(runtime)).toMatchObject({
      defaults: { theme: 'light' },
      derived: { '--theme-if': { if: [[{ g: 'cmp', op: '=', left: 0, right: 1 }, 'white'], [null, 'black']], args: [{ export: 'theme' }, 'dark'] } }
    });
  });

  /* Each stylesheet's own values, then what set() is given. The CSS the runtime leaves is the CSS a compile of the new values writes. */
  it.each<[string, Record<string, string>, ReadonlyArray<Record<string, string>>]>([
    ['@less.if((@theme = dark), white, black)', { theme: 'light' }, [{ theme: 'dark' }, { theme: 'dim' }]],
    ['@less.if((@w > 10px), 1px, 2px)', { w: '8px' }, [{ w: '11px' }, { w: '1in' }, { w: '10px' }, { w: '2em' }]],
    ['@less.if((@w =< 1in), 1px, 2px)', { w: '8px' }, [{ w: '96px' }, { w: '97px' }]],
    ['@less.if((@w >= 5), 1, 2)', { w: '8px' }, [{ w: '4' }, { w: '5em' }]],
    ['@less.if((@p > 40%), 1, 2)', { p: '50%' }, [{ p: '30%' }]],
    ['@less.if((@theme = dark) and not (@w > 10px), 1px, 2px)', { theme: 'light', w: '8px' }, [{ theme: 'dark' }, { theme: 'dark', w: '12px' }, { w: '12px' }]],
    ['@less.if(((@theme = dark) or (@w > 10px)), 1px, 2px)', { theme: 'light', w: '8px' }, [{ theme: 'dark' }, { w: '12px' }, { theme: 'dim' }]],
    ['@less.if((@flag), 1px, 2px)', { flag: 'true' }, [{ flag: 'false' }, { flag: 'yes' }]],
    ['@less.if(@dark, white, black)', { theme: 'light' }, [{ theme: 'dark' }]],
    ['@dark', { theme: 'light' }, [{ theme: 'dark' }]],
    ['@less.if((@less.lightness(@brand) > 50%), black, white)', { brand: '#c00' }, [{ brand: '#fcc' }]],
    ['@less.if((@less.iscolor(@x)), 1, 2)', { x: '10px' }, [{ x: '#c00' }, { x: 'red' }, { x: 'auto' }]],
    ['@less.if((@brand = red), 1, 2)', { brand: '#c00' }, [{ brand: '#f00' }]],
    ['@less.if((@theme = dark), @less.if((@w > 10px), 1, 2), 3)', { theme: 'light', w: '8px' }, [{ theme: 'dark' }, { theme: 'dark', w: '12px' }, { w: '12px' }]],
    ['@less.if((@theme = dark), @brand, black)', { theme: 'light', brand: '#c00' }, [{ theme: 'dark' }, { theme: 'dark', brand: '#08f' }]],
    ['@less.if((@theme = dark), @less.lightness(@brand), 1%)', { theme: 'light', brand: '#c00' }, [{ theme: 'dark', brand: '#08f' }]],
    ['@less.if((@theme = dark), (1px 2px), ~"a, b")', { theme: 'light' }, [{ theme: 'dark' }]],
    ['@less.if((@theme = dark), "x y", none)', { theme: 'light' }, [{ theme: 'dark' }]],
    ['1px solid @less.if((@theme = dark), white, black)', { theme: 'light' }, [{ theme: 'dark' }]],
    ['@less.lightness(@less.if((@theme = dark), white, black))', { theme: 'light' }, [{ theme: 'dark' }]],
    ['@less.lightness(@less.if((@theme = dark), @brand, black))', { theme: 'light', brand: '#c00' }, [{ theme: 'dark', brand: '#08f' }]],
    ['@less.lightness(@less.extract(@less.if((@theme = dark), white blue, blue red), 1))', { theme: 'light' }, [{ theme: 'dark' }]],
    ['@less.unit(@less.if((@theme = dark), 2em, 3px), pt)', { theme: 'light' }, [{ theme: 'dark' }]],
    ['@less.length(@less.if((@theme = dark), a b, c))', { theme: 'light' }, [{ theme: 'dark' }]],
    ['@less.if((@less.if((@theme = dark), 1, 2) = 1), x, y)', { theme: 'light' }, [{ theme: 'dark' }]]
  ])('the runtime writes what a compile writes: %s of %o', async (expression, values, given) => {
    const body = `@dark: @less.boolean(@theme = dark);\n.a { v: ${expression}; }`;
    const source = 'theme' in values ? body : body.replace(/^.*\n/, '');
    const { css, runtime, errors } = await compile(exposing(values, source));
    expect(errors).toEqual([]);
    expect(css).toContain('var(--');
    expect(resolved(css, {})).toBe((await compile(plain(values, source))).css);
    const { exports: _exports, derived, colors: _colors, ...spec } = runtime!;
    const read = spec.names ? readNamed : readUnnamed;
    const { vars } = createRuntime({ ...spec, hold: holdRatio, emit: emitValue, read, derived: Object.fromEntries(Object.entries(derived).map(([name, recipe]) => [name, toDerived(recipe, read)])) });
    for (const set of given) {
      const written = await compile(plain({ ...values, ...set }, source));
      expect(written.errors).toEqual([]);
      expect(resolved(css, vars(set))).toBe(written.css);
    }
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

  it('sets a space for a missing else, as a property set to nothing is removed', async () => {
    const { runtime } = await compile(exposing({ theme: 'dark' }, '.a { v: @less.if((@theme = dark), white); }'));
    expect(unkeyedNames(runtime!.derived)).toMatchObject({ '--theme-if': { if: [[{}, 'white'], [null, ' ']] } });
  });

  it('is the taken branch when its condition reads no exposed variable', async () => {
    const { css, runtime } = await compile(exposing({ theme: 'light' }, '.a { v: @less.if((1 = 1), @theme, 2); w: @less.if((1 = 2), @less.lightness(3px), 4); }'));
    expect(css).toBe('.a {\n  v: var(--theme, light);\n  w: 4;\n}\n');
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
    const [name, recipe] = Object.entries(runtime!.derived)[0]!;
    const { vars } = createRuntime({ keys: runtime!.keys, defaults: runtime!.defaults, units: {}, read: readUnnamed, derived: { [name]: toDerived(recipe, readUnnamed) } });
    for (const theme of ['dark', 'dim', 'light']) {
      const written = await compile(source.replace('light', theme), 'jess');
      expect(resolved(css, vars({ theme }))).toBe(written.css);
    }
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
    ['an each() list', '@less.each(@less.if((@theme = dark), 1 2, 3), { .a { v: @value; } });', 'outside a CSS value'],
    ['a value inside a written call the condition compares', '.a { v: @less.if((foo(@theme) = dark), 1, 2); }', 'an `if()` condition or branch computes with'],
    ['a pick between !important and not', '@i: red !important;\n.a { v: @less.if((@theme = dark), @i, blue); }', 'one that is not']
  ])('rejects a read in %s', async (_where, body, reason) => {
    const { errors } = await compile(exposing({ theme: 'light' }, body));
    expect(errors).toMatchObject([{ code: 'eval/expose-not-a-value', reason: expect.stringContaining(reason) }]);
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
