import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import nodeResolve from '@rollup/plugin-node-resolve';
import { Compiler } from 'jess';
import * as rollup from 'rollup';
import { afterEach, vi } from 'vitest';
import jess from '../src/index.js';

type Values = Readonly<Record<string, string>>;
type Runtime = { vars: (values: Values) => Values; set: (values: Values, target?: PageElement) => void };

const isRuntime = (module: unknown): module is Runtime =>
  typeof module === 'object' && module !== null && 'vars' in module && typeof module.vars === 'function' && 'set' in module && typeof module.set === 'function';

const compiled = async (source: string, language: string): Promise<string> => {
  const { css, errors } = await new Compiler().renderToResult({ filePath: `theme.${language}`, source, language });
  if (errors[0] !== undefined) {
    throw errors[0];
  }
  return css;
};

/** The bundled page module of a stylesheet, its CSS and its code. */
async function page(source: string, language = 'less'): Promise<Runtime & { css: string; code: string }> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rollup-plugin-jess-'));
  try {
    const input = path.join(directory, `theme.${language}`);
    fs.writeFileSync(input, source);
    const bundle = await rollup.rollup({ input, plugins: [nodeResolve(), jess()] });
    const { output } = await bundle.generate({ format: 'es' });
    const css = output.find(item => item.type === 'asset');
    const file = path.join(directory, 'theme.mjs');
    fs.writeFileSync(file, output[0].code);
    const module: unknown = await import(file);
    if (css?.type !== 'asset' || !isRuntime(module)) {
      throw new Error('no runtime');
    }
    return { vars: module.vars, set: module.set, css: String(css.source), code: output[0].code };
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

const plain = (values: Values, body: string): string =>
  `@use "#less";\n${Object.entries(values).map(([name, value]) => `@${name}: ${value};\n`).join('')}${body}`;

/** The stylesheet `body` with `@expose` naming each of `values`. */
const exposing = (values: Values, body: string): string => `@expose ${Object.keys(values).join(', ')};\n${plain(values, body)}`;

/** `css` as the browser resolves it on an element holding `properties`. */
function resolved(css: string, properties: Values): string {
  const next = css.replace(/var\((--[\w-]+), ((?:[^()]|\([^()]*\))*)\)/g, (_match, name: string, fallback: string) => properties[name] ?? fallback);
  return next === css ? css : resolved(next, properties);
}

/** An `if()` whose condition reads an exposed variable, decided again on the page (ledger A4, owner 2026-12-24). */
describe('the page of an if() over an exposed variable', () => {
  /* Each stylesheet's own values, then what set() is given. The CSS the page leaves is the CSS a compile of the new values writes. */
  it.each<[string, Values, readonly Values[]]>([
    ['@less.if((@theme = dark), white, black)', { theme: 'light' }, [{ theme: 'dark' }, { theme: 'dim' }, { theme: ' "dark" ' }]],
    ['@less.if((@w > 10px), 1px, 2px)', { w: '8px' }, [{ w: '11px' }, { w: '1in' }, { w: '10px' }, { w: '2em' }]],
    ['@less.if((@w =< 1in), 1px, 2px)', { w: '8px' }, [{ w: '96px' }, { w: '97px' }]],
    ['@less.if((5 =< @w), 1, 2)', { w: '8px' }, [{ w: '4' }, { w: '5em' }]],
    ['@less.if((@p > 40%), 1, 2)', { p: '50%' }, [{ p: '30%' }]],
    ['@less.if((@theme = dark) and not (@w > 10px), 1px, 2px)', { theme: 'light', w: '8px' }, [{ theme: 'dark' }, { theme: 'dark', w: '12px' }, { w: '12px' }]],
    ['@less.if(((@theme = dark) or (@w > 10px)), 1px, 2px)', { theme: 'light', w: '8px' }, [{ theme: 'dark' }, { w: '12px' }, { theme: 'dim' }]],
    ['@less.if((@flag), 1px, 2px)', { flag: 'true' }, [{ flag: 'false' }, { flag: 'yes' }]],
    ['@less.if(@dark, white, black)', { theme: 'light' }, [{ theme: 'dark' }]],
    ['@dark', { theme: 'light' }, [{ theme: 'dark' }]],
    ['@less.if((@less.lightness(@brand) > 50%), black, white)', { brand: '#c00' }, [{ brand: '#fcc' }]],
    ['@less.if((@less.iscolor(@x)), 1, 2)', { x: '10px' }, [{ x: '#c00' }, { x: 'red' }, { x: 'auto' }]],
    ['@less.if((@brand = red), 1, 2)', { brand: '#c00' }, [{ brand: '#f00' }]],
    ['@less.if((@a = @b), 1, 2)', { a: '1in', b: 'x' }, [{ b: '96px' }, { a: 'x' }, { a: '"x"' }]],
    ['@less.if((@theme = dark), @less.if((@w > 10px), 1, 2), 3)', { theme: 'light', w: '8px' }, [{ theme: 'dark' }, { theme: 'dark', w: '12px' }, { w: '12px' }]],
    ['@less.if((@theme = dark), @brand, black)', { theme: 'light', brand: '#c00' }, [{ theme: 'dark' }, { theme: 'dark', brand: '#08f' }]],
    ['@less.if((@theme = dark), @less.lightness(@brand), 1%)', { theme: 'light', brand: '#c00' }, [{ theme: 'dark', brand: '#08f' }]],
    ['@less.if((@theme = dark), (1px 2px), ~"a, b")', { theme: 'light' }, [{ theme: 'dark' }]],
    ['@less.if((@theme = dark) and (@brand = red), 1, 2)', { theme: 'light', brand: 'rgb(200, 0, 0)' }, [{ theme: 'dark' }, { theme: 'dark', brand: '#f00' }]],
    ['@less.lightness(@less.mix(@a, @b))', { a: '#000', b: 'hsl(0, 100%, 40%)' }, [{ a: '#fff' }]],
    ['@less.length(@less.if((@theme = dark), @list, a))', { theme: 'light', list: 'x, rgb(200, 0, 0) y' }, [{ theme: 'dark' }]],
    ['@less.if((@theme = dark), "x y", none)', { theme: 'light' }, [{ theme: 'dark' }]],
    ['1px solid @less.if((@theme = dark), white, black)', { theme: 'light' }, [{ theme: 'dark' }]],
    ['@less.lightness(@less.if((@theme = dark), white, black))', { theme: 'light' }, [{ theme: 'dark' }]],
    ['@less.lightness(@less.if((@theme = dark), @brand, black))', { theme: 'light', brand: '#c00' }, [{ theme: 'dark', brand: '#08f' }]],
    ['@less.lightness(@less.extract(@less.if((@theme = dark), white blue, blue red), 1))', { theme: 'light' }, [{ theme: 'dark' }]],
    ['@less.unit(@less.if((@theme = dark), 2em, 3px), pt)', { theme: 'light' }, [{ theme: 'dark' }]],
    ['@less.length(@less.if((@theme = dark), a b, c))', { theme: 'light' }, [{ theme: 'dark' }]],
    ['@less.if((@less.if((@theme = dark), 1, 2) = 1), x, y)', { theme: 'light' }, [{ theme: 'dark' }]]
  ])('writes what a compile writes: %s of %o', async (expression, values, given) => {
    const body = `${expression.includes('@dark') ? '@dark: @less.boolean(@theme = dark);\n' : ''}.a { v: ${expression}; }`;
    const { vars, css } = await page(exposing(values, body));
    expect(css).toContain('var(--');
    await expect(compiled(plain(values, body), 'less')).resolves.toBe(resolved(css, {}));
    for (const set of given) {
      await expect(compiled(plain({ ...values, ...set }, body), 'less')).resolves.toBe(resolved(css, vars(set)));
    }
  });

  /*
   * A page holds only the part of a comparison its condition needs, picked at
   * build time by the operator and the operand the stylesheet writes (core
   * `exportTest`). The exposed side can become anything, so each condition is
   * held to the compiler's answer for a value of every kind.
   */
  it.each([
    '@x = dark', '@x = "dark"', '@x = ~"dark"', 'not (@x = dark)', '@x = true', '@x', '@x = ""',
    '@x = red', '@x = RED', '@x = Red', '@x = AQUA', '@x = #f00', '@x = #ff000080', '@x = transparent',
    '@x = 10px', '@x = 1in', '@x = 5', '@x = 50%', '@x = ~"5"', '@x = "5"',
    '@x = a b', '@x = ~"a b"', '@x = (a, b)', '@x = @x',
    '@less.isnumber(@x)', '@less.iscolor(@x)', '@less.iskeyword(@x)', '@less.isstring(@x)', '@less.isurl(@x)', '@less.ispixel(@x)', '@less.isunit(@x, em)',
    'not (@less.isnumber(@x))', '@less.isnumber(@x) = false',
    '@less.length(@x) = 2', '@less.extract(@x, 1) = a', '@less.if((@x = dark), 1, @x) = 1'
  ])('decides as the compiler does for every kind of value: %s', async (condition) => {
    const body = `.a { v: @less.if((${condition}), yes, no); }`;
    const { vars, css } = await page(exposing({ x: 'light' }, body));
    for (const x of ['dark', 'DARK', '"dark"', '\'dark\'', 'light', 'true', 'false', '""', '"5"', 'red', 'Red', 'RED', 'aqua', 'cyan', 'AQUA', '#f00', '#FF0000', '#f008', 'transparent', '#0000', '10px', '10.0PX', '96px', '2.54cm', '1in', '5', '5em', '+5', '-5px', '50%', '.5', '1e3', 'a b', '"a b"', 'a, b', 'a,b']) {
      const written = await compiled(plain({ x }, body), 'less');
      expect(resolved(css, vars({ x })), x).toBe(written);
    }
  });

  it.each(['$x', 'not ($x)', '$x == null', '$x = null', '$x == dark', '$x = dark', '$x == "dark"', '$x == 5', '$x == 1in', '$x == #f00', '($x == dark) == true'])('decides as the compiler does in .jess: %s', async (condition) => {
    const source = (x: string): string => `$x: ${x};\n.a { v: if($(${condition}): yes; else: no); }`;
    const { vars, css } = await page(`@-expose x;\n${source('light')}`, 'jess');
    for (const x of ['dark', '"dark"', 'light', 'true', 'false', 'null', '""', '0', '5', '5px', '1in', '96px', 'red', '#f00', 'a b']) {
      expect(resolved(css, vars({ x })), x).toBe(await compiled(source(x), 'jess'));
    }
  });

  it('is decided the same way for .jess, over a chain of branches', async () => {
    const source = '$theme: light;\n.a { color: if($($theme == dark): white; $($theme == dim): gray; else: black); }';
    const { vars, css } = await page(`@-expose theme;\n${source}`, 'jess');
    for (const theme of ['dark', '"dark"', 'dim', 'light']) {
      await expect(compiled(source.replace('light', theme), 'jess')).resolves.toBe(resolved(css, vars({ theme })));
    }
  });

  it('reads an operand only where the condition gets to it, and keeps the hex check of a colour', async () => {
    const { vars } = await page(exposing({ theme: 'light', brand: '#c00' }, '.a { v: @less.if((@theme = dark) and (@less.lightness(@brand) > 50%), 1, 2); }'));
    expect(Object.values(vars({ theme: 'light', brand: 'red' }))).toContain('2');
    expect(() => vars({ theme: 'dark', brand: 'red' })).toThrow('`brand` received `red`, which is not a hex colour');
  });
});

/** An element of a page as `set()` sees one: its inline style, and what it inherits. */
interface PageElement {
  readonly parent: PageElement | undefined;
  readonly own: Map<string, string>;
  readonly style: { getPropertyValue: (name: string) => string; setProperty: (name: string, value: string) => void };
}

function element(parent?: PageElement): PageElement {
  const own = new Map<string, string>();
  return { parent, own, style: { getPropertyValue: name => own.get(name) ?? '', setProperty: (name, value) => void own.set(name, value) } };
}

/** The custom properties an element computes: its own over those it inherits, each `var()` resolved where it is set. */
function computed({ parent, own }: PageElement): Values {
  const properties = { ...parent === undefined ? {} : computed(parent), ...Object.fromEntries(own) };
  return { ...properties, ...Object.fromEntries(Array.from(own, ([name, value]) => [name, resolved(value, properties)])) };
}

/** A page: its root and an element inside it. `getComputedStyle` reads a page's elements. */
function pageElements(): { root: PageElement; card: PageElement; read: ReturnType<typeof vi.fn> } {
  const root = element();
  const read = vi.fn((target: PageElement) => ({ getPropertyValue: (name: string) => computed(target)[name] ?? '' }));
  vi.stubGlobal('document', { documentElement: root });
  vi.stubGlobal('getComputedStyle', read);
  return { root, card: element(root), read };
}

/** `set()` changes only what it is given: a value read with it is the one the page holds. */
describe('set() on a page where a value reads several exposed variables', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each<[string, Values, readonly Values[]]>([
    ['@less.if((@theme = dark) and (@w > 10px), 1, 2)', { theme: 'light', w: '8px' }, [{ theme: 'dark' }, { w: '12px' }, { theme: 'dim' }, { theme: 'dark' }]],
    ['@less.lightness(@less.mix(@a, @b))', { a: '#000', b: '#c00' }, [{ a: '#fff' }, { b: '#08f' }, { a: '#333' }]],
    ['@less.if((@theme = dark) and (@p > 40%), 1, 2)', { theme: 'light', p: '7%' }, [{ p: '55%' }, { theme: 'dark' }, { p: '14.5%' }, { theme: 'dark' }]],
    ['@less.if((@theme = dark), @p, 1%)', { theme: 'light', p: '7%' }, [{ theme: 'dark' }, { p: '55%' }]],
    ['@less.if((@theme = dark), @brand, black)', { theme: 'light', brand: '#c00' }, [{ theme: 'dark' }, { brand: '#08f' }]],
    ['@less.if((@theme = dark), @less.lightness(@brand), 1%)', { theme: 'light', brand: '#c00' }, [{ theme: 'dark' }, { brand: '#08f' }]],
    ['@less.if((@theme = dark), @less.if((@w > 10px), @brand, 1), 2)', { theme: 'light', w: '8px', brand: '#c00' }, [{ theme: 'dark' }, { w: '12px' }, { brand: '#08f' }]]
  ])('reads the others from the page: %s of %o, set in turn', async (expression, values, given) => {
    const body = `.a { v: ${expression}; }`;
    const { set, css } = await page(exposing(values, body));

    /* A `%` export prints its ratio times 100%. */
    const shown = (target: PageElement): string =>
      resolved(css, computed(target)).replace(/calc\(([\d.]+) \* 100%\)/, (_all, ratio: string) => `${Number((Number(ratio) * 100).toPrecision(12))}%`);

    /* Each in turn on the root; and the last on an element inside it, which inherits the others. */
    for (const inner of [false, true]) {
      const { root, card } = pageElements();
      let now = values;
      for (const [index, each] of given.entries()) {
        const target = inner && index === given.length - 1 ? card : root;
        const before = now;
        now = { ...now, ...each };
        set(each, target);
        expect(shown(card)).toBe(await compiled(plain(now, body), 'less'));
        if (target === card) {
          expect(shown(root)).toBe(await compiled(plain(before, body), 'less'));

          /* What it read is not written, so the element goes on inheriting it. */
          expect([...card.own.keys()].filter(name => Object.keys(values).includes(name.slice(2)))).toEqual(Object.keys(each).map(name => `--${name}`));
        }
      }
    }
  });

  it('leaves vars() pure: every export it is not given has its compile-time value', async () => {
    const { vars, set } = await page(exposing({ theme: 'light', w: '8px', brand: '#c00' }, '.a { v: @less.if((@theme = dark) and (@w > 10px), @brand, 2); }'));
    const { read } = pageElements();
    set({ theme: 'dark' });
    read.mockClear();
    expect(Object.values(vars({ w: '12px' }))).toEqual(['12px', '2']);
    expect(Object.entries(vars({ brand: '#08f' }))).toEqual([['--brand', '#08f']]);
    expect(read).not.toHaveBeenCalled();
  });

  it('reads an element that is not in the document yet from its own style', async () => {
    const { set } = await page(exposing({ theme: 'light', w: '8px' }, '.a { v: @less.if((@theme = dark) and (@w > 10px), 1, 2); }'));
    pageElements();
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
    const target = element();
    set({ theme: 'dark' }, target);
    set({ w: '12px' }, target);
    expect([...target.own.values()]).toEqual(['dark', '1', '12px']);
  });

  it.each([
    '@less.lightness(@a) @less.lightness(@b)',
    '@less.if((@a = red), 1, 2)',
    '@less.if((@a = red), @a, 2) @b'
  ])('reads nothing from the page where each value reads one: %s', async (expression) => {
    const { code, set } = await page(exposing({ a: '#c00', b: '#08f' }, `.a { v: ${expression}; }`));
    expect(code).not.toMatch(/getComputedStyle|currentVars/);
    expect(code).toMatch(/const set = \(values, target\) => \w+\(vars\(values\), target\);/);
    const { root, read } = pageElements();
    set({ a: '#f00' });
    expect(read).not.toHaveBeenCalled();
    expect(root.own.get('--a')).toBe('#f00');
  });
});
