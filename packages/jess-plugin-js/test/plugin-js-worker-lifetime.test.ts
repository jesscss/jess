import { afterEach, describe, expect, it } from 'vitest';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { probe, sandboxed } from './engine/sandboxed.js';
import { denoRunArgs, engineCode, readSetFor } from '../src/engine.js';
import jsPlugin, { type JsPlugin } from '../src/index.js';

const workerPath = fileURLToPath(new URL('../src/runtime-worker.ts', import.meta.url));
const denoPath = path.join(
  path.dirname(createRequire(import.meta.url).resolve('deno/package.json')),
  process.platform === 'win32' ? 'deno.exe' : 'deno'
);

const writeModule = (source: string): string => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-js-lifetime-'));
  const modulePath = path.join(root, 'plugin.ts');
  fs.writeFileSync(modulePath, source, 'utf8');
  return modulePath;
};

const exited = (child: ChildProcessWithoutNullStreams, ms: number): Promise<boolean> =>
  new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve(true);
      return;
    }
    const timer = setTimeout(() => resolve(false), ms);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });

/* The runtime's own imports (the compiler's values) resolve from the workspace. */
const workspaceRoot = path.resolve(path.dirname(workerPath), '../../..');

/**
 * The worker as a host runs it, reading request lines from stdin. Closing stdin
 * is what the worker sees when its host dies, however it dies: the pipe's
 * other end closes with the host process.
 */
const startWorker = async (modulePath: string) => {
  const child = spawn(
    denoPath,
    ['run', '--no-prompt', `--allow-read=${path.dirname(modulePath)},${workspaceRoot}`, workerPath, '--runtime-api=module'],
    { stdio: ['pipe', 'pipe', 'pipe'] }
  );
  const lines: Array<{ id?: number; type?: string }> = [];
  const waiters: Array<() => void> = [];
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    for (let idx = buffer.indexOf('\n'); idx >= 0; idx = buffer.indexOf('\n')) {
      lines.push(JSON.parse(buffer.slice(0, idx)) as { id?: number; type?: string });
      buffer = buffer.slice(idx + 1);
      waiters.splice(0).forEach(wake => wake());
    }
  });
  const reply = async (match: (line: { id?: number; type?: string }) => boolean) => {
    while (!lines.some(match)) {
      await new Promise<void>(resolve => waiters.push(resolve));
    }
  };
  await reply(line => line.type === 'ready');
  const send = (request: object) => child.stdin.write(`${JSON.stringify(request)}\n`);
  return { child, send, reply };
};

