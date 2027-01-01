import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import vue from '@vitejs/plugin-vue';
import ts from '@typescript/typescript6';
import { build, createLogger, createServer, resolveConfig, type InlineConfig, type ViteDevServer } from 'vite';
import jess from '../src/index.js';

type Runtime = { css: string; vars: (values: Record<string, string>) => Record<string, string> };

type Module = Runtime & { classes: Record<string, string>; card: string };

/** The bundled module of a `.module.less`, once it is known to export its classes. */
function isModule(module: unknown): module is Module {
  return isRuntime(module) && 'classes' in module && typeof module.classes === 'object' && 'card' in module;
}

/** The bundled module, once it is known to export the runtime. */
function isRuntime(module: unknown): module is Runtime {
  return typeof module === 'object' && module !== null && 'vars' in module && typeof module.vars === 'function';
}

/** Generated names in a text or a runtime's properties without their stylesheet's and recipe's keys (`--brand-lightness-ngjp5-13wg`). */
const unkeyed = <T>(named: T): T => JSON.parse(JSON.stringify(named).replace(/(--[\w-]+)-[0-9a-z]{5}-[0-9a-z]{4}(?=[,"])/g, '$1'));

/** A stylesheet with a script compiles in Deno, on the built packages: CI runs that test after its full build. */
const packagesBuilt = fs.existsSync(new URL('../../jess/lib/index.js', import.meta.url));

describe('vite-plugin-jess', () => {
  it.each([
    ['a folder', [{ find: '@', replacement: 'ROOT/styles' }], '@/theme'],
    ['a folder with a closing slash', [{ find: '@', replacement: 'ROOT/styles/' }], '@/theme'],
    ['a folder of the project', [{ find: '@', replacement: '/styles' }], '@/theme.less'],
    ['a name with a slash first', [{ find: '/@', replacement: 'ROOT/styles' }], '/@/theme'],
    ['a pattern', [{ find: /^~styles\/(.*)$/, replacement: 'ROOT/styles/$1' }], '~styles/theme'],
    ['a package', [{ find: /^~/, replacement: '' }], '~pkg/theme'],
    ['one file', [{ find: 'theme', replacement: 'ROOT/styles/theme.less' }], 'theme'],
    ['one file, with no extension', [{ find: 'theme', replacement: 'ROOT/styles/theme' }], 'theme'],
    ['a name like one of Vite\'s own', [{ find: '@vite-app', replacement: 'ROOT/styles' }], '@vite-app/theme']
  ])('follows an alias for %s', async (_, alias, name) => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vite-alias-')));
    try {
      const write = (file: string, text: string): void => {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), text);
      };
      const theme = '@import "near.less"; .theme { color: red; }';
      for (const folder of ['styles', 'node_modules/pkg']) {
        write(`${folder}/theme.less`, theme);
        write(`${folder}/near.less`, '.near { color: blue; }');
      }
      write('node_modules/pkg/package.json', '{ "name": "pkg", "version": "1.0.0" }');

      /* The file by its own path too: it is the same file, so it is written once. */
      write('app.less', `@import "${name}"; @import "${name.startsWith('~pkg') ? 'pkg' : './styles'}/theme.less";`);
      write('main.js', 'import "./app.less";');
      const result = await build({
        root,
        configFile: false,
        logLevel: 'silent',
        plugins: [jess()],
        resolve: { alias: alias.map(each => ({ ...each, replacement: each.replacement.replace('ROOT', root) })) },
        build: { write: false, minify: false, lib: { entry: path.join(root, 'main.js'), formats: ['es'], fileName: 'main' } }
      });
      const css = [result].flat().flatMap(each => 'output' in each ? each.output : []).find(item => item.fileName.endsWith('.css'));
      expect(css?.type === 'asset' ? String(css.source).replace(/\s+/g, ' ').trim() : '').toBe('.near { color: blue; } .theme { color: red; }');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it.skipIf(!packagesBuilt)('follows an alias in a stylesheet that runs a script, which compiles in the sandbox', async () => {
    const root = path.resolve(__dirname, 'aliased');
    const result = await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [jess()],
      resolve: { alias: [{ find: /^~\//, replacement: `${root}/` }] },
      build: { write: false, minify: false, lib: { entry: path.join(root, 'main.js'), formats: ['es'], fileName: 'main' } }
    });
    const css = [result].flat().flatMap(each => 'output' in each ? each.output : []).find(item => item.fileName.endsWith('.css'));
    expect(css?.type === 'asset' ? String(css.source).replace(/\s+/g, ' ').trim() : '').toBe('.near { color: blue; } .app { width: 4px; }');
  });

  it.each([
    ['options Vite would give to Less', { less: { math: 'always', modifyVars: { a: 1 } } }, ['(math, modifyVars)']],
    ['none for Less', { scss: {}, less: {} }, []]
  ])('warns about %s', async (_, preprocessorOptions, expected) => {
    const warnings: string[] = [];
    await resolveConfig({ root: __dirname, configFile: false, plugins: [jess()], css: { preprocessorOptions }, customLogger: { ...createLogger('silent'), warn: message => warnings.push(message) } }, 'build');
    expect(warnings.map(message => /\(.*?\)/.exec(message)?.[0])).toEqual(expected);
  });

  it('bundles the runtime in a server build too, so that it is the plugin\'s own copy', async () => {
    const result = await build({
      root: __dirname,
      configFile: false,
      logLevel: 'silent',
      plugins: [jess()],
      build: { write: false, ssr: path.resolve(__dirname, 'main.js') }
    });
    const code = [result].flat().flatMap(each => 'output' in each ? each.output : []).map(item => item.type === 'chunk' ? item.code : '').join('');
    expect(code).toContain('--');
    expect(code).not.toMatch(/from\s*["']@jesscss\//);
  });

  it('bundles the CSS and the runtime of a stylesheet that exposes variables', async () => {
    const result = await build({
      root: __dirname,
      configFile: false,
      logLevel: 'silent',
      plugins: [jess()],
      build: { write: false, lib: { entry: path.resolve(__dirname, 'main.js'), formats: ['es'], fileName: 'main' } }
    });
    const first = [result].flat()[0];
    const output = first !== undefined && 'output' in first ? first.output : [];
    const css = output.find(item => item.type === 'asset' && item.fileName.endsWith('.css'));
    expect(unkeyed(css?.type === 'asset' ? String(css.source) : '')).toContain('var(--brand-lightness,');

    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vite-plugin-jess-'));
    try {
      const file = path.join(directory, 'main.mjs');
      fs.writeFileSync(file, output[0]?.code ?? '');
      const module: unknown = await import(file);
      expect(isRuntime(module)).toBe(true);
      if (isRuntime(module)) {
        expect(module.css).toContain('var(--brand,');
        // eslint-disable-next-line @typescript-eslint/naming-convention -- custom property names
        expect(unkeyed(module.vars({ brand: '#08f' }))).toEqual({ '--brand': '#08f', '--brand-lightness': '50%' });
      }
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  /** A throwaway project: `files` written to a directory under the OS temp dir, passed to `run`, then removed. */
  async function inProject(files: ReadonlyArray<readonly [string, string]>, run: (root: string) => Promise<void>): Promise<void> {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vite-plugin-jess-')));
    try {
      for (const [name, text] of files) {
        fs.writeFileSync(path.join(root, name), text);
      }
      await run(root);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  /** The CSS and JS of a build of `main.js` in `root`. */
  async function built(root: string, options: Parameters<typeof jess>[0] = {}): Promise<{ css: string; js: string }> {
    const result = await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [jess(options)],
      build: { write: false, lib: { entry: path.join(root, 'main.js'), formats: ['es'], fileName: 'main' } }
    });
    const first = [result].flat()[0];
    const output = first !== undefined && 'output' in first ? first.output : [];
    const css = output.find(item => item.type === 'asset' && item.fileName.endsWith('.css'));
    return { css: css?.type === 'asset' ? String(css.source) : '', js: output[0]?.code ?? '' };
  }

  it('bundles the CSS and the runtime of a .jess stylesheet that exposes variables', async () => {
    await inProject([
      ['main.js', `export { set, vars } from './theme.jess';\n`],
      ['theme.jess', `@-use "#less";\n@-expose brand;\n$brand: #c00;\n.button { color: $brand; opacity: $less.lightness($brand); }\n`]
    ], async (root) => {
      const { css, js } = await built(root);
      expect(css).toContain('color:var(--brand, #c00)');
      expect(unkeyed(css)).toContain('var(--brand-lightness,');
      const file = path.join(root, 'main.mjs');
      fs.writeFileSync(file, js);
      const module: unknown = await import(file);
      expect(module).toHaveProperty('set');
      // eslint-disable-next-line @typescript-eslint/naming-convention -- custom property names
      expect(isRuntime(module) && unkeyed(module.vars({ brand: '#08f' }))).toEqual({ '--brand': '#08f', '--brand-lightness': '50%' });
    });
  });

  /* Ledger A22: a read refers to the exposed variable, so set() reaches a read written before a later declaration of it. */
  it('sets the exposed variable for a read written before a later declaration of it', async () => {
    await inProject([
      ['main.js', `export { set, vars } from './theme.jess';\n`],
      ['theme.jess', `@-use "#less";\n@-expose brand;\n$brand: #c00;\n.button { color: $brand; opacity: $less.lightness($brand); }\n$brand: #f80;\n.link { color: $brand; }\n`]
    ], async (root) => {
      const { css, js } = await built(root);
      expect(css).toContain('color:var(--brand, #c00)');
      expect(unkeyed(css)).toContain('opacity:var(--brand-lightness, 40%)');
      expect(css).toContain('color:var(--brand, #f80)');
      const file = path.join(root, 'main.mjs');
      fs.writeFileSync(file, js);
      const module: unknown = await import(file);
      // eslint-disable-next-line @typescript-eslint/naming-convention -- custom property names
      expect(isRuntime(module) && unkeyed(module.vars({ brand: '#08f' }))).toEqual({ '--brand': '#08f', '--brand-lightness': '50%' });
    });
  });

  it('bundles a function with a CSS form that the runtime has to run', async () => {
    await inProject([
      ['main.js', `export { vars } from './theme.less';\n`],
      ['theme.less', `@use "#less";\n@expose brand;\n@brand: #c00;\n.a { line-height: @less.lightness(@less.spin(@brand, 30)); }\n`]
    ], async (root) => {
      const { js } = await built(root);
      const file = path.join(root, 'main.mjs');
      fs.writeFileSync(file, js);
      const module: unknown = await import(file);
      expect(isRuntime(module) && unkeyed(module.vars({ brand: '#08f' }))['--brand-lightness']).toBe('50%');
    });
  });

  /* Ledger A4 (owner 2026-12-24): the runtime sets the generated property of an `if()`, and two stylesheets on one page share none. */
  it('sets each property of two stylesheets on one element to what a compile of the new values writes', async () => {
    const sheet = (theme: string, dark: string, light: string, item: number, sizes: string): string =>
      `@use "#less";\n@theme: ${theme};\n@sizes: ${sizes};\n.a { color: @less.if((@theme = dark), ${dark}, ${light}); width: @less.extract(@sizes, ${item}); }\n`;
    await inProject([
      ['main.js', `export { set as setA } from './a.less';\nexport { set as setB } from './b.less';\n`],
      ['a.less', `@expose theme, sizes;\n${sheet('light', 'tan', 'teal', 1, '1px 2px')}`],
      ['b.less', `@expose theme, sizes;\n${sheet('light', 'red', 'navy', 2, '1px 2px')}`],
      ['a-dark.less', sheet('dark', 'tan', 'teal', 1, '3px 4px')],
      ['b-dark.less', sheet('dark', 'red', 'navy', 2, '3px 4px')],
      ['dark.js', `import './a-dark.less';\nimport './b-dark.less';\n`]
    ], async (root) => {
      const { css, js } = await built(root);
      const file = path.join(root, 'main.mjs');
      fs.writeFileSync(file, js);
      const module: Record<string, (values: Record<string, string>, target: unknown) => void> = await import(file);
      const element = new Map<string, string>();
      const target = { style: { setProperty: (name: string, value: string) => element.set(name, value), getPropertyValue: (name: string) => element.get(name) ?? '' } };
      module.setA!({ theme: 'dark', sizes: '3px 4px' }, target);
      module.setB!({ theme: 'dark', sizes: '3px 4px' }, target);
      expect(element.size).toBe(6);
      fs.writeFileSync(path.join(root, 'main.js'), fs.readFileSync(path.join(root, 'dark.js')));
      expect(css.replace(/var\((--[\w-]+), [^)]*\)/g, (_match, name: string) => element.get(name) ?? '')).toBe((await built(root)).css);
    });
  });

  /* A text of each part a condition may need: the value reader, the comparison's error, the unit table and the colour names. */
  const [READER, GROUND, UNITS, NAMES] = ['computes from CSS literals', 'common ground', '2.54', 'rebeccapurple'] as const;

  /*
   * A page bundles what its own condition asks and nothing else (core
   * `exportTest`); with the compiler's whole condition evaluator each was over
   * 24,700 B. Each ceiling is the measured size plus about 5% and is only ever
   * lowered (docs/perf/BENCHMARKS.md §10).
   */
  it.each([
    ['a word', '@theme = dark', 'light', 'dark', 1_580, []],
    ['words, with and, or and not', '((@theme = dark) and not (@theme = dim)) or (@theme = night)', 'light', 'dark', 1_700, []],
    ['a colour', '@theme = #f00', '#c00', 'red', 2_350, [READER]],
    ['a unitless number', '@theme > 5', '4', '6', 6_360, [READER, GROUND]],
    ['a length', '@theme > 10px', '8px', '1in', 7_660, [READER, GROUND, UNITS]],
    ['a type', '@less.isnumber(@theme)', 'light', '5', 4_630, [READER]],
    ['a colour type', '@less.iscolor(@theme)', '5', 'red', 7_800, [READER, NAMES]],
    ['what a function computes', '@less.lightness(@theme) > 50%', '#c00', '#fff', 7_410, [GROUND, UNITS]],
    ['two exposed variables', '@theme = @other', '1px', '96px', 15_710, [READER, GROUND, UNITS, NAMES]]
  ])('bundles for a condition on %s only what decides it', async (_what, condition, initial, theme, ceiling, parts) => {
    await inProject([
      ['main.js', `export { vars } from './theme.less';\n`],
      ['theme.less', `@use "#less";\n@expose theme, other;\n@theme: ${initial};\n@other: 1in;\n.a { color: @less.if((${condition}), white, black); }\n`]
    ], async (root) => {
      const { js } = await built(root);
      expect(js.length).toBeLessThan(ceiling);
      expect([READER, GROUND, UNITS, NAMES].filter(part => js.includes(part))).toEqual(parts);
      const file = path.join(root, 'main.mjs');
      fs.writeFileSync(file, js);
      const module: unknown = await import(file);
      // eslint-disable-next-line @typescript-eslint/naming-convention -- custom property names
      expect(isRuntime(module) && unkeyed(module.vars({ theme }))).toEqual({ '--theme': theme, '--theme-if': 'white' });
    });
  });

  it('bundles a function with no CSS form without the evaluator a form runs on', async () => {
    await inProject([
      ['main.js', `export { vars } from './theme.less';\n`],
      ['theme.less', `@use "#less";\n@expose brand;\n@brand: #c00;\n.a { opacity: @less.lightness(@brand); }\n`]
    ], async (root) => {
      const { js } = await built(root);

      /* ponytail: a size ceiling is the cheap check that no form reached it; with the evaluator it is over 500 KB. Each ceiling is its measured size plus about 5% and is only ever lowered (docs/perf/BENCHMARKS.md §10). 3,943 B measured (1,741 B gzip before the 11 B of a generated name's keys), with the body's result written as its bytes, so no value writer; 4,447 B with the writer; 4,841 B with the context; 6,956 B with the defined function; 7,124 B with the legacy hex port; 7,652 B with the full hsl conversion, one binder loop over per-parameter checks and its definition-time check that a flag has its wrapper (7,445 B without it); 8,387 B with a spelled colour built without the colour writer; 11,115 B with the hex-only reader; 14,571 B with the value text reader; 14,514 B measured (5,281 B gzip), with patch-css minified; 14,737 B before; 15,717 B with the unit check and unit tables; 19,126 B with the binder's general check, and no colour-name table (R8-13); 22,359 B when it came with every value reader and the binder, 31,736 B before functions had one calling convention, 43,976 B when every node constructor and the color-name object came with it. */
      expect(js.length).toBeLessThan(4_130);
      expect(js).not.toContain('a flag needs its wrapper');
      expect(js).not.toContain('missing required argument');
      expect(js).not.toContain('computes asynchronously');
      expect(js).not.toContain('"Null"');
      expect(js).not.toContain('computes from CSS literals');
      expect(js).not.toContain('is read by a CSS form');
      expect(js).not.toContain('dvmin');
    });
  });

  it.each([
    ['@less.mix(@brand, red, 25%)', 'color-mix(in srgb,var(--brand, #c00) 25%,red)'],
    ['@less.contrast(@brand)', 'color(from var(--brand, #c00) srgb-linear min(1,sign(.17912878475 - (.2126 * r + .7152 * g + .0722 * b)) + 1)']
  ])('bundles no evaluator for %s', async (call, printed) => {
    await inProject([
      ['main.js', `export { vars } from './theme.less';\n`],
      ['theme.less', `@use "#less";\n@expose brand;\n@brand: #c00;\n.a { color: ${call}; }\n`]
    ], async (root) => {
      const { css, js } = await built(root);
      expect(css).toContain(printed);

      /* Only `@jesscss/patch-css`'s key map, as nothing is computed and no CSS form reads the export (Vite's built module, unminified): 381 B measured for each (300 B minified, 234 B gzip), 2,195 B when it carried the unit check and the number formatter. */
      expect(js.length).toBeLessThan(400);
    });
  });

  /* Owner ruling 2026-11-12 ("Yes, gate it"): a colour name reaches a computed value only when the stylesheet's own value is a name or the page opts in (R8 spec, colour names). */
  it.each([
    ['#c00', {}, false],
    ['#c00', { colorNames: true }, true],
    ['red', {}, true],
    ['rgb(0 0 255)', {}, false]
  ] as const)('takes a colour name for @brand: %s with %o only when names are on', async (own, options, names) => {
    await inProject([
      ['main.js', `export { vars } from './theme.less';\n`],
      ['theme.less', `@use "#less";\n@expose brand;\n@brand: ${own};\n.a { opacity: @less.lightness(@brand); }\n`]
    ], async (root) => {
      const { js } = await built(root, options);
      const file = path.join(root, 'main.mjs');
      fs.writeFileSync(file, js);
      const module: unknown = await import(file);
      expect(isRuntime(module) && unkeyed(module.vars({ brand: '#08f' }))['--brand-lightness']).toBe('50%');
      const named = (): unknown => isRuntime(module) && unkeyed(module.vars({ brand: 'blue' }))['--brand-lightness'];
      if (names) {
        expect(named()).toBe('50%');
      } else {
        expect(named).toThrow(new TypeError('`brand` received `blue`: not a hex colour; set `colorNames: true` in the Jess plugin options to accept colour names.'));

        /* An `rgb()` is read where the stylesheet itself gives one, and refused elsewhere, with no advice to take names, which would not help. */
        const called = (): unknown => isRuntime(module) && unkeyed(module.vars({ brand: 'rgb(0 0 255)' }))['--brand-lightness'];
        if (own === '#c00') {
          expect(called).toThrow(/^(?!.*colorNames).*rgb\(0 0 255\)/);
        } else {
          expect(called()).toBe('50%');
        }
      }
    });
  });

  /* A colour name the recipe itself writes is read at compile time (R8 spec, colour names), so it brings no name table. */
  it('bundles no colour-name table for a name a recipe argument writes', async () => {
    await inProject([
      ['main.js', `export { vars } from './theme.less';\n`],
      ['theme.less', `@use "#less";\n@expose brand;\n@brand: #c00;\n.a { v: @less.lightness(@less.multiply(@brand, gray)); }\n`]
    ], async (root) => {
      const { js } = await built(root, {});
      expect(js).not.toContain('aliceblue');
      const file = path.join(root, 'main.mjs');
      fs.writeFileSync(file, js);
      const module: unknown = await import(file);
      expect(isRuntime(module) && unkeyed(module.vars({ brand: '#08f' }))['--brand-lightness']).toBe('25.098039216%');
    });
  });

  /* A colour export passed through extract() takes the hex check too (owner, 2026-11-13: "I agree with the reco"). */
  it('rejects a colour name for an export passed through extract(), and bundles no name table', async () => {
    await inProject([
      ['main.js', `export { vars } from './theme.less';\n`],
      ['theme.less', `@use "#less";\n@expose brand, l;\n@brand: #c00;\n@l: #f00 #00f;\n.a { v: @less.lightness(@less.multiply(@brand, #888)); w: @less.luma(@less.extract(@l, 1)); }\n`]
    ], async (root) => {
      const { js } = await built(root, {});
      expect(js).not.toContain('aliceblue');
      const file = path.join(root, 'main.mjs');
      fs.writeFileSync(file, js);
      const module: unknown = await import(file);
      expect(() => isRuntime(module) && module.vars({ brand: 'blue' })).toThrow('`brand` received `blue`: not a hex colour');
      expect(() => isRuntime(module) && module.vars({ l: 'red #00f' })).toThrow('`l` received `red #00f`: not a hex colour; set `colorNames: true` in the Jess plugin options to accept colour names.');
      expect(isRuntime(module) && unkeyed(module.vars({ l: '#000 #00f' }))['--l-luma']).toBe('0%');
    });
  });

  /* A colour export passed through another function may be a list, so the page keeps the text reader. */
  it('reads a list given for a colour export a recipe passes through another function', async () => {
    await inProject([
      ['main.js', `export { vars } from './theme.less';\n`],
      ['theme.less', `@use "#less";\n@expose list;\n@list: #c00;\n.a { opacity: @less.luma(@less.extract(@list, @less.length(@list))); }\n`]
    ], async (root) => {
      const { js } = await built(root, {});
      const file = path.join(root, 'main.mjs');
      fs.writeFileSync(file, js);
      const module: unknown = await import(file);
      expect(isRuntime(module) && unkeyed(module.vars({ list: '#f00 #00f' }))['--list-luma']).toBe('7.22%');
      expect(isRuntime(module) && unkeyed(module.vars({ list: '#f00, #00f' }))['--list-luma']).toBe('7.22%');
      expect(() => isRuntime(module) && module.vars({ list: '#f00 blue' })).toThrow('`list` received `#f00 blue`: not a hex colour');
    });
  });

  it('reads a quoted hex given for a colour export a recipe passes through color()', async () => {
    await inProject([
      ['main.js', `export { vars } from './theme.less';\n`],
      ['theme.less', `@use "#less";\n@expose a;\n@a: #c00;\n.a { v: @less.lightness(@less.color(@a)); }\n`]
    ], async (root) => {
      const { js } = await built(root, {});
      const file = path.join(root, 'main.mjs');
      fs.writeFileSync(file, js);
      const module: unknown = await import(file);
      expect(isRuntime(module) && unkeyed(module.vars({ a: '"#f00"' }))['--a-lightness']).toBe('50%');
    });
  });

  it('rejects a colour name in any item of a hex-checked export, though the page reads its own names', async () => {
    await inProject([
      ['main.js', `export { vars } from './theme.less';\n`],
      ['theme.less', `@use "#less";\n@expose b;\n@b: #f00 #00f;\n.a { v: @less.luma(@less.extract(@b, 2)); w: @less.isunit(@b, red); }\n`]
    ], async (root) => {
      const { js } = await built(root, {});
      const file = path.join(root, 'main.mjs');
      fs.writeFileSync(file, js);
      const module: unknown = await import(file);
      for (const given of ['#00f red', '#00f, red', 'blue,#00f']) {
        expect(() => isRuntime(module) && module.vars({ b: given })).toThrow(`\`b\` received \`${given}\`: not a hex colour`);
      }
      expect(isRuntime(module) && unkeyed(module.vars({ b: '#fff #000' }))['--b-luma']).toBe('0%');
    });
  });

  it('holds a percentage a computed value reads as its ratio, and checks its unit', async () => {
    await inProject([
      ['main.js', `export { vars } from './theme.less';\n`],
      ['theme.less', `@use "#less";\n@expose a;\n@a: 50%;\n.x { v: @less.ispercentage(@a); }\n`]
    ], async (root) => {
      const { js } = await built(root);
      const file = path.join(root, 'main.mjs');
      fs.writeFileSync(file, js);
      const module: unknown = await import(file);
      const vars = isRuntime(module) ? unkeyed(module.vars({ a: '20%' })) : {};
      expect(vars['--a']).toBe('0.2');
      expect(vars['--a-ispercentage']).toBe('true');
      expect(() => isRuntime(module) && module.vars({ a: '.2' })).toThrow('`a` must be in % here; got `.2`.');
    });
  });

  it('bundles no evaluator for rgb() over an exposed channel', async () => {
    await inProject([
      ['main.js', `export { vars } from './theme.less';\n`],
      ['theme.less', `@use "#less";\n@expose r;\n@r: 10;\n.a { color: @less.rgb(@r, 0, 0); }\n`]
    ], async (root) => {
      const { css, js } = await built(root);
      expect(css).toContain('rgb(var(--r, 10),0,0)');
      const file = path.join(root, 'main.mjs');
      fs.writeFileSync(file, js);
      const module: unknown = await import(file);
      expect(isRuntime(module) && module.vars({ r: '20' })['--r']).toBe('20');
      expect(() => isRuntime(module) && module.vars({ r: '20px' })).toThrow('`r` must be a number here; got `20px`.');

      /* The key map and the unit check: 906 B measured (736 B minified, 470 B gzip), 2,194 B with the number formatter. */
      expect(js.length).toBeLessThan(950);
    });
  });

  it('adds no function to the runtime of a page that prints only CSS forms', async () => {
    await inProject([
      ['main.js', `export { vars } from './theme.less';\n`],
      ['theme.less', `@use "#less";\n@expose brand;\n@brand: #c00;\n.a { color: @less.fade(@brand, 50%); background: @less.darken(@brand, 10%); }\n`]
    ], async (root) => {
      const { css, js } = await built(root);
      expect(css).toContain('rgb(from var(--brand, #c00) r g b / .5)');
      expect(js).not.toContain('--brand-');
      expect(js).not.toContain('hsl(from');

      /* Only `@jesscss/patch-css`'s key map, as nothing is computed: 381 B measured, 2,195 B with the unit check and the number formatter. */
      expect(js.length).toBeLessThan(400);
      const file = path.join(root, 'main.mjs');
      fs.writeFileSync(file, js);
      const module: unknown = await import(file);
      // eslint-disable-next-line @typescript-eslint/naming-convention -- custom property names
      expect(isRuntime(module) && module.vars({ brand: '#08f' })).toEqual({ '--brand': '#08f' });
    });
  });

  it('adds no JS to a page that exposes nothing and prints only CSS forms', async () => {
    await inProject([
      ['main.js', `import './theme.less';\nexport const size = 1;\n`],
      ['theme.less', `@use "#less";\n.a { color: @less.fade(var(--x), 50%); background: @less.darken(#c00, 10%); }\n`]
    ], async (root) => {
      const { css, js } = await built(root);
      expect(css).toContain('rgb(from var(--x) r g b / .5)');
      expect(js).not.toContain('createVars');
      expect(js).not.toContain('rgb(from');
    });
  });

  it('resolves a relative `@import` and `url()` from the stylesheet\'s directory', async () => {
    await inProject([
      ['main.js', `import './theme.less';\n`],
      ['theme.less', `@import url(./other.css);\n.a { background: url(./img.png); }\n`],
      ['other.css', `.other { color: red; }\n`],
      ['img.png', 'png']
    ], async (root) => {
      const { css } = await built(root);
      expect(css).toContain('.other');
      expect(css).toContain('url(data:image/png;base64,');
    });
  });

  it('keeps `a.module.less` and `a.module.jess` in one directory as two stylesheets', async () => {
    await inProject([
      ['main.js', `import less from './a.module.less';\nimport jess from './a.module.jess';\nexport { less, jess };\n`],
      ['a.module.less', `.fromless { color: red; }\n`],
      ['a.module.jess', `.fromjess { color: blue; }\n`]
    ], async (root) => {
      const { css } = await built(root);
      expect(css).toContain('fromless');
      expect(css).toContain('fromjess');
    });
  });

  it('compiles `?inline` with Jess, to the CSS as a string', async () => {
    await inProject([
      ['main.js', `export { default } from './theme.less?inline';\n`],
      ['theme.less', `@use "#less";\n.a { color: @less.darken(#c00, 10%); }\n`]
    ], async (root) => {
      const { css, js } = await built(root);
      expect(css).toBe('');
      expect(js).toContain('.a{color:#900}');
    });
  });

  it('serves the edited CSS of a stylesheet in dev', async () => {
    await inProject([
      ['theme.less', `.before { color: red; }\n`]
    ], async (root) => {
      const server = await createServer({ root, configFile: false, logLevel: 'silent', plugins: [jess()], server: { middlewareMode: true }, appType: 'custom' });
      try {
        await server.transformRequest('/theme.less');
        const css = async (): Promise<string> => (await server.transformRequest('/theme.less.css'))?.code ?? '';
        expect(await css()).toContain('.before');

        /* The dev server's watcher reports the edit; rewriting covers a watcher still starting up. */
        let edited = '';
        for (let tries = 0; tries < 50 && !edited.includes('.after'); tries++) {
          fs.writeFileSync(path.join(root, 'theme.less'), `.after { color: red; }\n`);
          await new Promise(resolve => setTimeout(resolve, 100));
          edited = await css();
        }
        expect(edited).toContain('.after');
        expect(edited).not.toContain('.before');
      } finally {
        await server.close();
      }
    });
  });

  /** A dev server for `root`, once a page has loaded `modules`, passed to `run`. */
  async function inDev(root: string, modules: readonly string[], run: (server: ViteDevServer) => Promise<void>, config: InlineConfig = {}): Promise<void> {
    const server = await createServer({ root, configFile: false, logLevel: 'silent', plugins: [vue(), jess()], resolve: { alias: { vue: path.resolve(__dirname, '../node_modules/vue') } }, optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false, watch: null }, appType: 'custom', ...config });
    try {
      for (const url of modules) {
        await server.transformRequest(url);
      }
      await run(server);
    } finally {
      await server.close();
    }
  }

  /** What the dev server tells the page after `file` becomes `text`: the modules to swap, or a full reload. */
  async function edited(server: ViteDevServer, file: string, text: string): Promise<string[]> {
    const sent: string[] = [];
    const { hot } = server.environments.client;
    const send = vi.spyOn(hot, 'send').mockImplementation((...[payload]: unknown[]) => {
      if (typeof payload === 'object' && payload !== null && 'type' in payload) {
        const updates = 'updates' in payload && Array.isArray(payload.updates) ? payload.updates.map(update => String(update.path)) : [];
        sent.push(...payload.type === 'full-reload' ? ['full-reload'] : updates);
      }
    });
    try {
      fs.writeFileSync(file, text);
      server.watcher.emit('change', file);
      await vi.waitFor(() => expect(sent).not.toEqual([]), 5_000);
      return sent;
    } finally {
      send.mockRestore();
    }
  }

  describe('editing a stylesheet in dev', () => {
    const theme = (brand: string, property: string): string => `@use "#less";\n@expose brand;\n@brand: ${brand};\n.a { ${property}: @brand; opacity: @less.lightness(@brand); }\n`;

    it('swaps its CSS, and reloads the page only when what `set` does changed', async () => {
      await inProject([
        ['main.js', `import css, { set } from './theme.less';\nimport './plain.less';\nset({ brand: css });\n`],
        ['theme.less', theme('#c00', 'color')],
        ['plain.less', '.p { color: red; }\n']
      ], async (root) => {
        const module = (name: string): string => `\0jess:${root}/${name}.js`;
        const served = async (server: ViteDevServer, url: string): Promise<string> => (await server.transformRequest(url))?.code ?? '';
        await inDev(root, ['/main.js', module('theme.less'), '/theme.less.css', module('plain.less'), '/plain.less.css'], async (server) => {
          expect(await edited(server, `${root}/plain.less`, '.p { color: blue; }\n')).toEqual(['/plain.less.css']);
          expect(await served(server, '/plain.less.css')).toContain('blue');

          /* The page keeps its `set`, and a page opened now gets the new CSS from both modules. */
          expect(await edited(server, `${root}/theme.less`, theme('#c00', 'background'))).toEqual(['/theme.less.css']);
          expect(await served(server, '/theme.less.css')).toContain('background');
          expect(await served(server, module('theme.less'))).toContain('background');

          /* `set` and `vars` hold the value a stylesheet starts with, so whatever imported them runs again. */
          expect(await edited(server, `${root}/theme.less`, theme('#08f', 'background'))).toEqual(['full-reload']);
          expect(await served(server, module('theme.less'))).toContain('#08f');
        });
      });
    });

    it('updates each stylesheet that reads an edited file', async () => {
      await inProject([
        ['main.js', `import { set } from './theme.less';\nimport './a.less';\nimport './b.less';\nset({ brand: '#08f' });\n`],
        ['a.less', '@import "./tokens.less";\n.a { color: @ink; }\n'],
        ['b.less', '@import "./deep.less";\n.b { color: @ink; }\n'],
        ['deep.less', '@import "./tokens.less";\n'],
        ['tokens.less', '@ink: red;\n'],
        ['theme.less', '@use "#less";\n@use "./tokens.json";\n@expose brand;\n@brand: @tokens.main;\n.t { color: @brand; opacity: @less.lightness(@brand); }\n'],
        ['tokens.json', '{ "main": "#cc0000" }']
      ], async (root) => {
        const module = (name: string): string => `\0jess:${root}/${name}.js`;
        const css = async (server: ViteDevServer, url: string): Promise<string> => (await server.transformRequest(url))?.code ?? '';
        await inDev(root, ['/main.js', ...['a', 'b', 'theme'].flatMap(name => [module(`${name}.less`), `/${name}.less.css`])], async (server) => {
          expect((await edited(server, `${root}/tokens.less`, '@ink: blue;\n')).sort()).toEqual(['/a.less.css', '/b.less.css']);
          expect(await css(server, '/a.less.css')).toContain('blue');
          expect(await css(server, '/b.less.css')).toContain('blue');
          expect(await css(server, module('b.less'))).toContain('blue');

          /* The value `set` starts from is in the page's script, so that runs again. */
          expect(await edited(server, `${root}/tokens.json`, '{ "main": "#00cc00" }')).toEqual(['full-reload']);
          expect(await css(server, '/theme.less.css')).toContain('#00cc00');
        });
      });
    });

    it('updates a stylesheet and a Vue block that read an edited file, without a reload', async () => {
      await inProject([
        ['main.js', `import './a.less';\nimport './App.vue';\n`],
        ['a.less', '@import "./tokens.less";\n.a { color: @ink; }\n'],
        ['App.vue', '<template><p>x</p></template>\n<style lang="less">\n@import "./tokens.less";\n.v { color: @ink; }\n</style>\n'],
        ['tokens.less', '@ink: red;\n']
      ], async (root) => {
        const block = '/App.vue?vue&type=style&index=0&lang.less';
        await inDev(root, ['/main.js', `\0jess:${root}/a.less.js`, '/a.less.css', '/App.vue', block], async (server) => {
          const updated = await edited(server, `${root}/tokens.less`, '@ink: blue;\n');
          expect(updated).toHaveLength(2);
          expect(updated).toEqual(expect.arrayContaining(['/a.less.css', expect.stringMatching(/^\/App\.vue\?vue&type=style/)]));
          expect((await server.transformRequest(block))?.code).toContain('blue');
        });
      });
    });

    it('shows an error in place, and the fix', async () => {
      await inProject([
        ['main.js', `import './plain.less';\n`],
        ['plain.less', '.p { color: red; }\n']
      ], async (root) => {
        await inDev(root, ['/main.js', `\0jess:${root}/plain.less.js`, '/plain.less.css'], async (server) => {
          expect(await edited(server, `${root}/plain.less`, '.p { color: @nope; }\n')).toEqual(['/plain.less.css']);
          await expect(server.transformRequest('/plain.less.css')).rejects.toThrow('Name not found');
          expect(await edited(server, `${root}/plain.less`, '.p { color: green; }\n')).toEqual(['/plain.less.css']);
        });
      });
    });
  });

  describe('a Vue component\'s <style>', () => {
    const app = `<script setup>
const label = 'x';
</script>
<template><p class="t"><b class="n" :class="$style.m">{{ label }}</b></p></template>
<style lang="less">
@import './tokens.less';
.plain { color: @ink; }
</style>
<style lang="less" scoped>
@w: 2px;
.t { width: (@w * 3); .n { height: @w; } }
</style>
<style lang="less" module>
.m { top: (1px + 1); }
</style>
<style lang="jess">
$j: 7px;
.j { left: $j; }
</style>
<style lang="less" scoped src="./own.less"></style>
`;
    const files = [
      ['App.vue', app],
      ['main.js', `export { default } from './App.vue';\n`],
      ['tokens.less', '@ink: #123;\n'],
      ['own.less', '@e: 5px;\n.n { right: @e; }\n']
    ] as const;

    /** The CSS of a build of `main.js` in `root`, its white space single spaces. */
    async function vueCss(root: string, plugins: InlineConfig['plugins']): Promise<string> {
      const result = await build({
        root,
        configFile: false,
        logLevel: 'silent',
        plugins,
        build: { write: false, minify: false, cssMinify: false, rollupOptions: { external: ['vue'] }, lib: { entry: path.join(root, 'main.js'), formats: ['es'], fileName: 'main' } }
      });
      const first = [result].flat()[0];
      const output = first !== undefined && 'output' in first ? first.output : [];
      const asset = output.find(item => item.type === 'asset' && item.fileName.endsWith('.css'));
      return (asset?.type === 'asset' ? String(asset.source) : '').replace(/\s+/g, ' ');
    }

    it.each([
      ['before', () => [jess(), vue()]],
      ['after', () => [vue(), jess()]]
    ])('compiles each block, with the plugin %s vue()', async (_order, plugins) => {
      await inProject(files, async (root) => {
        const css = await vueCss(root, plugins());
        const scope = /\[data-v-\w+\]/.exec(css)?.[0];
        expect(css).toContain('.plain { color: #123;');
        expect(css).toContain(`.t${scope} { width: 6px;`);
        expect(css).toContain(`.t .n${scope} { height: 2px;`);
        expect(css).toMatch(/\._m_\w+ { top: 2px;/);
        expect(css).toContain('.j { left: 7px;');
        expect(css).toContain(`.n${scope} { right: 5px;`);
      });
    });

    /*
     * Vue scopes one rule's selector at a time, so a scoped style reaches it
     * without nesting: nested, `[data-v-x] .child` asks for the scope on an
     * element inside `.wrap`, which no child component's root has around it.
     */
    it.each([
      ['a child component\'s root', '.wrap { :deep(.child) { top: 0; } }', '.wrap[S] .child { top: 0;'],
      ['a direct child', '.wrap { > :deep(.child) { top: 0; } }', '.wrap[S] > .child { top: 0;'],
      ['two levels down', '.wrap { .mid { :deep(.child) { top: 0; } } }', '.wrap .mid[S] .child { top: 0;'],
      ['inside @media', '.wrap { @media print { :deep(.child) { top: 0; } } }', '@media print { .wrap[S] .child { top: 0;'],
      ['after &', '.wrap { & :deep(.child) { top: 0; } }', '.wrap[S] .child { top: 0;'],
      ['beside a selector of the component', '.wrap { :deep(.child), .own { top: 0; } }', '.wrap[S] .child, .wrap .own[S] { top: 0;'],
      ['slotted content', '.wrap { :slotted(.s) { top: 0; } }', '.wrap .s[S-s] { top: 0;'],

      /* Vue keeps nothing of a selector but its `:global()`. */
      ['a global selector', '.wrap { left: 0; } :global(.dark .wrap) { top: 0; }', '.dark .wrap { top: 0;']
    ])('scopes a nested selector for %s, whatever `collapseNesting` says', async (_name, style, expected) => {
      await inProject([
        ['main.js', `export { default } from './App.vue';\n`],
        ['App.vue', `<template><i /></template>\n<style lang="less" scoped>\n${style}\n</style>\n<style lang="less" scoped src="./own.less"></style>\n`],
        ['own.less', style]
      ], async (root) => {
        for (const collapseNesting of [undefined, false, 'compact'] as const) {
          const css = (await vueCss(root, [vue(), jess({ config: { output: { collapseNesting } } })])).replace(/data-v-\w+/g, 'S');
          expect(css.split(expected)).toHaveLength(3);
        }
      });
    });

    it('keeps the nesting of a stylesheet elsewhere that a component also scopes', async () => {
      await inProject([
        ['main.js', `import './own.less';\nexport { default } from './App.vue';\n`],
        ['App.vue', `<template><i /></template>\n<style lang="less" scoped src="./own.less"></style>\n<style lang="less" src="./own.less"></style>\n<style lang="less">\n.x { .y { top: v-bind(z); } }\n</style>\n`],
        ['own.less', '.wrap { .own { top: 0; } }']
      ], async (root) => {
        const css = (await vueCss(root, [vue(), jess()])).replace(/data-v-\w+/g, 'S');
        expect(css.split('.wrap { .own { top: 0; } }')).toHaveLength(3);
        expect(css.split('.wrap .own[S] { top: 0; }')).toHaveLength(2);
        expect(css).toMatch(/\.x { \.y { top: var\(--[\w-]+\); } }/);
      });
    });

    /* CSS Modules drops a `:global` with a block of rules in it, and leaves the block. */
    it('compiles a `:global` block in a CSS Modules style', async () => {
      await inProject([
        ['main.js', `export { default } from './App.vue';\n`],
        ['App.vue', `<template><i /></template>\n<style lang="less" module>\n:global { .g { .h { top: 0; } } }\n</style>\n`]
      ], async (root) => {
        expect(await vueCss(root, [vue(), jess()])).toContain('.g .h { top: 0; }');
      });
    });

    /* Nuxt asks for a component's styles again, by the ids they were given, to put them in the page. */
    it.each(['&inline&used', '?inline&used'])('compiles a block asked for with `%s`', async (inline) => {
      await inProject(files, async (root) => {
        await inDev(root, ['/App.vue'], async (server) => {
          for (const block of ['/App.vue?vue&type=style&index=0&lang.css?.less', '/App.vue?vue&type=style&index=0&lang.less']) {
            const code = (await server.transformRequest(`${block}${inline}`))?.code;
            expect(code).toContain('export default ');
            expect(code).toContain('color: #123');
          }
        });
      });
    });

    /* Vue finds the block's module by the language its URL ends with. */
    it('swaps the CSS of an edited block, and of the file a block names', async () => {
      await inProject(files, async (root) => {
        const vueBlock = /import "(\/[^"]*type=style[^"]*)"/g;
        await inDev(root, [], async (server) => {
          const main = (await server.transformRequest('/App.vue'))?.code ?? '';
          const blocks = [...main.matchAll(vueBlock)].map(([, url]) => url!);
          expect(blocks).toHaveLength(4);
          for (const url of blocks) {
            await server.transformRequest(url);
          }
          expect(await edited(server, `${root}/App.vue`, app.replace('color: @ink', 'background: @ink'))).toEqual([blocks[0]]);

          /* Vite's client asks for it by its URL up to a second `?`. */
          const asked = blocks[0]!.split('?').slice(0, 2).join('?');
          expect((await server.transformRequest(asked))?.code).toContain('background: #123');
          expect(await edited(server, `${root}/tokens.less`, '@ink: #456;\n')).toEqual([blocks[0]]);
          expect((await server.transformRequest(asked))?.code).toContain('background: #456');
          expect(await edited(server, `${root}/own.less`, '.n { right: 9px; }\n')).toEqual([blocks[3]]);
          expect((await server.transformRequest(blocks[3]!))?.code).toContain('right: 9px');
        });
      });
    });

    it.each(['build', 'dev'])('places an error in the component, in %s', async (mode) => {
      await inProject([['App.vue', app.replace('height: @w', 'height: @nope')], ...files.slice(1)], async (root) => {
        const failure = async (): Promise<unknown> => {
          if (mode === 'build') {
            return build({ root, configFile: false, logLevel: 'silent', plugins: [vue(), jess()], build: { write: false, rollupOptions: { external: ['vue'] }, lib: { entry: path.join(root, 'main.js'), formats: ['es'] } } });
          }
          return inDev(root, ['/App.vue'], async (server) => {
            const url = /import "(\/[^"]*index=1[^"]*)"/.exec((await server.transformRequest('/App.vue'))?.code ?? '')?.[1];
            await server.transformRequest(url ?? '');
          });
        };
        const line = app.split('\n').findIndex(text => text.includes('height: @w')) + 1;
        await expect(failure()).rejects.toMatchObject({
          message: expect.stringContaining('Name not found'),
          loc: { file: `${root}/App.vue`, line, column: app.split('\n')[line - 1]!.indexOf('@w;') + 1 }
        });
      });
    });
  });

  describe('CSS source maps', () => {
    /** The source map a dev module's CSS carries. */
    const mapIn = (code: string): { sources: string[]; sourcesContent: string[]; mappings: string } | undefined => {
      const data = /sourceMappingURL=data:application\/json;base64,([\w+/=]+)/.exec(code)?.[1];
      return data === undefined ? undefined : JSON.parse(Buffer.from(data, 'base64').toString());
    };

    it('names the stylesheet, its imports and a component in dev, when `css.devSourcemap` is on', async () => {
      await inProject([
        ['theme.less', `@import './tokens.less';\n.a { color: @ink; }\n`],
        ['tokens.less', '@ink: #123;\n.t { color: @ink; }\n'],
        ['App.vue', `<template><p /></template>\n<style lang="less">\n.b { color: red; }\n</style>\n`]
      ], async (root) => {
        await inDev(root, [`\0jess:${root}/theme.less.js`, '/App.vue'], async (server) => {
          const css = (await server.transformRequest('/theme.less.css'))?.code ?? '';
          const map = mapIn(css);
          expect(map?.sources).toEqual([`${root}/tokens.less`, `${root}/theme.less`]);
          expect(map?.sourcesContent[1]).toContain('.a { color: @ink; }');
          expect(css.match(/sourceMappingURL/g)).toHaveLength(1);

          const block = mapIn((await server.transformRequest('/App.vue?vue&type=style&index=0&lang.css?.less'))?.code ?? '');
          expect(block?.sources).toEqual([`${root}/App.vue`]);

          /* The first line of CSS comes from the component's third line (`E` is 2, counted from 0). */
          expect(block?.mappings).toMatch(/^AAEA/);
        }, { css: { devSourcemap: true } });
      });
    });

    /* Vite has no CSS maps in a build, so nothing is there for a comment to name. */
    it('leaves no comment that names a map Vite does not write', async () => {
      await inProject([
        ['main.js', `export { default } from './theme.less';\n`],
        ['theme.less', '.a { color: red; }\n']
      ], async (root) => {
        const { css, js } = await built(root, { config: { output: { sourceMap: true } } });
        expect(css).toContain('.a');
        expect(css + js).not.toContain('sourceMappingURL');
      });
    });
  });

  it('declares to TypeScript what a stylesheet\'s module exports', async () => {
    await inProject([
      ['app.ts', `import css, { set, vars } from './theme.less';
import styles, { set as setCard } from './card.module.less';
import jess, { set as setJess } from './theme.jess';
import cards, { vars as cardVars } from './card.module.jess';
import inline from './theme.less?inline';
export const texts: string[] = [css, jess, inline, styles['card']!, cards['card']!];
export const brand: string | undefined = { ...vars({ brand: '#08f' }), ...cardVars({}) }['--brand'];
set({ brand: '#08f' });
setCard({ brand: '#08f' }, document.body);
setJess({ brand: '#08f' });
// @ts-expect-error -- a value is CSS text
set({ brand: 1 });
// @ts-expect-error -- a CSS Modules stylesheet's default export is its class map
export const text: string = styles;
`]
    ], async (root) => {
      const program = ts.createProgram([path.resolve(__dirname, '../client.d.ts'), path.join(root, 'app.ts')], {
        noEmit: true,
        strict: true,
        types: [],
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler
      });
      const errors = ts.getPreEmitDiagnostics(program).map(({ file, messageText }) => `${file?.fileName}: ${ts.flattenDiagnosticMessageText(messageText, '\n')}`);
      expect(errors).toEqual([]);
    });
  });

  /* CSS Modules reads `:global` in a whole selector; in a nested one it renames the class. */
  it.each([
    ['a nested block', '.card { :global { .btn { color: red; } } }', /^\._card_\w+ \.btn{color:red}$/],
    ['a block', ':global { .btn { color: red; } }', /^\.btn{color:red}$/],
    ['a selector', '.card { :global(.btn) { color: red; } }', /^\._card_\w+ \.btn{color:red}$/]
  ])('keeps the names `:global` holds in a `.module.less`: %s', async (_, less, css) => {
    await inProject([['main.js', `export { default } from './a.module.less';\n`], ['a.module.less', less]], async (root) => {
      expect((await built(root)).css.trim()).toMatch(css);
    });
  });

  it('scopes a `.module.less` through Vite\'s CSS Modules, the class map as its default export', async () => {
    const result = await build({
      root: __dirname,
      configFile: false,
      logLevel: 'silent',
      plugins: [jess()],
      build: { write: false, lib: { entry: path.resolve(__dirname, 'module.js'), formats: ['es'], fileName: 'module' } }
    });
    const first = [result].flat()[0];
    const output = first !== undefined && 'output' in first ? first.output : [];
    const css = output.find(item => item.type === 'asset' && item.fileName.endsWith('.css'));
    const text = css?.type === 'asset' ? String(css.source) : '';

    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vite-plugin-jess-'));
    try {
      const file = path.join(directory, 'module.mjs');
      fs.writeFileSync(file, output[0]?.code ?? '');
      const module: unknown = await import(file);
      expect(isModule(module)).toBe(true);
      if (isModule(module)) {
        expect(Object.keys(module.classes)).toEqual(['card', 'card__title']);
        expect(module.card).toBe(module.classes.card);
        expect(module.classes.card).not.toBe('card');
        expect(text).toContain(`.${module.classes.card}{color:var(--brand, #c00)}`);
        expect(unkeyed(text)).toContain(`.${module.classes.card__title}{opacity:var(--brand-lightness, 40%)}`);
        expect(unkeyed(module.vars({ brand: '#08f' }))['--brand-lightness']).toBe('50%');
      }
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
