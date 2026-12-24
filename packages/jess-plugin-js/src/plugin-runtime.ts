// @ts-nocheck
import * as fs from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  checkedResult,
  fromExportResult,
  fromNativeLessValue,
  lessTreeApi,
  refuseLessPluginApi,
  toNativeLessValue,
  toResultData
} from '@jesscss/plugin-less-compat';
import { renderInEngine, warmEngine } from './engine-runtime.js';

const moduleCache = new Map();
const lessPluginRuntimeCache = new Map();

/*
 * The script runtime behind `@jesscss/plugin-js`. It runs only inside the
 * Deno compile engine, where the whole render runs and plugins are called
 * in-process. File access goes through `node:fs`, which Deno checks against
 * its permission flags.
 */

/**
 * Compiles a legacy `@plugin` (CommonJS-shaped) script body with its injected
 * variables as parameters. This only ever runs inside the Deno sandbox.
 */
const compileScript = (params, source) => new Function(...params, source);

/**
 * `less.logger` is captured by a plugin at LOAD time but must reach the host
 * diagnostics of whichever CALL is in flight, so the facade's logger forwards to
 * a per-invocation sink installed around each plugin function call.
 */
let activeLogSink = null;

const facadeLogger = {
  warn: message => activeLogSink?.push({ level: 'warn', message: String(message) }),
  error: message => activeLogSink?.push({ level: 'error', message: String(message) }),
  info: message => activeLogSink?.push({ level: 'info', message: String(message) }),
  debug: message => activeLogSink?.push({ level: 'debug', message: String(message) })
};

/** The Less 4 `tree` and its factories are `@jesscss/plugin-less-compat`'s, the ones a plugin passed as an object gets. */
const lessFacade = { ...lessTreeApi(), logger: facadeLogger };

/**
 * The per-call `less` worker also exposes the facade as a global, as it always
 * has. The compile engine and the in-process runtime do not: there, ESM
 * modules share the realm with the compiler, and a legacy script receives
 * `less` as an injected variable anyway.
 */
export const installLessGlobals = () => {
  globalThis.less ??= lessFacade;
  globalThis.Less ??= lessFacade;
};

const isJsonValue = (value) => {
  try {
    JSON.stringify(value);
    return true;
  } catch {
    return false;
  }
};

/**
 * A loaded script stays loaded for the life of the runtime and is loaded again
 * only when its file changes: the cache entry carries the file's mtime, read
 * with one `stat` per load request. An ES module cannot be evicted from the
 * module map, so a changed one is imported under a new URL (`?v=<mtime>`).
 */
const fileVersion = modulePath => fs.statSync(modulePath).mtimeMs;

const importScript = async (modulePath) => {
  const version = fileVersion(modulePath);
  const cached = moduleCache.get(modulePath);
  if (cached && cached.version === version) {
    return cached.mod;
  }
  const href = pathToFileURL(modulePath).href;
  const mod = await import(cached ? `${href}?v=${version}` : href);
  moduleCache.set(modulePath, { mod, version });
  return mod;
};

export const loadModule = async (modulePath) => {
  const mod = await importScript(modulePath);
  const exports = [];
  for (const [name, value] of Object.entries(mod)) {
    if (typeof value === 'function') {
      exports.push({ name, kind: 'function' as const });
      continue;
    }
    if (isJsonValue(value)) {
      exports.push({ name, kind: 'value' as const, value });
    }
  }
  return exports;
};

const refusedGetters = (owner, members) => Object.fromEntries(members.map(member =>
  [member, { get: () => refuseLessPluginApi(`${owner}.${member}`) }]));

/*
 * 4.x plugins reach these before the hook call (`new less.visitors.Visitor(this)`).
 * The worker-global `less` / `Less` refuses them too, so every view of the
 * facade does. The getters are non-enumerable, so spreading the facade skips them.
 */
const REFUSED_LESS_MEMBERS = refusedGetters('less', ['visitors', 'FileManager', 'environment']);
Object.defineProperties(lessFacade, REFUSED_LESS_MEMBERS);

/** The `less` a plugin, and every file it requires, sees: the facade plus its function registry. */
const createPluginLess = functionRegistry =>
  Object.defineProperties({ ...lessFacade, functions: { functionRegistry } }, REFUSED_LESS_MEMBERS);

