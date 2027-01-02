import * as rollup from 'rollup';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Compiler } from 'jess';
import jess, { moduleCode } from '../src/index.js';
import commonJs from '@rollup/plugin-commonjs';
import nodeResolve from '@rollup/plugin-node-resolve';

type Runtime = { css: string; vars: (values: Record<string, string>) => Record<string, string> };

/** The bundled module, once it is known to export the runtime. */
function isRuntime(module: unknown): module is Runtime {
  return typeof module === 'object' && module !== null && 'vars' in module && typeof module.vars === 'function';
}

const buildFile = async (filePath: string) => {
  const input = path.resolve(__dirname, filePath);
  const bundle = await rollup.rollup({
    input,
    plugins: [nodeResolve(), commonJs(), jess()]
  });
  const { output } = await bundle.generate({ format: 'umd', name: 'jess' });
  return output;
};

/** Generated names in a text or a runtime's properties without their stylesheet's and recipe's keys (`--brand-lightness-ngjp5-13wg`). */
const unkeyed = <T>(named: T): T => JSON.parse(JSON.stringify(named).replace(/(--[\w-]+)-[0-9a-z]{5}-[0-9a-z]{4}(?=[,"])/g, '$1'));

describe('rollup-plugin-jess', () => {
  it('builds again in watch mode when an imported file changes', async () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jess-watch-')));
    const write = (name: string, text: string): void => fs.writeFileSync(path.join(dir, name), text);
    write('main.js', `import a from './a.less';\nimport b from './b.less';\nexport default [a, b];\n`);
    write('a.less', '@import "./tokens.less";\n.a { color: @ink; }\n');
    write('b.less', '.b { color: red; }\n');
    write('tokens.less', '@ink: red;\n');
    const watcher = rollup.watch({ input: path.join(dir, 'main.js'), plugins: [jess()], output: { dir: path.join(dir, 'out') }, onwarn: () => {} });

    /** What the next build ends with: its CSS files, or its error. */
    const built = (): Promise<string> => new Promise((resolve) => {
      watcher.on('event', function ended(event) {
        if (event.code === 'END' || event.code === 'ERROR') {
          watcher.off('event', ended);
          resolve(event.code === 'ERROR' ? event.error.message : ['a.css', 'b.css'].map(name => fs.readFileSync(path.join(dir, 'out', name), 'utf8')).join(''));
        }
      });
    });
    try {
      expect(await built()).toContain('color: red');

      /* Written again until it is seen: the watcher may still be starting up. */
      const edit = setInterval(() => write('tokens.less', '@ink: blue;\n'), 200);
      const css = await built().finally(() => clearInterval(edit));
      expect(css).toContain('.a {\n  color: blue;');
      expect(css).toContain('.b {\n  color: red;');
    } finally {
      await watcher.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('calls a body directly only for a recipe whose arguments the page proves colours', () => {
    const fn = { module: '@jesscss/fns/less', name: 'lightness' };
    const body = { module: '@jesscss/fns/less/bodies', name: 'lightnessOf', raw: true as const };
    // eslint-disable-next-line @typescript-eslint/naming-convention -- custom property names
    const runtime = { exports: ['brand'], keys: { brand: 'brand' }, defaults: { brand: '#c00' }, units: {}, zeros: {}, sheet: 'theme', ratios: [], colors: ['brand'], names: false, ownNames: false, direct: true, own: {}, derived: { '--brand-lightness': { fn, args: [{ export: 'brand' }], body } } };
    const hex = moduleCode('', runtime);
    expect(hex).toContain('import { lightnessOf as f0 } from "@jesscss/fns/less/bodies";');
    expect(hex).toContain('[(a, v) => f0(v("brand")).raw, ["brand"]]');
    expect(hex).not.toContain('emitValue');

    /* A body whose result is not marked as one node keeps the value writer. */
    // eslint-disable-next-line @typescript-eslint/naming-convention -- custom property names
    const unmarked = moduleCode('', { ...runtime, derived: { '--brand-lightness': { fn, args: [{ export: 'brand' }], body: { module: body.module, name: body.name } } } });
    expect(unmarked).toContain('[(a, v) => f0(f1(v("brand"))), ["brand"]]');
    expect(unmarked).toContain('emitValue as f0');

    /* Only a derived property's own call is written as text; a call in its arguments stays a node. */
    const outer = { module: '@jesscss/fns/less', name: 'luma' };
    // eslint-disable-next-line @typescript-eslint/naming-convention -- custom property names
    const nested = moduleCode('', { ...runtime, derived: { '--brand-luma': { fn: outer, args: [{ export: 'brand' }, { fn, args: [{ export: 'brand' }], body }] } } });
    expect(nested).toContain('[(a, v) => f0(f2(f3, [v("brand"), f1(v("brand"))])), ["brand"]]');
    expect(nested).not.toContain('.raw');

    /* A page that reads colour names may be given a keyword, so its call keeps the defined function, which checks it. */
    const names = moduleCode('', { ...runtime, names: true });
    expect(names).toContain('import { lightness as f2 } from "@jesscss/fns/less";');
    expect(names).toContain('[(a, v) => f0(f1(f2, [v("brand")])), ["brand"]]');
    expect(names).toContain('import { emitValue as f0, call as f1, valuesBy as f3, readNamed as f4 } from "@jesscss/fns/runtime";');
    expect(names).not.toContain('lightnessOf');
  });

  it('exports the runtime of a stylesheet that exposes variables', async () => {
    const bundle = await rollup.rollup({ input: path.resolve(__dirname, './runtime.less'), plugins: [nodeResolve(), commonJs(), jess()] });
    const { output } = await bundle.generate({ format: 'es' });
    const css = output.find(item => item.type === 'asset' && item.fileName === 'runtime.css');
    expect(unkeyed(css && css.type === 'asset' ? String(css.source) : '')).toContain('opacity: var(--brand-lightness, 40%);');

    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rollup-plugin-jess-'));
    try {
      const file = path.join(directory, 'runtime.mjs');
      fs.writeFileSync(file, output[0].code);
      const module: unknown = await import(file);
      const recompiled = await new Compiler().renderString('@use "#less";\n.a { b: @less.lightness(#08f); }', { filePath: 'entry.less', extension: '.less' });
      expect(isRuntime(module)).toBe(true);
      if (isRuntime(module)) {
        expect(recompiled).toContain(`b: ${unkeyed(module.vars({ brand: '#08f' }))['--brand-lightness']};`);
        expect(module.vars({ brand: '#08f' })['--brand']).toBe('#08f');
      }
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('adds no function to the runtime of a stylesheet that prints only CSS forms', async () => {
    const bundle = await rollup.rollup({ input: path.resolve(__dirname, './printed.less'), plugins: [nodeResolve(), commonJs(), jess()] });
    const { output } = await bundle.generate({ format: 'es' });
    const css = output.find(item => item.type === 'asset' && item.fileName === 'printed.css');
    expect(css && css.type === 'asset' ? String(css.source) : '').toContain('color: rgb(from var(--brand, #c00) r g b / 0.5);');
    expect(output[0].code).not.toContain('--brand-');

    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rollup-plugin-jess-'));
    try {
      const file = path.join(directory, 'printed.mjs');
      fs.writeFileSync(file, output[0].code);
      const module: unknown = await import(file);
      // eslint-disable-next-line @typescript-eslint/naming-convention -- custom property names
      expect(isRuntime(module) && module.vars({ brand: '#08f' })).toEqual({ '--brand': '#08f' });
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  /* An app imports a stylesheet from its JavaScript; the tests above make the stylesheet the entry. */
  it.each([
    ['before', () => [nodeResolve(), jess()]],
    ['after', () => [jess(), nodeResolve()]]
  ])('bundles a stylesheet a script imports, with node-resolve %s it', async (_order, plugins) => {
    const bundle = await rollup.rollup({ input: path.resolve(__dirname, './app.js'), plugins: plugins() });
    const { output } = await bundle.generate({ format: 'es' });
    expect(output.some(item => item.type === 'asset' && item.fileName === 'printed.css')).toBe(true);
    expect(output[0].imports).toEqual([]);
    expect(output[0].code).toContain('"brand":"brand"');
  });

  /** The assets of a build of `files`, written to a directory under the OS temp dir, by file name. */
  async function assetsOf(files: Readonly<Record<string, string>>, options: Parameters<typeof jess>[0], warnings: string[] = []): Promise<Record<string, string>> {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rollup-plugin-jess-')));
    try {
      for (const [name, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
        fs.writeFileSync(path.join(root, name), text);
      }
      const bundle = await rollup.rollup({ input: path.join(root, 'src/main.js'), plugins: [jess(options)], onwarn: warning => warnings.push(warning.message) });
      const { output } = await bundle.generate({ format: 'es', dir: path.join(root, 'dist') });
      return Object.fromEntries(output.flatMap(item => item.type === 'asset' ? [[item.fileName, String(item.source)]] : []));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  it('gives stylesheets that share a base name a file each', async () => {
    const warnings: string[] = [];
    const assets = await assetsOf({
      /* eslint-disable @typescript-eslint/naming-convention -- file names */
      'src/main.js': `import './a/index.less';\nimport './b/index.less';\nimport './index.less';\nimport './b/deep/one.less';\nimport './twin.less';\nimport './twin.jess';\nexport const size = 1;\n`,
      'src/index.less': '.root { top: 0; }',
      'src/a/index.less': '.a { top: 0; }',
      'src/b/index.less': '.b { top: 0; }',
      'src/b/deep/one.less': '.one { top: 0; }',
      'src/twin.less': '.less { top: 0; }',
      'src/twin.jess': '.jess { top: 0; }'
      /* eslint-enable @typescript-eslint/naming-convention */
    }, {}, warnings);
    expect(warnings).toEqual([]);
    expect(Object.fromEntries(Object.entries(assets).map(([name, css]) => [name, /\.(\w+)/.exec(css)?.[1]]))).toEqual({
      /* eslint-disable @typescript-eslint/naming-convention -- file names */
      'index.css': 'root',
      'a/index.css': 'a',
      'b/index.css': 'b',
      'one.css': 'one',
      'twin.less.css': 'less',
      'twin.jess.css': 'jess'
      /* eslint-enable @typescript-eslint/naming-convention */
    });
  });

  it('emits the source map its CSS names, whose sources resolve from it', async () => {
    const files = {
      /* eslint-disable @typescript-eslint/naming-convention -- file names */
      'src/main.js': `import './theme.less';\n`,
      'src/theme.less': `@import './parts/tokens.less';\n.a { color: @ink; }\n`,
      'src/parts/tokens.less': '@ink: #123;\n.t { color: @ink; }\n'
      /* eslint-enable @typescript-eslint/naming-convention */
    };
    const config = { output: { sourceMap: true } };
    const named = await assetsOf(files, { config, cssFileName: () => 'css/app.css' });
    expect(Object.keys(named).sort()).toEqual(['css/app.css', 'css/app.css.map']);
    expect(named['css/app.css']).toMatch(/\/\*# sourceMappingURL=app\.css\.map \*\/$/);
    expect(JSON.parse(named['css/app.css.map']!)).toMatchObject({ version: 3, file: 'app.css', sources: ['../../src/parts/tokens.less', '../../src/theme.less'] });

    const inline = await assetsOf(files, { config: { output: { sourceMap: { sourceMapFileInline: true } } } });
    expect(Object.keys(inline)).toEqual(['theme.css']);
    expect(inline['theme.css']).toContain('sourceMappingURL=data:');

    expect(Object.keys(await assetsOf(files, {}))).toEqual(['theme.css']);
  });

  it('writes a source map where `sourceMapFilename` says, with the sources `sourceMapRootpath` gives', async () => {
    const files = {
      /* eslint-disable @typescript-eslint/naming-convention -- file names */
      'src/main.js': `import './theme.less';\n`,
      'src/theme.less': '.a { top: 0; }\n'
      /* eslint-enable @typescript-eslint/naming-convention */
    };
    const named = await assetsOf(files, { config: { output: { sourceMap: { sourceMapFilename: 'maps/z.map' } } } });
    expect(named['theme.css']).toMatch(/\/\*# sourceMappingURL=maps\/z\.map \*\/$/);
    expect(JSON.parse(named['maps/z.map']!)).toMatchObject({ file: '../theme.css', sources: ['../../src/theme.less'] });

    const rooted = await assetsOf(files, { config: { output: { sourceMap: { sourceMapRootpath: '/root/' } } } });
    expect(JSON.parse(rooted['theme.css.map']!)).toMatchObject({ sources: ['/root/theme.less'] });

    /* The author's own address for the map stays, as does the map's name beside the CSS. */
    const hosted = await assetsOf(files, { config: { output: { sourceMap: { sourceMapURL: 'https://cdn.test/x.map' } } } });
    expect(hosted['theme.css']).toMatch(/sourceMappingURL=https:\/\/cdn\.test\/x\.map \*\/$/);
    expect(Object.keys(hosted).sort()).toEqual(['theme.css', 'theme.css.map']);
  });

  it('names no source map in the CSS a script imports, which has none beside it', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rollup-plugin-jess-'));
    try {
      const input = path.join(directory, 'theme.less');
      fs.writeFileSync(input, '.a { top: 0; }\n');
      for (const emitCss of [true, false]) {
        const bundle = await rollup.rollup({ input, plugins: [jess({ emitCss, config: { output: { sourceMap: true } } })] });
        const { output } = await bundle.generate({ format: 'es' });
        expect(output).toHaveLength(emitCss ? 3 : 1);
        expect(output[0].code).toContain('.a {');
        expect(output[0].code).not.toContain('sourceMappingURL');
      }
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('renders a `.jess` module with Jess syntax through the public compiler integration', async () => {
    const result = await buildFile('./direct.jess');
    const css = result.find(item => item.type === 'asset' && item.fileName === 'direct.css');

    expect(css && css.type === 'asset' ? String(css.source) : '').toContain('color: red');
  });

  /*
   * The compiler never prints the error it throws; the plugin hands it to
   * Rollup, which rejects the build with it. That rejection is the one report:
   * nothing reaches stdout or stderr on the way.
   */
  it.each([
    ['a parse error', '.a {\n  color: red;\n', 'Missing closing brace.'],
    ['an undefined variable', '.a {\n  color: $missing;\n}\n', 'Name not found'],
    ['a module that is a stylesheet', '@-use "./entry.jess";\n', 'is a stylesheet, not a module']
  ])('reports %s once, through the rejected build', async (_name, source, message) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rollup-plugin-jess-'));
    const printed: string[] = [];
    const capture = (chunk: unknown) => {
      printed.push(String(chunk));
      return true;
    };
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(capture);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(capture);
    try {
      const input = path.join(directory, 'entry.jess');
      fs.writeFileSync(input, source);
      const build = rollup.rollup({ input, plugins: [jess()] });
      await expect(build).rejects.toThrow(message);
      expect(String(await build.catch((error: unknown) => error)).split(message)).toHaveLength(2);
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
      fs.rmSync(directory, { recursive: true, force: true });
    }
    expect(printed.join('')).toBe('');
  });

  it('drops a byte order mark from the stylesheet it reads', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rollup-plugin-jess-'));
    try {
      const input = path.join(directory, 'entry.less');
      fs.writeFileSync(input, '\uFEFF.a { color: red; }');
      const bundle = await rollup.rollup({ input, plugins: [jess()] });
      const { output } = await bundle.generate({ format: 'es' });
      const css = output.find(item => item.type === 'asset');
      expect(css?.type === 'asset' ? String(css.source) : '').toMatch(/^\.a \{/);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
