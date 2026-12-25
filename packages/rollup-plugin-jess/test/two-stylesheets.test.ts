import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import nodeResolve from '@rollup/plugin-node-resolve';
import * as rollup from 'rollup';
import { afterEach, describe, expect, it, vi } from 'vitest';
import jess, { moduleCode } from '../src/index.js';
import { compiled, computed, element, isRuntime, pageElements, resolved, type Runtime, type Values } from './page.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

const theme = (values: Values): string => `@expose ${Object.keys(values).join(', ')};\n${Object.entries(values).map(([name, value]) => `@${name}: ${value};\n`).join('')}`;

/**
 * One build of the stylesheets of `sheets`, each beside a shared `theme.less` it
 * imports: each one's CSS and a loader of its module, as a lazy route loads it.
 */
async function build(sheets: Values, values: Values): Promise<{ css: Values; code: string; load: (name: string) => Promise<Runtime>; end: () => void }> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-two-'));
  fs.writeFileSync(path.join(directory, 'theme.less'), theme(values));
  for (const [name, body] of Object.entries(sheets)) {
    fs.writeFileSync(path.join(directory, `${name}.less`), `@use "#less";\n@import "./theme.less";\n${body}`);
  }
  const bundle = await rollup.rollup({ input: Object.fromEntries(Object.keys(sheets).map(name => [name, path.join(directory, `${name}.less`)])), plugins: [nodeResolve(), jess()] });
  const { output } = await bundle.write({ dir: directory, format: 'es', entryFileNames: '[name].mjs', chunkFileNames: '[name].mjs', assetFileNames: '[name][extname]' });
  return {
    css: Object.fromEntries(Object.keys(sheets).map(name => [name, fs.readFileSync(path.join(directory, `${name}.css`), 'utf8')])),
    code: output.map(item => item.type === 'chunk' ? item.code : '').join('\n'),
    load: async (name) => {
      const module: unknown = await import(path.join(directory, `${name}.mjs`));
      if (!isRuntime(module)) {
        throw new Error('no runtime');
      }
      return module;
    },
    end: () => {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  };
}