/* The 4.x PluginManager members that add, list or expose what v5 never runs. */
const REFUSED_MANAGER_METHODS = [
  'addVisitor', 'getVisitors', 'visitor',
  'addPreProcessor', 'getPreProcessors',
  'addPostProcessor', 'getPostProcessors',
  'addFileManager', 'getFileManagers'
];
const REFUSED_MANAGER_FIELDS = refusedGetters('pluginManager', ['visitors', 'iterator', 'preProcessors', 'postProcessors', 'fileManagers', 'Loader']);

/**
 * The Less 4 `PluginManager` (`less/lib/less/plugin-manager.js`): installing
 * plugins works as in 4.x; every hook member is refused.
 */
const createPluginManager = (less) => {
  const pluginCache = {};
  const manager = {
    less,
    installedPlugins: [],
    pluginCache,
    addPlugins(plugins) {
      for (const plugin of Array.from(plugins ?? [])) {
        manager.addPlugin(plugin);
      }
    },
    addPlugin(plugin, filename, functionRegistry) {
      manager.installedPlugins.push(plugin);
      if (filename) {
        pluginCache[filename] = plugin;
      }
      plugin.install?.(less, manager, functionRegistry ?? less.functions.functionRegistry);
    },
    get: filename => pluginCache[filename]
  };
  for (const member of REFUSED_MANAGER_METHODS) {
    manager[member] = () => refuseLessPluginApi(`pluginManager.${member}()`);
  }
  return Object.defineProperties(manager, REFUSED_MANAGER_FIELDS);
};

/* Node's file and directory lookup, minus `.node` addons and package.json `main`. */
const REQUIRE_SUFFIXES = ['', '.js', '.json', '/index.js', '/index.json'];

const isRequirableFile = candidate => fs.statSync(candidate, { throwIfNoEntry: false })?.isFile() === true;

/**
 * `require()` for a legacy `@plugin` file: RELATIVE specifiers only, resolved
 * against the requiring file as Node resolves a file path. Every stat and read
 * is checked by the sandbox's read permission, as the plugin file's own read
 * is, so a require can never reach past the read set. A `.json` file is parsed. Any other
 * required file is plain CommonJS: it gets `module`, `exports`, `require`,
 * `__filename`, `__dirname` and the plugin's own `less` (so its hook refusals
 * and function registry too), not the other plugin globals, and no Node
 * `process`. Each file evaluates once per load, and is cached before it runs,
 * so a require cycle sees partial exports (as in Node).
 */
const createLegacyRequire = (fromPath, cache, less) => (specifier) => {
  const request = String(specifier);
  if (!request.startsWith('./') && !request.startsWith('../')) {
    throw new Error(`Less @plugin require("${request}") is not supported: only relative requires ("./file", "../file") of CommonJS files inside the script root are.`);
  }
  let resolved;
  try {
    /*
     * Resolve from the requiring file's real path, as Node does: the read
     * check compares canonical paths, and a candidate that does not exist cannot be
     * canonicalized, so under a symlinked read root it would read as outside.
     */
    const base = resolve(dirname(fs.realpathSync(fromPath)), request);
    resolved = REQUIRE_SUFFIXES.map(suffix => base + suffix).find(isRequirableFile);
  } catch (err) {
    throw new Error(`Less @plugin require("${request}") from "${fromPath}" was refused: ${err?.message ?? String(err)}`);
  }
  if (resolved === undefined) {
    throw new Error(`Less @plugin require("${request}"): no file found from "${fromPath}".`);
  }
  let module = cache.get(resolved);
  if (!module) {
    module = { exports: {} };
    cache.set(resolved, module);
    const source = fs.readFileSync(resolved, 'utf8');
    if (resolved.endsWith('.json')) {
      module.exports = JSON.parse(source);
      return module.exports;
    }
    compileScript(['module', 'exports', 'require', '__filename', '__dirname', 'process', 'less'], source)(
      module,
      module.exports,
      createLegacyRequire(resolved, cache, less),
      resolved,
      dirname(resolved),
      undefined,
      less
    );
  }
  return module.exports;
};

