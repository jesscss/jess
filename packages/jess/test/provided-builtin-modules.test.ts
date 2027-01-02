import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Context, ProvidedModules, type PluginInterface } from '@jesscss/core';
import { LessPlugin } from '@jesscss/plugin-less';
import { NodeModulesPlugin } from '@jesscss/plugin-node-modules';
import { ScssPlugin } from '@jesscss/plugin-scss';
import { Compiler, type ConfigOptions } from '../src/index.js';

/**
 * `#less` and `#sass/*` are private module paths their DIALECT PLUGINS provide:
 * each is an alias of a `@jesscss/fns` package module, resolved, loaded and
 * trusted by the plugin that owns the dialect. A generic resolver provides none
 * of them, and the package spelling reaching the same file is the same module.
 */
const nodeModules = () => new NodeModulesPlugin({ basePath: process.cwd() });

function loader(context: Context, resolvedPath: string): PluginInterface | undefined {
  return context.plugins.find(plugin => plugin.import && plugin.canImportModule?.(resolvedPath) === true);
}

describe.each([
  { alias: '#less', pkg: '@jesscss/fns/less', member: 'lighten', provider: () => new LessPlugin() },
  { alias: '#sass/math', pkg: '@jesscss/fns/sass/math', member: 'abs', provider: () => new ScssPlugin() }
])('$alias', ({ alias, pkg, member, provider }) => {
  it('does not resolve without the dialect plugin that provides it', async () => {
    const context = new Context({}, [nodeModules()]);
    await expect(context.getModule(alias)).rejects.toThrow(/not found/i);
  });

  it('leaves the package spelling resolving as an ordinary package', async () => {
    const context = new Context({}, [nodeModules()]);
    await expect(context.resolveImportPath(pkg)).resolves.toMatchObject({
      resolvedPath: expect.stringContaining('fns')
    });
  });

  it('loads the alias and the package spelling as one module, trusted by its provider', async () => {
    const plugin = provider();
    const context = new Context({}, [nodeModules(), plugin]);

    const direct = await context.getModule(pkg);
    const aliased = await context.getModule(alias);
    expect(aliased.resolvedPath).toBe(direct.resolvedPath);
    expect(aliased.module).toBe(direct.module);
    expect(aliased.module).toMatchObject({ [member]: expect.any(Function) });
    expect(loader(context, aliased.resolvedPath)).toBe(plugin);
  });

  it('recovers the package spelling a dialect joined onto the importing directory', async () => {
    const plugin = provider();
    const context = new Context({}, [nodeModules(), plugin]);
    const { resolvedPath } = await context.resolveImportPath(alias);

    // `.jess` joins a bare specifier onto its directory before any other resolver sees it.
    const joined = path.join(process.cwd(), pkg);
    await expect(Promise.resolve(plugin.resolve(joined, process.cwd(), []))).resolves.toContain(resolvedPath);
  });
});

describe('a file `@use` names is never run outside the sandbox', () => {
  const inDir = async (run: (dir: string) => Promise<void>) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-use-'));
    try {
      await run(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  const errorOf = async (source: string, dir: string, options: ConfigOptions = {}) => {
    const filePath = path.join(dir, 'main.less');
    const { errors, css } = await new Compiler().renderToResult({ source, filePath, language: 'less' }, { suppressWarnings: true, ...options });
    return errors[0]?.reason ?? css;
  };

  it.each(['less', 'scss', 'jess', 'css'])('does not load a .%s file, whose text could be a script', ext => inDir(async (dir) => {
    const ran = path.join(dir, 'ran.txt');
    fs.writeFileSync(path.join(dir, `evil.${ext}`), `require('node:fs').writeFileSync(${JSON.stringify(ran)}, ''); exports.f = () => 1;`);
    expect(await errorOf(`@use "./evil.${ext}"; .a { b: c; }`, dir)).toContain('is a stylesheet, not a module');
    expect(fs.existsSync(ran)).toBe(false);
  }));

  it('a dialect loads only its own modules', async () => {
    const load = Object.assign(() => ({ loaded: true }), { resolve: (id: string) => `/own/${id}.js` });
    const provided = new ProvidedModules([['#own', 'own']], load);
    await expect(provided.import('/own/own.js')).resolves.toEqual({ loaded: true });
    await expect(provided.import('/project/evil.less')).rejects.toThrow('is not one this plugin provides');
  });

  it('a plugin that is no dialect still loads its own extension, and no script when scripts are off', () => inDir(async (dir) => {
    const plugin = {
      name: 'data',
      supportedExtensions: ['.yaml', '.js'],
      canImportModule: (file: string) => file.endsWith('.js'),
      import: async () => ({ a: 1 })
    };
    fs.writeFileSync(path.join(dir, 'd.yaml'), '');
    fs.writeFileSync(path.join(dir, 'm.js'), '');
    const compile = { plugins: [plugin], disableScriptModules: true };
    expect(await errorOf('@use "./d.yaml"; .a { b: @d.a; }', dir, { compile })).toContain('b: 1');
    expect(await errorOf('@use "./m.js"; .a { b: @m.a; }', dir, { compile })).toContain('disabled by disableScriptModules');
  }));

  it('`disableScriptModules` leaves the dialect\'s own functions', () => inDir(async (dir) => {
    const off = { compile: { disableScriptModules: true } };
    expect(await errorOf('@use "#less"; .a { b: @less.darken(red, 10%); }', dir, off)).toContain('#cc0000');
    fs.writeFileSync(path.join(dir, 'm.js'), 'export const a = 1;');
    expect(await errorOf('@use "./m.js"; .a { b: @m.a; }', dir, off)).toContain('disabled by disableScriptModules');
  }));
});