/* One `--brand` is the page's, so whichever stylesheet's `set()` moves it, every value made from it moves (ledger A4). */
describe('two stylesheets of one theme on a page', () => {
  const values = { brand: '#c00', gap: '4px' };
  const sheets = {
    c: '.c { v: @less.lightness(@brand); w: @brand; }',
    d: '.d { v: @less.hue(@brand); w: @less.lightness(@brand); x: @less.if((@gap > 5px), wide, thin); }',
    plain: '.p { v: @brand; w: (@gap + 1px); }'
  };
  const fresh = (name: keyof typeof sheets, now: Values): Promise<string> =>
    compiled(`@use "#less";\n${theme({ ...values, ...now }).replace(/^@expose.*\n/, '')}${sheets[name]}`, 'less');

  it('keep in step, whichever one is set, on the element it is set on', async () => {
    const { css, load, end } = await build(sheets, values);
    const [c, d, plain] = [await load('c'), await load('d'), await load('plain')];
    const { root, card } = pageElements();
    const holds = async (target: typeof root, now: Values): Promise<void> => {
      for (const name of ['c', 'd'] as const) {
        expect(resolved(css[name]!, computed(target)), name).toBe(await fresh(name, now));
      }
    };
    c.set({ brand: '#0c0' });
    await holds(root, { brand: '#0c0' });
    await holds(card, { brand: '#0c0' });
    d.set({ brand: '#00c', gap: '9px' }, card);
    await holds(card, { brand: '#00c', gap: '9px' });
    await holds(root, { brand: '#0c0' });

    /* One that computes nothing sets the others' values too, and each one's `vars()` has them all. */
    plain.set({ brand: '#fff' });
    await holds(root, { brand: '#fff' });
    expect(c.vars({ brand: '#abc' })).toEqual(plain.vars({ brand: '#abc' }));
    expect(resolved(css.d!, plain.vars({ brand: '#abc' }))).toBe(await fresh('d', { brand: '#abc' }));

    /* What one refuses, no stylesheet writes. */
    const before = new Map(root.own);
    expect(() => c.set({ brand: '4px', gap: '7px' })).toThrow('`brand` received `4px`');
    expect(root.own).toEqual(before);
    end();
  });

  it('are in step when one is loaded after a set()', async () => {
    const { css, load, end } = await build({ c: sheets.c, d: sheets.d }, values);
    const { root, card } = pageElements();
    const c = await load('c');
    c.set({ brand: '#0c0' });
    c.set({ gap: '9px' }, card);
    await load('d');
    expect(resolved(css.d!, computed(root))).toBe(await fresh('d', { brand: '#0c0' }));
    expect(resolved(css.d!, computed(card))).toBe(await fresh('d', { brand: '#0c0', gap: '9px' }));
    end();
  });

  /* What a stylesheet does with a variable does not say what its custom property holds: its declaration does. */
  it.each<readonly [string, Values, Values, Values, Values]>([
    ['a computed value the same as the one given', { gap: '10px' }, { gap: '20px' }, { a: '.a { v: @gap; }', b: '.b { v: @less.extract(@gap 2px, 1); }' }, { a: 'v: 20px', b: 'v: 20px' }],
    ['a percentage that is another variable', { col: '@w', w: '50%' }, { col: '60%' }, { a: '.a { v: @col; }', b: '.b { v: @w; }' }, { a: 'v: calc(0.6 * 100%)', b: 'v: calc(0.5 * 100%)' }],
    ['a computed percentage', { w: '(100% / 2)' }, { w: '70%' }, { a: '.a { v: @w; }', b: '.b { v: @less.extract(@w 2px, 1); }' }, { a: 'v: calc(0.7 * 100%)', b: 'v: 70%' }],
    ['a sum of percentages', { w: '(40% + 10%)' }, { w: '70%' }, { a: '.a { v: @w; }', b: '.b { v: 1; }' }, { a: 'v: calc(0.7 * 100%)', b: 'v: 1' }],
    ['a percentage a function makes', { w: '@less.percentage(0.5)' }, { w: '70%' }, { a: '.a { v: @w; }', b: '.b { v: @less.if((@w > 60%), wide, thin); }' }, { a: 'v: calc(0.7 * 100%)', b: 'v: wide' }],
    ['a bare zero one computes with', { gap: '4px' }, { gap: '0' }, { a: '.a { v: (@gap + 1px); }', b: '.b { v: @gap; }' }, { a: 'v: calc(0px + 1px)', b: 'v: 0px' }]
  ])('agree on %s', async (_name, declared, given, bodies, written) => {
    const { css, load, end } = await build(bodies, declared);
    const loaded = await Promise.all(Object.keys(bodies).map(load));
    for (const one of loaded) {
      const { root } = pageElements();
      one.set(given);
      expect(one.vars(given)).toEqual(loaded[0]!.vars(given));
      for (const [name, declaration] of Object.entries(written)) {
        expect(resolved(css[name]!, computed(root)), name).toContain(declaration);
      }
    }
    end();
  });

  it('are in step when one loaded late refuses a value, but for what is made from that', async () => {
    const { css, load, end } = await build({ c: '.c { v: @brand; w: (@gap * 2); }', d: '.d { v: @less.lightness(@brand); w: @less.if((@gap > 5px), wide, thin); }' }, values);
    const { root } = pageElements();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const c = await load('c');
    c.set({ brand: 'nocolour', gap: '9px' });
    await load('d');
    expect(resolved(css.d!, computed(root))).toBe('.d {\n  v: 40%;\n  w: wide;\n}\n');
    expect(errors.mock.calls.map(String)).toEqual([expect.stringContaining('`brand` received `nocolour`')]);
    errors.mockRestore();
    end();
  });

  it('hold nothing of a page, so a server gives each request its own', async () => {
    const { load, end } = await build({ c: sheets.c, d: sheets.d }, values);
    const [c, d] = [await load('c'), await load('d')];
    const first = c.vars({ brand: '#0c0' });
    expect(d.vars({ gap: '9px' })).not.toHaveProperty('--brand');
    expect(c.vars({ brand: '#0c0' })).toEqual(first);
    end();
  });

  it('bundle what keeps them in step only where two expose one variable', async () => {
    const alone = await build({ c: sheets.c }, values);
    const both = await build(sheets, values);
    const none = await build({ plain: sheets.plain, other: '.o { v: @brand; }' }, values);

    /* A minifier drops the branch not taken (the byte ceilings in vite-plugin-jess's tests). */
    expect(alone.code).toMatch(/const vars = true \? createVars\(spec\) : /);
    expect(both.code.match(/const vars(?:\$\d)? = false \? createVars/g)).toHaveLength(2);
    expect(none.code).not.toContain('querySelectorAll');
    [alone, both, none].forEach(({ end }) => {
      end();
    });
  });

  it('replace the module a hot reload ran before', async () => {
    const module = (name: string): string => moduleCode('', { exports: ['brand'], keys: { brand: 'brand' }, defaults: { brand: '#c00' }, sheet: 'hot', units: {}, zeros: {}, ratios: [], colors: [], names: false, ownNames: false, direct: true, own: {}, derived: { [name]: { join: ['of ', { export: 'brand' }] } } });
    const directory = fs.mkdtempSync(path.join(import.meta.dirname, '../node_modules/.cache-hot-'));
    const load = async (file: string, code: string): Promise<Runtime> => {
      fs.writeFileSync(path.join(directory, file), code);
      const loaded: unknown = await import(path.join(directory, file));
      if (!isRuntime(loaded)) {
        throw new Error('no runtime');
      }
      return loaded;
    };
    await load('one.mjs', module('--old'));
    const now = await load('two.mjs', module('--new'));
    fs.rmSync(directory, { recursive: true });
    const target = element();
    now.set({ brand: 'red' }, target);
    // eslint-disable-next-line @typescript-eslint/naming-convention -- custom property names
    expect(Object.fromEntries(target.own)).toEqual({ '--brand': 'red', '--new': 'of red' });
  });
});