/*
 * Deprecated Less @plugin support only. Jess @-use is plain ESM and must not
 * pass through this injected-variable wrapper.
 */
const createLegacyLessPluginRuntime = (modulePath, options) => {
  const localFunctions = new Map();
  const functions = {
    add(name, fn) {
      if (typeof name === 'string' && typeof fn === 'function') {
        localFunctions.set(name.toLowerCase(), fn);
      }
    },
    addMultiple(items) {
      for (const [name, fn] of Object.entries(items ?? {})) {
        this.add(name, fn);
      }
    },
    get(name) {
      return localFunctions.get(String(name).toLowerCase());
    }
  };
  const less = createPluginLess(functions);
  const manager = createPluginManager(less);
  const installPlugin = (plugin) => {
    if (!plugin) {
      return;
    }
    const candidate = typeof plugin === 'function'
      ? (() => {
          try {
            return new plugin();
          } catch {
            return plugin;
          }
        })()
      : plugin;
    if (candidate && options != null && typeof candidate.setOptions === 'function') {
      candidate.setOptions(options);
    }

    /* As 4.x's loader does: the plugin is installed, and cached under its file. */
    manager.addPlugin(candidate, modulePath);
    if (candidate && options != null && typeof candidate.setOptions === 'function') {
      candidate.setOptions(options);
    }

    /*
     * `use` and `eval` are Less plugin lifecycle hooks. A plugin that fails in
     * either is broken, and Less rejects the compile — so they run here, and a
     * throw propagates out of the load as a real, attributable failure rather
     * than being quietly skipped.
     */
    if (candidate && typeof candidate.use === 'function') {
      candidate.use(less);
    }
    if (candidate && typeof candidate.eval === 'function') {
      candidate.eval(less);
    }
  };
  return {
    exports: {},
    functions,
    localFunctions,
    less,
    manager,
    require: createLegacyRequire(modulePath, new Map(), less),
    registerPlugin: installPlugin,
    fileInfo: { filename: modulePath }
  };
};

const lessPluginCacheKey = (modulePath, options) => `${modulePath}\u0000${options ?? ''}`;

export const loadLessPlugin = async (modulePath: string, options: string | null = null) => {
  const cacheKey = lessPluginCacheKey(modulePath, options);
  const version = fileVersion(modulePath);
  const cached = lessPluginRuntimeCache.get(cacheKey);
  if (cached && cached.version === version) {
    return Array.from(cached.localFunctions.keys());
  }
  const source = fs.readFileSync(modulePath, 'utf8');
  const runtime = createLegacyLessPluginRuntime(modulePath, options);
  runtime.version = version;
  const module = { exports: runtime.exports };
  const loader = compileScript(
    ['module', 'exports', 'require', 'registerPlugin', 'functions', 'tree', 'less', 'fileInfo', 'process'],
    source
  );
  loader(
    module,
    module.exports,
    runtime.require,
    runtime.registerPlugin,
    runtime.functions,
    lessFacade.tree,
    runtime.less,
    runtime.fileInfo,
    undefined
  );
  const exported = module.exports?.default ?? module.exports;
  if (typeof exported === 'function' || (exported && typeof exported.install === 'function')) {
    runtime.registerPlugin(exported);
  }
  lessPluginRuntimeCache.set(cacheKey, runtime);
  return Array.from(runtime.localFunctions.keys());
};

/*
 * The host learns a plugin's function names when the plugin loads, so a
 * function or plugin added from inside a function body would never be callable.
 */
const refuseRegistrationInBody = () => {
  throw new Error('Less @plugin: functions and plugins can only be added while the plugin loads, not from inside a function body.');
};

/** A variable the live call site resolved, as a plugin body reads it from `frame.variable()`. */
const liveVariable = entry => (entry === null || entry === undefined
  ? null
  : { value: toNativeLessValue(entry.value), important: entry.important ? '!important' : '' });

const liveCall = (fnName, answer) => {
  if (answer === null || answer === undefined) {
    throw new Error(`Less @plugin: built-in function "${fnName}" could not be evaluated with these arguments.`);
  }
  return toNativeLessValue(answer);
};

/*
 * A plugin manager's per-call part: the function registry its `less` serves
 * built-ins from, and that `less`, built on first read (it copies the whole
 * facade, and most plugin bodies use the `less` they were installed with).
 */