describe('@jesscss/plugin-js worker lifetime', () => {
  const children: ChildProcessWithoutNullStreams[] = [];
  const plugins: JsPlugin[] = [];

  afterEach(() => {
    for (const child of children.splice(0)) {
      child.kill('SIGKILL');
    }
    for (const plugin of plugins.splice(0)) {
      plugin.dispose();
    }
  });

  it('exits when its host goes away while a plugin call is still running', async () => {
    const modulePath = writeModule('export function spin() { for (;;) {} }');
    const worker = await startWorker(modulePath);
    children.push(worker.child);
    worker.send({ id: 1, type: 'load', modulePath });
    await worker.reply(line => line.id === 1);
    worker.send({ id: 2, type: 'invoke', modulePath, exportName: 'spin', args: [] });
    await new Promise(resolve => setTimeout(resolve, 100));

    expect(worker.child.exitCode).toBe(null);
    worker.child.stdin.end();
    expect(await exited(worker.child, 3000)).toBe(true);
  });

  it('exits when its host goes away, even when a plugin left a timer and a signal listener', async () => {
    const modulePath = writeModule([
      'export function linger() {',
      '  setInterval(() => {}, 1000);',
      '  Deno.addSignalListener(\'SIGTERM\', () => {});',
      '  return 1;',
      '}'
    ].join('\n'));
    const worker = await startWorker(modulePath);
    children.push(worker.child);
    worker.send({ id: 1, type: 'load', modulePath });
    await worker.reply(line => line.id === 1);
    worker.send({ id: 2, type: 'invoke', modulePath, exportName: 'linger', args: [] });
    await worker.reply(line => line.id === 2);

    expect(worker.child.exitCode).toBe(null);
    worker.child.stdin.end();
    expect(await exited(worker.child, 3000)).toBe(true);
  });

  it.each(['Deno.exit(0)', 'close()'])('fails the call at once when a plugin calls %s', async (call) => {
    const modulePath = writeModule(`export function quit() { ${call}; }`);
    const plugin = jsPlugin({ jsReadRoot: path.dirname(modulePath) }) as JsPlugin;
    plugins.push(plugin);
    const mod = await sandboxed(plugin).import(modulePath);
    const started = Date.now();
    await expect(mod.quit()).rejects.toThrow('Deno worker exited unexpectedly.');

    // Well inside the 10 s request timeout, which is what a swallowed exit would wait for.
    expect(Date.now() - started).toBeLessThan(3000);
  });

  /*
   * The process is gone and Node has not reported its exit yet, so the request
   * is written to a pipe with no reader. An `error` event nobody listens to
   * would end the host.
   */
  it('fails a call written to a worker that has just died, and starts a clean one for the next', async () => {
    const modulePath = writeModule('export function ok() { return 1; }');
    const plugin = jsPlugin({ jsReadRoot: path.dirname(modulePath) }) as JsPlugin;
    plugins.push(plugin);
    const mod = await sandboxed(plugin).import(modulePath);
    expect(await mod.ok()).toBe(1);

    const { pid } = plugin['worker']!;
    process.kill(pid!, 'SIGKILL');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200); // the exit event cannot be delivered meanwhile
    await expect(mod.ok()).rejects.toThrow('Deno worker exited unexpectedly.');
    expect(await (await sandboxed(plugin).import(modulePath)).ok()).toBe(1);
    expect(plugin['worker']?.pid).not.toBe(pid);
  });

  /*
   * A host killed by a signal (Vitest stops its forks with SIGTERM) runs no exit
   * handler, so a broker socket still on disk would stay in /tmp for good. Once
   * the worker has connected, none is.
   */
  it.skipIf(process.platform === 'win32')('leaves no broker socket in /tmp once the worker is running, across a worker crash and restart', async () => {
    const brokerSockets = () => fs.readdirSync('/tmp').filter(name => name.startsWith(`jd-${process.pid}-`)).length;
    const before = brokerSockets();
    const modulePath = writeModule('export function ok() { return 1; }\nexport function quit() { Deno.exit(0); }');
    const plugin = jsPlugin({ jsReadRoot: path.dirname(modulePath) }) as JsPlugin;
    plugins.push(plugin);
    const mod = await sandboxed(plugin).import(modulePath);
    expect(await mod.ok()).toBe(1);
    expect(brokerSockets()).toBe(before);

    await expect(mod.quit()).rejects.toThrow('Deno worker exited unexpectedly.');
    expect(await (await sandboxed(plugin).import(modulePath)).ok()).toBe(1);
    expect(brokerSockets()).toBe(before);

    plugin.dispose();
    expect(brokerSockets()).toBe(before);
  });

  it('exits without ready, with the import error, when the worker cannot load the runtime', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-js-no-runtime-'));
    const script = path.join(root, 'runtime-worker.ts');
    fs.copyFileSync(workerPath, script);
    const child = spawn(denoPath, denoRunArgs([root], {}, script), { stdio: ['pipe', 'pipe', 'pipe'] });
    children.push(child);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    // stdin stays open: only the failed import can end the process.
    expect(await exited(child, 5000)).toBe(true);
    expect(stdout).not.toContain('ready');
    expect(stderr).toMatch(/Module not found[^\n]*plugin-runtime\.js/);
  });

  it('keeps the names a deno.json above the engine gives, which its own import map would replace', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-js-config-'));
    const script = path.join(root, 'node_modules', 'engine', 'worker.js');
    fs.mkdirSync(path.dirname(script), { recursive: true });
    fs.writeFileSync(path.join(path.dirname(script), 'deno.json'), '{ "imports": { "tokens": "./inner.js" } }');
    fs.writeFileSync(path.join(root, 'deno.json'), '{ "imports": { "tokens": "./lib/tokens.js", "chalk": "npm:chalk" } }');
    const flag = denoRunArgs([root], {}, script).find(arg => arg.startsWith('--import-map='))!;
    const { imports } = JSON.parse(decodeURIComponent(flag.slice(flag.indexOf(',') + 1)));
    expect(Object.keys(imports)).toEqual(['tokens', 'chalk', 'chalk/', '@jesscss/core']);
    expect(imports).toMatchObject({ tokens: pathToFileURL(path.join(root, 'lib', 'tokens.js')).href, chalk: 'npm:chalk' });
  });

  it('reads a Deno config as Deno does: comments, trailing commas, a separate import map, and a package\'s own files', () => {
    const importsOf = (...files: [name: string, text: string][]) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-js-config-'));
      for (const [name, text] of files) {
        fs.writeFileSync(path.join(root, name), text);
      }
      const flag = denoRunArgs([root], {}, path.join(root, 'worker.js')).find(arg => arg.startsWith('--import-map='))!;
      const { imports } = JSON.parse(decodeURIComponent(flag.slice(flag.indexOf(',') + 1)));
      return { imports, at: (name: string) => pathToFileURL(path.join(root, name)).href };
    };
    const jsonc = importsOf(['deno.jsonc', '{\n  // names, "quoted" ones too\n  "imports": { "a": "https://x.dev/a.js", /* x */ "tk": "npm:tokens@1", "/abs/": "./abs/", },\n}']);
    expect(Object.entries(jsonc.imports).slice(0, -1)).toEqual([['a', 'https://x.dev/a.js'], ['tk', 'npm:tokens@1'], ['tk/', 'npm:/tokens@1/'], ['file:///abs/', jsonc.at('abs/')]]);
    const mapped = importsOf(['deno.json', '{ "importMap": "./map.json" }'], ['map.json', '{ "imports": { "b": "./b.js" } }']);
    expect(mapped.imports).toMatchObject({ b: mapped.at('b.js') });
    const both = importsOf(['deno.json', '{ "imports": { "a": "./a.js" }, "importMap": "./missing.json" }']);
    expect(both.imports).toMatchObject({ a: both.at('a.js') });
  });

  it('fails startup at once when the worker exits before it is ready', async () => {
    const modulePath = writeModule('export const x = 1;');
    const root = path.dirname(modulePath);
    const denoCommand = path.join(root, 'deno');
    fs.writeFileSync(denoCommand, '#!/bin/sh\n[ "$1" = --version ] && exit 0\necho cannot start >&2\nexit 1\n', { mode: 0o755 });
    const plugin = jsPlugin({ jsReadRoot: root, denoCommand }) as JsPlugin;
    plugins.push(plugin);
    const started = Date.now();
    await expect(sandboxed(plugin).import(modulePath)).rejects.toThrow(/exited during startup\.\ncannot start/);

    // Well inside the 8 s startup timeout.
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('gives the install guidance when the command exits during startup without a word', async () => {
    const modulePath = writeModule('export const x = 1;');
    const root = path.dirname(modulePath);
    const denoCommand = path.join(root, 'not-deno');
    fs.writeFileSync(denoCommand, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const plugin = jsPlugin({ jsReadRoot: root, denoCommand }) as JsPlugin;
    plugins.push(plugin);
    await expect(sandboxed(plugin).import(modulePath)).rejects.toThrow(/Deno runtime is required[\s\S]*exited during startup without a word/);
  });

  it('names the signal, not a missing Deno, when the worker is killed during startup', async () => {
    const modulePath = writeModule('export const x = 1;');
    const root = path.dirname(modulePath);
    const denoCommand = path.join(root, 'killed-deno');
    fs.writeFileSync(denoCommand, '#!/bin/sh\nkill -9 $$\n', { mode: 0o755 });
    const plugin = jsPlugin({ jsReadRoot: root, denoCommand }) as JsPlugin;
    plugins.push(plugin);
    const failure = await sandboxed(plugin).import(modulePath).then(() => undefined, (err: unknown) => String(err));
    expect(failure).toMatch(/stopped during startup by SIGKILL/);
    expect(failure).not.toMatch(/Deno runtime is required/);
  });

  it('starts Deno once, on the full read set, for an entry outside the compiler\'s install', async () => {
    const modulePath = writeModule('export const x = 1;');
    const root = path.dirname(modulePath);
    const plugin = jsPlugin({ jsReadRoot: root }) as JsPlugin;
    plugins.push(plugin);
    const startWorker: unknown = Reflect.get(plugin, 'startWorker');
    if (typeof startWorker !== 'function') {
      throw new TypeError('JsPlugin has no startWorker');
    }
    const readSets: string[][] = [];
    Reflect.set(plugin, 'startWorker', (readSet: readonly string[]): unknown => {
      readSets.push([...readSet]);
      return Reflect.apply(startWorker, plugin, [readSet]);
    });

    plugin.prewarmEngine({ compiler: probe, compilerOptions: {}, entryDir: root, jsReadRoot: root, extension: undefined });
    expect((await sandboxed(plugin).import(modulePath)).x).toBe(1);
    const code = await engineCode(probe.module, new URL('../src/index.ts', import.meta.url).href);
    expect(readSets).toEqual([readSetFor(root, root, code)]);
  });

  it('runs a render after an engine started ahead of time is let go while it starts', async () => {
    const modulePath = writeModule('export const x = 1;');
    const root = path.dirname(modulePath);
    const plugin = jsPlugin({ jsReadRoot: root }) as JsPlugin;
    plugins.push(plugin);
    plugin.prewarmEngine({
      compiler: probe,
      compilerOptions: {},
      entryDir: root,
      jsReadRoot: root,
      extension: undefined
    });

    // Spawned, not yet ready: the stopped start settles only after the render below begins.
    while (Reflect.get(plugin, 'worker') === undefined) {
      await new Promise(resolve => setTimeout(resolve, 1));
    }
    plugin.releaseEngine();
    expect((await sandboxed(plugin).import(modulePath)).x).toBe(1);
    expect((await sandboxed(plugin).import(modulePath)).x).toBe(1);
  });
});
