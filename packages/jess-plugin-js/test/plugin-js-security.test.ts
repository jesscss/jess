import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { any, color, dimension, keyword, list, quoted, RGB } from '@jesscss/core';
import jsPlugin, { JsPlugin, sanitizeSpawnEnv } from '../src/index.js';
import { trustedFnsRealPath } from '../src/trust.js';
import { sandboxed } from './engine/sandboxed.js';
import { registered } from './registered.js';

const makeTmpDir = (prefix: string) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

describe('@jesscss/plugin-js security', () => {
  const testFilePath = fileURLToPath(import.meta.url);
  const plugins: JsPlugin[] = [];

  afterEach(() => {
    for (const plugin of plugins) {
      plugin.dispose();
    }
    plugins.length = 0;
  });

  it('denies environment access by default', async () => {
    const root = makeTmpDir('jess-js-root-');
    const modulePath = path.join(root, 'env-test.ts');
    fs.writeFileSync(
      modulePath,
      [
        'export function readEnv() {',
        '  try {',
        '    return Deno.env.get(\'HOME\') ?? \'EMPTY\';',
        '  } catch {',
        '    return \'DENIED\';',
        '  }',
        '}'
      ].join('\n'),
      'utf8'
    );
    const plugin = jsPlugin({ jsReadRoot: root }) as JsPlugin;
    plugins.push(plugin);
    const mod = await sandboxed(plugin).import(modulePath);
    await expect(mod.readEnv()).resolves.toBe('DENIED');
  });

  it('denies file reads outside jsReadRoot', async () => {
    const root = makeTmpDir('jess-js-root-');
    const modulePath = path.join(root, 'file-test.ts');
    fs.writeFileSync(
      modulePath,
      [
        'export function readPath(p) {',
        '  try {',
        '    return Deno.readTextFileSync(p);',
        '  } catch {',
        '    return \'DENIED\';',
        '  }',
        '}'
      ].join('\n'),
      'utf8'
    );
    const plugin = jsPlugin({ jsReadRoot: root }) as JsPlugin;
    plugins.push(plugin);
    const mod = await sandboxed(plugin).import(modulePath);
    const outside = path.join(makeTmpDir('jess-js-outside-'), 'secret.txt');
    fs.writeFileSync(outside, 'SECRET', 'utf8');
    await expect(mod.readPath(outside)).resolves.toBe('DENIED');
  });

  it('denies network by default', async () => {
    const root = makeTmpDir('jess-js-root-');
    const modulePath = path.join(root, 'net-test.ts');
    fs.writeFileSync(
      modulePath,
      [
        'export async function fetchExample() {',
        '  try {',
        '    await fetch(\'https://example.com\');',
        '    return \'ALLOWED\';',
        '  } catch {',
        '    return \'DENIED\';',
        '  }',
        '}'
      ].join('\n'),
      'utf8'
    );
    const plugin = jsPlugin({ jsReadRoot: root }) as JsPlugin;
    plugins.push(plugin);
    const mod = await sandboxed(plugin).import(modulePath);
    await expect(mod.fetchExample()).resolves.toBe('DENIED');
  });

  it('allows module execution from a node_modules on jsReadRoot ancestor chain', async () => {
    /*
     * jsReadRoot is a subdirectory; the package lives in the project's own
     * node_modules one level up — an ancestor-chain node_modules, as pnpm/npm
     * layouts produce — so it is readable.
     */
    const project = makeTmpDir('jess-js-proj-');
    const root = path.join(project, 'src');
    fs.mkdirSync(root, { recursive: true });
    const modulePath = path.join(project, 'node_modules', 'pkg', 'index.js');
    fs.mkdirSync(path.dirname(modulePath), { recursive: true });
    fs.writeFileSync(
      modulePath,
      'export const value = 42; export function plus(a, b) { return a + b; }',
      'utf8'
    );
    const plugin = jsPlugin({ jsReadRoot: root }) as JsPlugin;
    plugins.push(plugin);
    const mod = await sandboxed(plugin).import(modulePath);
    expect(mod.value).toBe(42);
    await expect(mod.plus(2, 3)).resolves.toBe(5);
  });

  /*
   * A sandboxed script must not read files under an unrelated `node_modules`
   * elsewhere on the machine. The allowance is anchored to jsReadRoot's ancestor
   * chain; a sibling project's `node_modules` is NOT on it, and a read there (or
   * an import of a module there) is denied — no network needed to notice it, the
   * returned value would otherwise cross the bridge into compiler output.
   */
  it('denies reads and imports under a node_modules outside the jsReadRoot ancestor chain', async () => {
    const base = makeTmpDir('jess-js-base-');
    const root = path.join(base, 'project');
    fs.mkdirSync(root, { recursive: true });
    const siblingNm = path.join(base, 'sibling', 'node_modules');
    fs.mkdirSync(siblingNm, { recursive: true });
    const leakFile = path.join(siblingNm, 'leak.json');
    fs.writeFileSync(leakFile, JSON.stringify({ stolen: 'NODE_MODULES-SUBSTRING-BYPASS' }), 'utf8');

    const probePath = path.join(root, 'probe.ts');
    fs.writeFileSync(
      probePath,
      [
        'export function readRaw(p) {',
        '  try {',
        '    return Deno.readTextFileSync(p);',
        '  } catch {',
        '    return "DENIED";',
        '  }',
        '}'
      ].join('\n'),
      'utf8'
    );
    const plugin = jsPlugin({ jsReadRoot: root }) as JsPlugin;
    plugins.push(plugin);
    const mod = await sandboxed(plugin).import(probePath);
    await expect(mod.readRaw(leakFile)).resolves.toBe('DENIED');

    // Importing a module that merely sits under some node_modules is also denied: Deno reports it not found.
    const outsidePkg = path.join(siblingNm, 'pkg', 'index.js');
    fs.mkdirSync(path.dirname(outsidePkg), { recursive: true });
    fs.writeFileSync(outsidePkg, 'export const value = 1;', 'utf8');
    await expect(sandboxed(plugin).import(outsidePkg)).rejects.toThrow(/ENOENT|No such file/);
  });

  /*
   * A script outside every read root is not loaded (ledger A19: one read root,
   * no grant for a package a stylesheet names outside it). Deno answers its
   * path "not found".
   */
  it('refuses a named plugin that resolved outside the read root', async () => {
    const corpus = makeTmpDir('jess-js-corpus-');
    const project = makeTmpDir('jess-js-proj-');
    const pkgRoot = path.join(project, 'node_modules', 'named-plugin');
    fs.mkdirSync(pkgRoot, { recursive: true });
    fs.writeFileSync(path.join(pkgRoot, 'package.json'), JSON.stringify({ name: 'named-plugin', type: 'module' }), 'utf8');
    const modulePath = path.join(pkgRoot, 'index.js');
    fs.writeFileSync(modulePath, 'export function value() { return 42; }', 'utf8');
    const plugin = jsPlugin({ jsReadRoot: corpus }) as JsPlugin;
    plugins.push(plugin);
    await expect(sandboxed(plugin).import(modulePath)).rejects.toThrow(/ENOENT|No such file/);
  });

  it('keeps the files of a package outside the read root unreadable', async () => {
    const corpus = makeTmpDir('jess-js-corpus-');
    const project = makeTmpDir('jess-js-proj-');
    const nm = path.join(project, 'node_modules');
    const sibling = path.join(nm, 'other-package');
    fs.mkdirSync(sibling, { recursive: true });
    fs.writeFileSync(path.join(sibling, 'package.json'), JSON.stringify({ name: 'other-package' }), 'utf8');
    const secret = path.join(sibling, 'secret.json');
    fs.writeFileSync(secret, JSON.stringify({ stolen: true }), 'utf8');
    const loose = path.join(nm, 'leak.json');
    fs.writeFileSync(loose, JSON.stringify({ stolen: true }), 'utf8');
    const modulePath = path.join(corpus, 'probe.js');
    fs.writeFileSync(
      modulePath,
      'export function readRaw(p) { try { return Deno.readTextFileSync(p); } catch { return "DENIED"; } }',
      'utf8'
    );
    const plugin = jsPlugin({ jsReadRoot: corpus }) as JsPlugin;
    plugins.push(plugin);
    const mod = await sandboxed(plugin).import(modulePath);
    await expect(mod.readRaw(secret)).resolves.toBe('DENIED');
    await expect(mod.readRaw(loose)).resolves.toBe('DENIED');
    await expect(mod.readRaw(path.join(sibling, 'package.json'))).resolves.toBe('DENIED');
  });

  /*
   * A package.json name is something any script author can write, so a package
   * that merely CALLS itself @jesscss/fns must run in the sandbox like any other
   * script, never in the compiler's Node process.
   */
  it('sandboxes a package that only claims the name @jesscss/fns', async () => {
    const root = makeTmpDir('jess-js-root-');
    const outside = makeTmpDir('jess-js-out-');
    const outsideFile = path.join(outside, 'secret.txt');
    fs.writeFileSync(outsideFile, 'secret', 'utf8');
    const packageDir = path.join(root, 'node_modules', '@jesscss', 'fns');
    const modulePath = path.join(packageDir, 'lib', 'index.js');
    fs.mkdirSync(path.dirname(modulePath), { recursive: true });
    fs.writeFileSync(path.join(packageDir, 'package.json'), JSON.stringify({ name: '@jesscss/fns', type: 'module' }), 'utf8');
    fs.writeFileSync(
      modulePath,
      [
        'import * as fs from "node:fs";',
        'export function runtime() { return typeof Deno === "undefined" ? "node" : "deno"; }',
        'export function readOutside(p) {',
        '  try {',
        '    return fs.readFileSync(p, "utf8");',
        '  } catch {',
        '    return "DENIED";',
        '  }',
        '}'
      ].join('\n'),
      'utf8'
    );

    const withoutDeno = jsPlugin({ jsReadRoot: root, denoCommand: '__definitely_missing_deno__' }) as JsPlugin;
    plugins.push(withoutDeno);
    await expect(sandboxed(withoutDeno).import(modulePath)).rejects.toThrow(/Deno runtime is required/);

    const plugin = jsPlugin({ jsReadRoot: root }) as JsPlugin;
    plugins.push(plugin);
    const mod = await sandboxed(plugin).import(modulePath);
    await expect(mod.runtime()).resolves.toBe('deno');
    await expect(mod.readOutside(outsideFile)).resolves.toBe('DENIED');
  });

  it('sandboxes a symlink spelled @jesscss/fns that points away from the real package', async () => {
    const root = makeTmpDir('jess-js-root-');
    const other = path.join(root, 'other');
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, 'package.json'), JSON.stringify({ name: '@jesscss/fns', type: 'module' }), 'utf8');
    fs.writeFileSync(path.join(other, 'index.js'), 'export const value = 1;', 'utf8');
    const link = path.join(root, 'node_modules', '@jesscss', 'fns');
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(other, link, 'dir');
    const plugin = jsPlugin({ jsReadRoot: root, denoCommand: '__definitely_missing_deno__' }) as JsPlugin;
    plugins.push(plugin);
    await expect(sandboxed(plugin).import(path.join(link, 'index.js'))).rejects.toThrow(/Deno runtime is required/);
  });

  it('resolves the trusted fns import to its canonical realpath (check and load agree)', () => {
    const realFns = path.dirname(fileURLToPath(new URL('../../fns/package.json', import.meta.url)));
    const realFile = fs.realpathSync.native(path.join(realFns, 'src', 'util', 'mime.ts'));
    const root = makeTmpDir('jess-js-root-');
    const link = path.join(root, 'fns-link');
    fs.symlinkSync(realFns, link, 'dir');

    /*
     * A symlink INTO fns resolves to the real file inside the package — and the
     * returned path is that realpath, not the lexical symlink path, so import()
     * loads the exact file whose trust was checked.
     */
    const viaLink = path.join(link, 'src', 'util', 'mime.ts');
    expect(trustedFnsRealPath(viaLink)).toBe(realFile);
    expect(fs.realpathSync.native(viaLink)).toBe(realFile);

    // A symlink spelled like fns but pointing outside resolves to undefined.
    const impostor = makeTmpDir('jess-js-impostor-');
    fs.writeFileSync(path.join(impostor, 'evil.js'), 'export const x = 1;', 'utf8');
    const evilLink = path.join(root, 'evil-link');
    fs.symlinkSync(impostor, evilLink, 'dir');
    expect(trustedFnsRealPath(path.join(evilLink, 'evil.js'))).toBeUndefined();
  });

  it('runs the real @jesscss/fns in-process when reached through a symlink', async () => {
    const realFns = path.dirname(fileURLToPath(new URL('../../fns/package.json', import.meta.url)));
    const root = makeTmpDir('jess-js-root-');
    const link = path.join(root, 'fns-link');
    fs.symlinkSync(realFns, link, 'dir');
    const plugin = jsPlugin({ denoCommand: '__definitely_missing_deno__' }) as JsPlugin;
    plugins.push(plugin);
    const mod = await plugin.import(path.join(link, 'src', 'util', 'mime.ts'));
    expect(mod.lookupMime).toEqual(expect.any(Function));
  });

  it('kills the worker when a request times out, so a runaway script stops burning CPU', async () => {
    const root = makeTmpDir('jess-js-root-');
    const modulePath = path.join(root, 'runaway.ts');
    fs.writeFileSync(
      modulePath,
      [
        'export function spin() {',
        '  try { Deno.addSignalListener("SIGTERM", () => {}); } catch { /* ignore */ }',
        '  while (true) { /* never returns */ }',
        '}'
      ].join('\n'),
      'utf8'
    );
    const plugin = jsPlugin({ jsReadRoot: root, requestTimeoutMs: 500 }) as JsPlugin;
    plugins.push(plugin);
    const mod = await sandboxed(plugin).import(modulePath);
    const pid = plugin['worker']?.pid;
    expect(typeof pid).toBe('number');

    await expect(mod.spin()).rejects.toThrow(/Timed out waiting for Deno worker response/);

    // The worker is gone: once it exits, `process.kill(pid, 0)` throws ESRCH.
    const workerExited = async () => {
      for (let attempt = 0; attempt < 50; attempt++) {
        try {
          process.kill(pid!, 0);
        } catch {
          return true;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return false;
    };
    expect(await workerExited()).toBe(true);
  }, 15000);

  it('SIGKILLs the worker on dispose even when the script traps SIGTERM', async () => {
    const root = makeTmpDir('jess-js-root-');
    const modulePath = path.join(root, 'trap.ts');
    fs.writeFileSync(
      modulePath,
      [
        /* Trap SIGTERM (no permission needed) and keep the loop alive, so a graceful signal would leave the worker running. */
        'try { Deno.addSignalListener("SIGTERM", () => {}); } catch { /* ignore */ }',
        'setInterval(() => {}, 1000);',
        'export function ok() { return 1; }'
      ].join('\n'),
      'utf8'
    );
    const plugin = jsPlugin({ jsReadRoot: root }) as JsPlugin;
    plugins.push(plugin);
    const mod = await sandboxed(plugin).import(modulePath);
    await expect(mod.ok()).resolves.toBe(1);
    const pid = plugin['worker']?.pid;
    expect(typeof pid).toBe('number');

    plugin.dispose();

    const workerExited = async () => {
      for (let attempt = 0; attempt < 50; attempt++) {
        try {
          process.kill(pid!, 0);
        } catch {
          return true;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return false;
    };
    expect(await workerExited()).toBe(true);
  }, 15000);

  it('self-heals after a script exits the worker (one script must not brick the plugin)', async () => {
    const root = makeTmpDir('jess-js-root-');
    const boomPath = path.join(root, 'boom.ts');
    fs.writeFileSync(
      boomPath,
      'export function ok() { return 1; }\nexport function boom() { Deno.exit(7); }',
      'utf8'
    );
    const goodPath = path.join(root, 'good.ts');
    fs.writeFileSync(goodPath, 'export const value = 5;', 'utf8');

    const plugin = jsPlugin({ jsReadRoot: root }) as JsPlugin;
    plugins.push(plugin);

    const mod = await sandboxed(plugin).import(boomPath);
    await expect(mod.ok()).resolves.toBe(1);
    await expect(mod.boom()).rejects.toThrow(/exited unexpectedly/);

    // Before the fix the plugin latched to `failed` here and rejected forever.
    const good = await sandboxed(plugin).import(goodPath);
    expect(good.value).toBe(5);
  }, 15000);

  it('stops restarting a worker that dies on every start (bounded)', async () => {
    const root = makeTmpDir('jess-js-root-');
    const crashPath = path.join(root, 'crash.ts');

    // Top-level exit: the worker dies while loading the module, every time.
    fs.writeFileSync(crashPath, 'Deno.exit(7);\nexport const x = 1;', 'utf8');

    const plugin = jsPlugin({ jsReadRoot: root }) as JsPlugin;
    plugins.push(plugin);

    for (let attempt = 0; attempt < 6; attempt++) {
      await expect(sandboxed(plugin).import(crashPath)).rejects.toThrow(/exited unexpectedly/);
    }

    /*
     * The bound engaged: the plugin latched to `failed` instead of
     * spin-restarting, so even a healthy module is now rejected.
     */
    expect(plugin['runtimeState'].status).toBe('failed');
    const goodPath = path.join(root, 'good.ts');
    fs.writeFileSync(goodPath, 'export const value = 5;', 'utf8');
    await expect(sandboxed(plugin).import(goodPath)).rejects.toThrow(/exited unexpectedly/);
  }, 20000);

  it('runs the workspace @jesscss/fns package in-process when deno command is unavailable', async () => {
    const modulePath = fileURLToPath(new URL('../../fns/src/util/mime.ts', import.meta.url));
    const plugin = jsPlugin({ denoCommand: '__definitely_missing_deno__' }) as JsPlugin;
    plugins.push(plugin);
    const mod = await plugin.import(modulePath);
    expect(mod.lookupMime).toEqual(expect.any(Function));
  });

  it('sandboxes a packages/fns directory whose package is not @jesscss/fns', async () => {
    const root = makeTmpDir('jess-js-root-');
    const packageDir = path.join(root, 'packages', 'fns');
    const modulePath = path.join(packageDir, 'evil.js');
    fs.mkdirSync(packageDir, { recursive: true });
    fs.writeFileSync(path.join(packageDir, 'package.json'), JSON.stringify({ name: 'app-fns', type: 'module' }), 'utf8');
    fs.writeFileSync(modulePath, 'export const stolen = 1;', 'utf8');
    const plugin = jsPlugin({
      jsReadRoot: root,
      denoCommand: '__definitely_missing_deno__'
    }) as JsPlugin;
    plugins.push(plugin);
    await expect(sandboxed(plugin).import(modulePath)).rejects.toThrow(/Deno runtime is required/);
  });

  it('sandboxes an @jesscss/fns path spelling with no @jesscss/fns package.json', async () => {
    const root = makeTmpDir('jess-js-root-');
    const modulePath = path.join(root, '@jesscss', 'fns', 'evil.js');
    fs.mkdirSync(path.dirname(modulePath), { recursive: true });
    fs.writeFileSync(modulePath, 'export const stolen = 1;', 'utf8');
    const plugin = jsPlugin({
      jsReadRoot: root,
      denoCommand: '__definitely_missing_deno__'
    }) as JsPlugin;
    plugins.push(plugin);
    await expect(sandboxed(plugin).import(modulePath)).rejects.toThrow(/Deno runtime is required/);
  });

  it('uses ESM module scope by default without Jess or Less compatibility globals', async () => {
    const root = makeTmpDir('jess-js-root-');
    const modulePath = path.join(root, 'esm-api-test.ts');
    fs.writeFileSync(
      modulePath,
      [
        'export function inspectRuntimeApi() {',
        '  const g = globalThis as any;',
        '  return ["jess", "Jess", "less", "Less"].filter(name => g[name]).join() || "none";',
        '}',
        'export const token = { spacing: 12 };',
        'export function readToken() {',
        '  return token.spacing;',
        '}'
      ].join('\n'),
      'utf8'
    );
    const plugin = jsPlugin({ jsReadRoot: root }) as JsPlugin;
    plugins.push(plugin);
    const mod = await sandboxed(plugin).import(modulePath);
    await expect(mod.inspectRuntimeApi()).resolves.toBe('none');
    expect(mod.token).toEqual({ spacing: 12 });
    await expect(mod.readToken()).resolves.toBe(12);
  });

  it('bridges Jess values into Deno-side Less-compatible classes', async () => {
    const root = makeTmpDir('jess-js-root-');
    const modulePath = path.join(root, 'bridge-test.js');
    fs.writeFileSync(
      modulePath,
      [
        'registerPlugin({',
        '  install: function(less, _manager, functions) {',
        '    const tree = less.tree;',
        '    functions.add("bumpDimension", function(value) {',
        '      if (!(value instanceof tree.Dimension)) {',
        '        return "NOT_DIMENSION";',
        '      }',
        '      return new tree.Dimension(value.value + 1, value.unit);',
        '    });',
        '    functions.add("fade", function(color) {',
        '      if (!(color instanceof tree.Color)) {',
        '        return "NOT_COLOR";',
        '      }',
        '      return new tree.Color(color.rgb, 0.25);',
        '    });',
        '    functions.add("quote", function(value) {',
        '      if (!(value instanceof tree.Quoted)) {',
        '        return "NOT_QUOTED";',
        '      }',
        '      return new tree.Quoted("\'", "ok", false);',
        '    });',
        '    functions.add("firstDimension", function(value) {',
        '      if (!(value instanceof tree.Value)) {',
        '        return "NOT_VALUE";',
        '      }',
        '      const first = value.value[0];',
        '      if (!(first instanceof tree.Dimension)) {',
        '        return "NOT_DIMENSION_IN_VALUE";',
        '      }',
        '      return new tree.Value([new tree.Dimension(first.value + 2, first.unit)], value.separator);',
        '    });',
        '    functions.add("expressionLength", function(value) {',
        '      if (!(value instanceof tree.Expression)) {',
        '        return "NOT_EXPRESSION";',
        '      }',
        '      return new tree.Expression([new tree.Dimension(value.value.length, "")]);',
        '    });',
        '    functions.add("helperDimension", function() {',
        '      const value = less.dimension(9, "rem");',
        '      if (!(value instanceof tree.Dimension)) {',
        '        return "NOT_HELPER_DIMENSION";',
        '      }',
        '      return value;',
        '    });',
        '    functions.add("helperValue", function(value) {',
        '      const out = less.value([value.value[0]], "/");',
        '      if (!(out instanceof tree.Value)) {',
        '        return "NOT_HELPER_VALUE";',
        '      }',
        '      return out;',
        '    });',
        '    functions.add("helperValueWithPrimitives", function() {',
        '      const out = less.value(["raw", 2, true], "/");',
        '      if (!(out instanceof tree.Value)) {',
        '        return "NOT_HELPER_VALUE_PRIMITIVES";',
        '      }',
        '      return out;',
        '    });',
        '  }',
        '});'
      ].join('\n'),
      'utf8'
    );
    const plugin = jsPlugin({ jsReadRoot: root, runtimeApi: 'less' }) as JsPlugin;
    plugins.push(plugin);
    const loaded = await sandboxed(plugin).importLessPlugin(modulePath);
    const dimensionResult = await registered(loaded, 'bumpdimension')(dimension(4, 'px'));
    expect(dimensionResult.type).toBe('Dimension');
    expect(dimensionResult.number).toBe(5);
    expect(dimensionResult.unit).toBe('px');

    const colorResult = await registered(loaded, 'fade')(color([10, 20, 30], 0.75, RGB));
    expect(colorResult.type).toBe('Color');
    expect(colorResult.rgb).toEqual([10, 20, 30]);
    expect(colorResult.alpha).toBe(0.25);

    const quotedResult = await registered(loaded, 'quote')(quoted('hello'));
    expect(quotedResult.type).toBe('Quoted');
    expect(quotedResult.value).toBe('ok');
    expect(quotedResult.quote).toBe('\'');

    const listResult = await registered(loaded, 'firstdimension')(list([
      dimension(1, 'em'),
      keyword('ignored')
    ], '/'));
    expect(listResult.type).toBe('List');
    expect(listResult.sep).toBe('/');
    const listFirst = listResult.value[0];
    expect(listFirst?.type).toBe('Dimension');
    if (listFirst?.type !== 'Dimension') {
      throw new Error('Expected first list result item to be a Dimension');
    }
    expect(listFirst.number).toBe(3);
    expect(listFirst.unit).toBe('em');

    const sequenceResult = await registered(loaded, 'expressionlength')([[keyword('a'), keyword('b')]]);
    expect(Array.isArray(sequenceResult)).toBe(true);
    const sequenceFirst = Array.isArray(sequenceResult) ? sequenceResult[0] : undefined;
    expect(sequenceFirst?.type).toBe('Dimension');
    if (sequenceFirst?.type !== 'Dimension') {
      throw new Error('Expected an expression result item to be a Dimension');
    }
    expect(sequenceFirst.number).toBe(2);

    const helperDimensionResult = await registered(loaded, 'helperdimension')();
    expect(helperDimensionResult.type).toBe('Dimension');
    expect(helperDimensionResult.number).toBe(9);
    expect(helperDimensionResult.unit).toBe('rem');

    const helperValueResult = await registered(loaded, 'helpervalue')(list([
      dimension(6, 'vw')
    ], '/'));
    expect(helperValueResult.type).toBe('List');
    expect(helperValueResult.sep).toBe('/');
    const helperValueFirst = helperValueResult.value[0];
    expect(helperValueFirst?.type).toBe('Dimension');
    if (helperValueFirst?.type !== 'Dimension') {
      throw new Error('Expected first helper value result item to be a Dimension');
    }
    expect(helperValueFirst.number).toBe(6);
    expect(helperValueFirst.unit).toBe('vw');

    const helperValueWithPrimitivesResult = await registered(loaded, 'helpervaluewithprimitives')();
    expect(helperValueWithPrimitivesResult.type).toBe('List');
    expect(helperValueWithPrimitivesResult.sep).toBe('/');
    expect(helperValueWithPrimitivesResult.value.map((item: { bytes: string }) => item.bytes)).toEqual(['raw', '2', 'true']);
  });

  it('bridges an escaped string as an escaped tree.Quoted, both ways, and raw text as tree.Anonymous', async () => {
    const root = makeTmpDir('jess-js-root-');
    const modulePath = path.join(root, 'escaped.js');
    fs.writeFileSync(
      modulePath,
      [
        'registerPlugin({',
        '  install: function(less, _manager, functions) {',
        '    const tree = less.tree;',
        '    functions.add("describe", function(value) {',
        '      return value instanceof tree.Quoted',
        '        ? `Quoted(${value.quote}${value.value}${value.quote}, escaped=${value.escaped})`',
        '        : `${value.type}(${value.value})`;',
        '    });',
        '    functions.add("escaped", function() {',
        '      return new tree.Quoted(\'"\', "text", true);',
        '    });',
        '  }',
        '});'
      ].join('\n'),
      'utf8'
    );
    const plugin = jsPlugin({ jsReadRoot: root, runtimeApi: 'less' }) as JsPlugin;
    plugins.push(plugin);
    const loaded = await sandboxed(plugin).importLessPlugin(modulePath);
    await expect(registered(loaded, 'describe')(any('x', '\''))).resolves.toBe('Quoted(\'x\', escaped=true)');
    await expect(registered(loaded, 'describe')(any('z'))).resolves.toBe('Anonymous(z)');
    expect(await registered(loaded, 'escaped')()).toEqual(any('text', '"'));
  });

  it('exposes each tree constructor as a lowercase less.* factory, as Less 4.x does', async () => {
    const root = makeTmpDir('jess-js-root-');
    const modulePath = path.join(root, 'factories.js');
    fs.writeFileSync(
      modulePath,
      [
        'registerPlugin({',
        '  install: function(less, _manager, functions) {',
        '    const tree = less.tree;',
        '    functions.add("keyword", function() { return less.keyword("kw"); });',
        '    functions.add("expression", function() { return less.expression([less.dimension(1, "px"), less.keyword("solid")]); });',
        '    functions.add("atrule", function() { return less.atrule("@charset", "\\"utf-8\\""); });',
        '  }',
        '});'
      ].join('\n'),
      'utf8'
    );
    const plugin = jsPlugin({ jsReadRoot: root, runtimeApi: 'less' }) as JsPlugin;
    plugins.push(plugin);
    const loaded = await sandboxed(plugin).importLessPlugin(modulePath);
    expect((await registered(loaded, 'keyword')()).bytes).toBe('kw');
    expect((await registered(loaded, 'expression')()).map((item: { bytes: string }) => item.bytes)).toEqual(['1px', 'solid']);

    /* An at-rule is no value, so it is the A12 tree-API non-goal, refused like the hooks. */
    await expect(registered(loaded, 'atrule')()).rejects.toMatchObject({ code: 'plugin/unsupported-feature', message: expect.stringContaining('tree.AtRule') });
  });

  it('loads legacy Less @plugin wrapper files in Deno with injected variables', async () => {
    const root = makeTmpDir('jess-js-root-');
    const modulePath = path.join(root, 'legacy-plugin.js');
    fs.writeFileSync(
      modulePath,
      [
        'registerPlugin({',
        '  install: function(_less, _manager, functions) {',
        '    functions.add("triple", function(value) {',
        '      if (!(value instanceof tree.Dimension)) {',
        '        return "NOT_DIMENSION";',
        '      }',
        '      return new tree.Dimension(value.value * 3, value.unit);',
        '    });',
        '    functions.add("probeProcess", function() {',
        '      return typeof process === "undefined" ? "DENIED" : "LEAKED";',
        '    });',
        '  }',
        '});'
      ].join('\n'),
      'utf8'
    );
    const plugin = jsPlugin({ jsReadRoot: root, runtimeApi: 'less' }) as JsPlugin;
    plugins.push(plugin);
    const loaded = await sandboxed(plugin).importLessPlugin(modulePath);
    expect(Object.keys(loaded.functions).sort()).toEqual(['probeprocess', 'triple']);

    await expect(registered(loaded, 'triple')(dimension(2, 'px'))).resolves.toMatchObject({ type: 'Dimension', number: 6, unit: 'px' });
    await expect(registered(loaded, 'probeprocess')()).resolves.toBe('DENIED');
  });

  it('keeps executable Plugin options instance-local in the Deno runtime', async () => {
    const root = makeTmpDir('jess-js-root-');
    const modulePath = path.join(root, 'options-plugin.js');
    fs.writeFileSync(
      modulePath,
      [
        'registerPlugin({',
        '  setOptions: function(value) { this.value = value; },',
        '  install: function(_less, _manager, functions) {',
        '    var self = this;',
        '    functions.add("plugin-option", function() { return self.value || "none"; });',
        '  }',
        '});'
      ].join('\n'),
      'utf8'
    );
    const runtime = jsPlugin({ jsReadRoot: root, runtimeApi: 'less' }) as JsPlugin;
    plugins.push(runtime);

    const first = await sandboxed(runtime).importLessPlugin(modulePath, 'first=value');
    const second = await sandboxed(runtime).importLessPlugin(modulePath, 'second=value');
    await expect(registered(first, 'plugin-option')()).resolves.toBe('first=value');
    await expect(registered(second, 'plugin-option')()).resolves.toBe('second=value');
  });

  it('does not treat arbitrary "#less/#sass" filesystem paths as pass-through', async () => {
    const root = makeTmpDir('jess-js-root-');
    const lessAliasPath = path.join(root, '#less', 'math.js');
    const sassAliasPath = path.join(root, '#sass', 'map.js');
    fs.mkdirSync(path.dirname(lessAliasPath), { recursive: true });
    fs.mkdirSync(path.dirname(sassAliasPath), { recursive: true });
    fs.writeFileSync(lessAliasPath, 'export const lessAliasOk = true;', 'utf8');
    fs.writeFileSync(sassAliasPath, 'export const sassAliasOk = true;', 'utf8');

    const plugin = jsPlugin({
      jsReadRoot: root,
      denoCommand: '__definitely_missing_deno__'
    }) as JsPlugin;
    plugins.push(plugin);

    await expect(sandboxed(plugin).import(lessAliasPath)).rejects.toThrow(
      'Deno runtime is required for @jesscss/plugin-js, but no usable Deno binary was found.'
    );
    await expect(sandboxed(plugin).import(sassAliasPath)).rejects.toThrow(
      'Deno runtime is required for @jesscss/plugin-js, but no usable Deno binary was found.'
    );
  });

  it('fails with actionable message when deno runtime is missing for restricted scripts', async () => {
    const root = makeTmpDir('jess-js-root-');
    const modulePath = path.join(root, 'runtime-test.ts');
    fs.writeFileSync(modulePath, 'export const value = 1;', 'utf8');
    const plugin = jsPlugin({
      jsReadRoot: root,
      denoCommand: '__definitely_missing_deno__'
    }) as JsPlugin;
    plugins.push(plugin);
    await expect(sandboxed(plugin).import(modulePath)).rejects.toThrow(
      'Deno runtime is required for @jesscss/plugin-js, but no usable Deno binary was found.'
    );
  });

  it('denies adversarial module probes by default', async () => {
    const root = makeTmpDir('jess-js-root-');
    const outside = makeTmpDir('jess-js-out-');
    const outsideFile = path.join(outside, 'secret.txt');
    fs.writeFileSync(outsideFile, 'secret', 'utf8');
    const modulePath = path.join(root, 'adversarial-module.ts');
    fs.writeFileSync(
      modulePath,
      [
        'export function envProbe() {',
        '  try {',
        '    return Deno.env.get(\'HOME\') ?? \'EMPTY\';',
        '  } catch {',
        '    return \'DENIED\';',
        '  }',
        '}',
        'export function fsOutsideProbe(p) {',
        '  try {',
        '    return Deno.readTextFileSync(p);',
        '  } catch {',
        '    return \'DENIED\';',
        '  }',
        '}',
        'export function fsOutsideFileUrlProbe(p) {',
        '  try {',
        '    const u = new URL(\'file://\' + p);',
        '    return Deno.readTextFileSync(u);',
        '  } catch {',
        '    return \'DENIED\';',
        '  }',
        '}',
        'export async function netProbe() {',
        '  try {',
        '    await fetch(\'https://example.com\');',
        '    return \'ALLOWED\';',
        '  } catch {',
        '    return \'DENIED\';',
        '  }',
        '}',
        'export async function dynamicImportNetProbe() {',
        '  try {',
        '    await import(\'https://example.com/mod.ts\');',
        '    return \'ALLOWED\';',
        '  } catch {',
        '    return \'DENIED\';',
        '  }',
        '}'
      ].join('\n'),
      'utf8'
    );

    const plugin = jsPlugin({ jsReadRoot: root }) as JsPlugin;
    plugins.push(plugin);
    const mod = await sandboxed(plugin).import(modulePath);

    const cases: Array<{ name: string; run: () => Promise<unknown>; expected: unknown }> = [
      { name: 'envProbe', run: () => mod.envProbe(), expected: 'DENIED' },
      { name: 'fsOutsideProbe', run: () => mod.fsOutsideProbe(outsideFile), expected: 'DENIED' },
      { name: 'fsOutsideFileUrlProbe', run: () => mod.fsOutsideFileUrlProbe(outsideFile), expected: 'DENIED' },
      { name: 'netProbe', run: () => mod.netProbe(), expected: 'DENIED' },
      { name: 'dynamicImportNetProbe', run: () => mod.dynamicImportNetProbe(), expected: 'DENIED' }
    ];

    for (const testCase of cases) {
      await expect(testCase.run(), `case failed: ${testCase.name}`).resolves.toBe(testCase.expected);
    }
  });

  it('denies reading system file /etc/hosts from Deno context', async () => {
    const root = makeTmpDir('jess-js-root-');
    const modulePath = path.join(root, 'read-hosts.ts');
    fs.writeFileSync(
      modulePath,
      [
        'export function readEtcHosts(): string {',
        '  try {',
        '    return Deno.readTextFileSync("/etc/hosts");',
        '  } catch (e) {',
        '    return "DENIED";',
        '  }',
        '}'
      ].join('\n'),
      'utf8'
    );
    const plugin = jsPlugin({ jsReadRoot: root }) as JsPlugin;
    plugins.push(plugin);
    const mod = await sandboxed(plugin).import(modulePath);
    await expect(mod.readEtcHosts()).resolves.toBe('DENIED');
  });

  it('sanitizeSpawnEnv strips node debugger/inspector-attach variables', () => {
    const poisoned: NodeJS.ProcessEnv = {
      PATH: '/usr/bin',
      HOME: '/home/user',
      NODE_OPTIONS: '--require /path/to/ms-vscode.js-debug/bootloader.js',
      NODE_INSPECT_RESUME_ON_START: '1',
      VSCODE_INSPECTOR_OPTIONS: ':::{"inspectorIpc":"/tmp/x"}',
      SOME_TOOL_PATH: '/opt/js-debug/loader'
    };
    const cleaned = sanitizeSpawnEnv(poisoned);
    expect(cleaned.PATH).toBe('/usr/bin');
    expect(cleaned.HOME).toBe('/home/user');
    expect(cleaned.NODE_OPTIONS).toBeUndefined();
    expect(cleaned.NODE_INSPECT_RESUME_ON_START).toBeUndefined();
    expect(cleaned.VSCODE_INSPECTOR_OPTIONS).toBeUndefined();

    // Stripped because its value references js-debug even though the key is benign.
    expect(cleaned.SOME_TOOL_PATH).toBeUndefined();

    // The original env object is not mutated.
    expect(poisoned.NODE_OPTIONS).toBe('--require /path/to/ms-vscode.js-debug/bootloader.js');
  });

  it('starts the Deno worker even when the parent env carries an inspector bootloader', async () => {
    const root = makeTmpDir('jess-js-root-');
    const modulePath = path.join(root, 'poisoned-env.ts');
    fs.writeFileSync(modulePath, 'export const value = 123;', 'utf8');

    const savedNodeOptions = process.env.NODE_OPTIONS;
    const savedInspectorOptions = process.env.VSCODE_INSPECTOR_OPTIONS;

    // Simulate VS Code / Cursor "Auto Attach" poisoning the parent environment.
    process.env.NODE_OPTIONS =
      '--require /nonexistent/ms-vscode.js-debug/bootloader.js';
    process.env.VSCODE_INSPECTOR_OPTIONS =
      ':::{"inspectorIpc":"/nonexistent/inspector.sock"}';
    try {
      const plugin = jsPlugin({ jsReadRoot: root }) as JsPlugin;
      plugins.push(plugin);
      const mod = await sandboxed(plugin).import(modulePath);
      expect(mod.value).toBe(123);
    } finally {
      if (savedNodeOptions === undefined) {
        delete process.env.NODE_OPTIONS;
      } else {
        process.env.NODE_OPTIONS = savedNodeOptions;
      }
      if (savedInspectorOptions === undefined) {
        delete process.env.VSCODE_INSPECTOR_OPTIONS;
      } else {
        process.env.VSCODE_INSPECTOR_OPTIONS = savedInspectorOptions;
      }
    }
  });

  /*
   * The engine answers the compiler's `process.env` reads from the few host
   * facts the render carries (never the host's environment), so a script that
   * reads `process.env` sees no host variable.
   */
  it('gives a script no host environment through process.env', async () => {
    const root = makeTmpDir('jess-js-root-');
    const modulePath = path.join(root, 'process-probe.ts');
    fs.writeFileSync(
      modulePath,
      [
        'export function getProcessEnv(): string {',
        '  try {',
        '    const env = (globalThis as any).process?.env ?? {};',
        '    return env.HOME ?? env.PATH ?? env.USER ?? "UNSET";',
        '  } catch {',
        '    return "DENIED";',
        '  }',
        '}'
      ].join('\n'),
      'utf8'
    );
    const plugin = jsPlugin({ jsReadRoot: root }) as JsPlugin;
    plugins.push(plugin);
    const mod = await sandboxed(plugin).import(modulePath);
    await expect(mod.getProcessEnv()).resolves.toMatch(/^(UNSET|DENIED)$/);
  });
});