const callManagers = new WeakMap();

/**
 * The prototype of every call's `pluginManager`: the manager the plugin was
 * installed with, refusing registration from a body, its `less` reading the
 * call's own registry. Built once per plugin, since `Object.create` with
 * property descriptors is the costly part of a call's `this`.
 */
const callManagerFor = runtime => (runtime.callManager ??= Object.create(runtime.manager, {
  less: {
    get() {
      const call = callManagers.get(this);
      return call === undefined ? undefined : (call.less ??= createPluginLess(call.functionRegistry));
    }
  },
  addPlugin: { value: refuseRegistrationInBody },
  addPlugins: { value: refuseRegistrationInBody }
}));

/**
 * The `this` a Less 4 plugin function body expects: `this.context` with
 * `frames` / `importantScope` / `pluginManager`, plus `this.currentFileInfo`.
 * Without it the body's `this` is the sandbox global and every `this.context`
 * read is `undefined`. Each call gets its own, answered by its own call site.
 */
const createCallContext = (runtime, facts) => {
  /* The live call site answers: the script and the compiler share the engine's realm. */
  const frame = {
    variable(name) {
      return liveVariable(facts.variable(String(name)));
    },
    property() {
      return null;
    },
    functionRegistry: null
  };
  const functionRegistry = {
    get(name) {
      const fnName = String(name);
      return (...callArgs) => liveCall(fnName, facts.call(fnName, callArgs.map(arg => fromNativeLessValue(arg))));
    },
    add: refuseRegistrationInBody
  };
  const pluginManager = Object.create(callManagerFor(runtime));
  callManagers.set(pluginManager, { functionRegistry, less: undefined });
  const importantScope = [{ important: '' }];
  return {
    context: {
      frames: [frame],
      importantScope,
      pluginManager,
      compress: false,
      numPrecision: 8
    },
    currentFileInfo: facts.fileInfo ?? { filename: '', entryPath: '' },
    index: 0,
    importantScope,
    pluginManager
  };
};

export const invokeLessPluginFunction = async (modulePath: string, functionName: string, args: readonly unknown[], options: string | null, facts: object) => {
  const cacheKey = lessPluginCacheKey(modulePath, options);
  if (!lessPluginRuntimeCache.has(cacheKey)) {
    await loadLessPlugin(modulePath, options);
  }
  const runtime = lessPluginRuntimeCache.get(cacheKey);
  const fn = runtime?.localFunctions.get(String(functionName).toLowerCase());
  if (typeof fn !== 'function') {
    throw new Error(`Less @plugin function "${functionName}" is not registered.`);
  }
  const logs = [];
  const callContext = createCallContext(runtime, facts);
  const previousSink = activeLogSink;
  activeLogSink = logs;
  let raw;
  try {
    raw = await fn.apply(callContext, args.map(arg => toNativeLessValue(arg)));
  } finally {
    activeLogSink = previousSink;
  }
  return {
    value: checkedResult(`Less @plugin function "${functionName}"`, () => toResultData(raw)),
    logs,
    important: callContext.importantScope.some(entry => Boolean(entry?.important))
  };
};

export const invokeExport = async (modulePath, exportName, args) => {
  const mod = await importScript(modulePath);
  const target = mod?.[exportName];
  if (typeof target !== 'function') {
    throw new Error(`Export "${exportName}" is not callable.`);
  }
  const raw = await target(...args.map(arg => toNativeLessValue(arg)));
  return checkedResult(`"${exportName}"`, () => fromExportResult(raw));
};

export const computeResponse = async (req) => {
  try {
    if (req.type === 'render') {
      return { id: req.id, ...(await renderInEngine(req)) };
    }
    if (req.type === 'warm') {
      return { id: req.id, ...(await warmEngine(req)) };
    }
    return { id: req.id, ok: false, error: `Unknown request type "${req.type}".` };
  } catch (err) {
    /* A failure outside the render itself (the request, the engine): reported with its stack. */
    return {
      id: req.id,
      ok: false,
      error: err?.message ?? String(err),
      errorName: err?.name ?? 'Error',
      stack: typeof err?.stack === 'string' ? err.stack : undefined
    };
  }
};
