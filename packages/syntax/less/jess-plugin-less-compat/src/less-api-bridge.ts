import { isThenable, mapMaybe, type MaybePromise } from '@jesscss/awaitable-pipe';
import {
  defineFunction,
  ERR,
  JessError,
  type FinishedCss,
  type Fn,
  type PluginCallCtx,
  type PluginHost,
  type PluginRawArgument,
  type ValueGroup
} from '@jesscss/core';
import { builtInFunction, callLessFunction, lessLogger } from './call-context.js';
import { LessFileManager, type NativeLessFileManager } from './less-file-manager.js';
import { lessPluginRefusal, lessTreeApi, type LessTreeApi } from './less-tree.js';
import { checkedResult, fromConvertedValue, fromNativeLessResult } from './values.js';

export type NativeLessFunction = (...args: unknown[]) => unknown;

/** A `@plugin` file's function in the script sandbox, which takes and returns the compiler's values. */
export type ContextualPluginFunction = (
  args: readonly unknown[],
  capabilities: {
    lookupVariable?(name: string): { value: unknown; important?: boolean } | null;
    callFunction?(name: string, args: unknown[]): unknown;
    currentFileInfo?: { filename: string; entryPath: string };
    log?(record: { level: string; message: string }): void;
    markImportant?(): void;
  }
) => unknown | Promise<unknown>;

export type NativeLessPlugin = {
  readonly name?: string;
  readonly opts?: unknown;
  install?(less: NativeLessApi, manager: NativeLessPluginManager, functions: NativeLessFunctionRegistry): void;
};

/** Changes the finished CSS. Less 4's `extra` also has `options` and `imports`, which no published plugin reads. */
export interface NativeLessPostProcessor {
  process(css: string, extra: { readonly sourceMap?: NativeLessSourceMap }): MaybePromise<string>;
}

/** What a post-processor reads and replaces of Less 4's `SourceMapBuilder`. */
export interface NativeLessSourceMap {
  getExternalSourceMap(): string;

  /** A generator, such as PostCSS's, is written out as JSON. */
  setExternalSourceMap(map: string | { toString(): string }): void;
  getOutputFilename(): string;

  /* The compiler adds the comment that names or holds the map after the last plugin, so here there is none yet. */
  isInline(): false;
  getSourceMapURL(): false;
  getCSSAppendage(): '';
}

/**
 * The Less 4 `PluginManager` (`less/lib/less/plugin-manager.js`). Installing
 * plugins, adding file managers and adding post-processors work as in 4.x. v5 runs
 * no visitors or pre-processors, so every member that adds, lists or exposes them is
 * refused with a `plugin/unsupported-feature` diagnostic naming the native
 * replacement, and the plugin cannot install half-working. The refused fields are
 * non-enumerable getters, so spreading or serializing the manager skips them.
 */
export interface NativeLessPluginManager {
  readonly less: NativeLessApi;
  readonly installedPlugins: NativeLessPlugin[];
  readonly pluginCache: Record<string, NativeLessPlugin>;
  readonly fileManagers: NativeLessFileManager[];
  addFileManager(fileManager: NativeLessFileManager): void;
  getFileManagers(): NativeLessFileManager[];
  addPlugins(plugins?: ArrayLike<NativeLessPlugin>): void;
  addPlugin(plugin: NativeLessPlugin, filename?: string, functionRegistry?: NativeLessFunctionRegistry): void;
  get(filename: string): NativeLessPlugin | undefined;
  addVisitor(visitor: unknown): never;
  getVisitors(): never;
  visitor(): never;
  readonly visitors?: never;
  readonly iterator?: never;
  addPreProcessor(processor: unknown, priority?: number): never;
  getPreProcessors(): never;
  readonly preProcessors?: never;
  addPostProcessor(processor: NativeLessPostProcessor, priority?: number): void;
  getPostProcessors(): NativeLessPostProcessor[];
  readonly postProcessors: Array<{ readonly postProcessor: NativeLessPostProcessor; readonly priority?: number; readonly label?: string }>;
  readonly Loader?: never;
}

/**
 * What a refusal calls the plugin: its `name`, else its class name, else its
 * position in the `plugins` option. A 4.x plugin built as a constructor with an
 * object-literal prototype (less-plugin-clean-css) has neither name, and an ESM
 * namespace or `Object.create(null)` plugin has no `constructor` at all.
 */
const pluginLabel = (plugin: NativeLessPlugin, index: number): string => {
  if (plugin.name) {
    return plugin.name;
  }
  const ctor: unknown = Reflect.get(plugin, 'constructor');
  return typeof ctor === 'function' && ctor !== Object && ctor.name !== '' ? ctor.name : `plugins[${index}]`;
};

export interface NativeLessFunctionRegistry {
  add(name: string, fn: NativeLessFunction): void;
  addMultiple(functions: Record<string, NativeLessFunction>): void;
  get(name: string): NativeLessFunction | undefined;
}

export type NativeLessApi = LessTreeApi & {
  readonly logger: typeof lessLogger;
  readonly FileManager: typeof LessFileManager;
  functions: { functionRegistry: NativeLessFunctionRegistry };

  /** What plugins keep to share between their functions. */
  readonly data: Record<string, unknown>;
};

type LoadedPluginModule = {
  readonly functions?: Record<string, ContextualPluginFunction>;
};

type PluginModuleLoader = (request: Parameters<NonNullable<PluginHost['loadPlugin']>>[0]) => MaybePromise<unknown>;
type PluginHostOptions = {
  readonly loadPluginModule?: PluginModuleLoader;
};

function isLoadedPluginModule(value: unknown): value is LoadedPluginModule {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (!('functions' in value) || value.functions === undefined) {
    return true;
  }
  return typeof value.functions === 'object'
    && value.functions !== null
    && Object.values(value.functions).every(fn => typeof fn === 'function');
}

type InstallingPlugin = { readonly label: string; readonly plugin?: NativeLessPlugin; readonly manager: { readonly less: NativeLessApi } };
type NativeCall = InstallingPlugin & { readonly name: string; readonly fn: NativeLessFunction };

export class LessApiBridge {
  readonly less: NativeLessApi;
  readonly registry: NativeLessFunctionRegistry;
  readonly globalFns: readonly Fn[];

  /** The configured plugins that added a function: what they do needs the realm functions run in. */
  readonly functionPlugins = new Set<NativeLessPlugin>();

  /** The configured plugins that added a file manager. */
  readonly fileManagerPlugins = new Set<NativeLessPlugin>();

  /** The configured plugins that added a post-processor. */
  readonly postProcessorPlugins = new Set<NativeLessPlugin>();

  /** The post-processors the plugins added, in the order they run. */
  readonly postProcessors: NativeLessPluginManager['postProcessors'] = [];

  /** The file managers the plugins added, the last added last. */
  readonly fileManagers: NativeLessFileManager[] = [];
  #fns: Fn[] = [];
  #nativeFns = new WeakMap<Fn, NativeCall>();
  #contextualFns = new WeakMap<Fn, ContextualPluginFunction>();
  #registered = new Map<string, NativeLessFunction>();

  /** The plugin whose `install` is running: the one its functions' refusals name, and whose manager they are called with. */
  #installing: InstallingPlugin | undefined;

  constructor(plugins: readonly NativeLessPlugin[] = []) {
    this.registry = {
      add: (name, fn) => {
        this.addFunction(name, fn);
      },
      addMultiple: (functions) => {
        for (const [name, fn] of Object.entries(functions)) {
          this.registry.add(name, fn);
        }
      },
      get: name => this.#registered.get(name.toLowerCase()) ?? builtInFunction(name)
    };
    this.less = { ...lessTreeApi(), logger: lessLogger, FileManager: LessFileManager, functions: { functionRegistry: this.registry }, data: {} };
    const { fileManagers, postProcessors } = this;
    let previous = {};
    const installedPlugins: NativeLessPlugin[] = [];
    const pluginCache: Record<string, NativeLessPlugin> = {};
    plugins.forEach((plugin, index) => {
      /*
       * Each configured plugin gets its own manager and `less` view, so a
       * refusal names the plugin that reached for the hook, even when a function
       * it registered reads `less.visitors` long after install. A plugin it adds
       * through `addPlugin()` shares them: the configured plugin is the one to
       * remove. What an earlier plugin set on its manager is copied to the next, as
       * 4.x has one manager: `less-loader` shares its `webpackLoaderContext` so.
       */
      const label = pluginLabel(plugin, index);
      const refuse = (feature: string): never => {
        throw ERR.pluginUnsupported({ meta: { plugin: label, feature } });
      };
      const refusedGetters = (owner: string, members: readonly string[]): PropertyDescriptorMap =>
        Object.fromEntries(members.map(member => [member, { get: () => refuse(`${owner}.${member}`) }]));

      /* 4.x plugins reach these before the hook call (`new less.visitors.Visitor(this)`). */
      const less = Object.defineProperties(
        { ...lessTreeApi(refuse), logger: lessLogger, FileManager: LessFileManager, functions: this.less.functions, data: this.less.data },
        refusedGetters('less', ['visitors', 'environment'])
      );
      const manager: NativeLessPluginManager = {
        ...previous,
        less,
        installedPlugins,
        pluginCache,
        fileManagers,
        addFileManager: (fileManager) => {
          fileManagers.push(fileManager);
          this.fileManagerPlugins.add(plugin);
        },
        getFileManagers: () => fileManagers,
        addPlugins: (more) => {
          for (const added of Array.from(more ?? [])) {
            manager.addPlugin(added);
          }
        },
        addPlugin: (added, filename, functionRegistry) => {
          installedPlugins.push(added);
          if (filename) {
            pluginCache[filename] = added;
          }
          added.install?.(less, manager, functionRegistry ?? this.registry);
        },
        get: filename => pluginCache[filename],
        addVisitor: () => refuse('pluginManager.addVisitor()'),
        getVisitors: () => refuse('pluginManager.getVisitors()'),
        visitor: () => refuse('pluginManager.visitor()'),
        addPreProcessor: () => refuse('pluginManager.addPreProcessor()'),
        getPreProcessors: () => refuse('pluginManager.getPreProcessors()'),
        postProcessors,
        addPostProcessor: (postProcessor, priority) => {
          const at = postProcessors.findIndex(added => Number(added.priority) >= Number(priority));
          postProcessors.splice(at < 0 ? postProcessors.length : at, 0, { postProcessor, priority, label });
          this.postProcessorPlugins.add(plugin);
        },
        getPostProcessors: () => postProcessors.map(({ postProcessor }) => postProcessor)
      };
      previous = manager;
      Object.defineProperties(manager, refusedGetters('pluginManager', ['visitors', 'iterator', 'preProcessors', 'Loader']));
      this.#installing = { label, plugin, manager };
      try {
        manager.addPlugin(plugin);
      } catch (error) {
        throw lessPluginRefusal(label, error) ?? (error instanceof JessError
          ? error
          : ERR.pluginLoadFailed({
              meta: { specifier: label, reason: error instanceof Error ? error.message : String(error) },
              reason: `"${label}" failed when it was installed: ${error instanceof Error ? error.message : String(error)}`,
              fix: 'Check that this version of the plugin supports Less 5, or remove it.',
              cause: error
            }));
      }
    });
    this.#installing = undefined;
    this.globalFns = this.#fns;
  }

  /** Runs the post-processors, each on the CSS and map of the one before. */
  async postProcess({ css, map }: FinishedCss): Promise<FinishedCss> {
    let latest = map;
    const sourceMap: NativeLessSourceMap | undefined = map === undefined
      ? undefined
      : {
          getExternalSourceMap: () => latest!,
          setExternalSourceMap: (next: unknown) => {
            latest = typeof next === 'string' ? next : JSON.stringify(next ?? undefined);
          },
          getOutputFilename: () => {
            const { file }: { file: string } = JSON.parse(map);
            return file;
          },
          isInline: () => false,
          getSourceMapURL: () => false,
          getCSSAppendage: () => ''
        };
    for (const { postProcessor, label = 'a Less plugin' } of this.postProcessors) {
      try {
        const changed: unknown = await postProcessor.process(css, { sourceMap });
        if (typeof changed !== 'string') {
          throw new TypeError(`its process() returned ${changed === null ? 'null' : typeof changed}, not CSS text.`);
        }
        css = changed;
      } catch (error) {
        throw ERR.pluginFunctionThrew({
          meta: { name: label, reason: error instanceof Error ? error.message : String(error) },
          reason: `"${label}" failed on the finished CSS: ${error instanceof Error ? error.message : String(error)}`,
          fix: 'Check that the plugin can read this CSS. One that does not know CSS nesting needs collapseNesting set.'
        });
      }
    }
    return { css, map: latest };
  }

  addFunction(name: string, fn: NativeLessFunction): Fn {
    const lowerName = name.toLowerCase();
    this.#registered.set(lowerName, fn);
    if (this.#installing?.plugin) {
      this.functionPlugins.add(this.#installing.plugin);
    }
    const call: NativeCall = { name, fn, ...(this.#installing ?? { label: name, manager: { less: this.less } }) };
    const adapted = defineFunction(lowerName, {
      variadic: true,
      params: [],
      body: args => this.#invokeNative(call, args)
    });
    this.#nativeFns.set(adapted, call);
    this.#fns.push(adapted);
    return adapted;
  }

  addContextualFunction(name: string, fn: ContextualPluginFunction): Fn {
    const lowerName = name.toLowerCase();
    const adapted = defineFunction(lowerName, {
      variadic: true,
      params: [],
      body: () => {
        throw new Error(`Less @plugin function "${name}" needs live plugin invocation capabilities; it cannot run through plain function dispatch.`);
      }
    });
    this.#contextualFns.set(adapted, fn);
    this.#fns.push(adapted);
    return adapted;
  }

  /** `ctx` is the live call site; a call through plain function dispatch has none, and reads no scope. */
  #invokeNative({ name, fn, label, manager }: NativeCall, args: readonly PluginRawArgument[], ctx?: PluginCallCtx): MaybePromise<ValueGroup> {
    const fail = (error: unknown): never => {
      throw lessPluginRefusal(label, error, name) ?? error;
    };
    try {
      const result = mapMaybe(callLessFunction(manager, fn, args, {
        variable: variable => ctx?.lookupVariable(variable) ?? null,
        call: (called, callArgs) => ctx?.callFunction(called, callArgs),
        fileInfo: ctx?.currentFileInfo ?? null
      }), ({ raw, logs, important }) => {
        for (const record of logs) {
          ctx?.log(record);
        }
        if (important) {
          ctx?.markImportant();
        }
        return checkedResult(`Less plugin function "${name}"`, () => fromNativeLessResult(raw));
      });
      return isThenable(result) ? result.catch(fail) : result;
    } catch (error) {
      return fail(error);
    }
  }

  /*
   * The sandbox's runtime (`@jesscss/plugin-js`) converts at the plugin's own
   * call, so the compiler's values are handed over, and come back, as they are.
   */
  #invokeContextual(
    fn: ContextualPluginFunction,
    args: readonly PluginRawArgument[],
    ctx: PluginCallCtx
  ): ValueGroup | Promise<ValueGroup> {
    const result = fn(args, {
      lookupVariable: name => ctx.lookupVariable(name),
      callFunction: (name, callArgs) => ctx.callFunction(name, callArgs.map(fromConvertedValue)),
      currentFileInfo: ctx.currentFileInfo,
      log: record => ctx.log(record),
      markImportant: () => ctx.markImportant()
    });
    return isThenable(result)
      ? Promise.resolve(result).then(value => fromNativeLessResult(value, fromConvertedValue))
      : fromNativeLessResult(result, fromConvertedValue);
  }

  invokeRawFunction(fn: Fn, args: readonly PluginRawArgument[], ctx: PluginCallCtx): MaybePromise<ValueGroup | undefined> {
    const contextual = this.#contextualFns.get(fn);
    if (contextual) {
      return this.#invokeContextual(contextual, args, ctx);
    }
    const native = this.#nativeFns.get(fn);
    return native ? this.#invokeNative(native, args, ctx) : undefined;
  }

  createPluginHost(optionsOrLoader?: PluginHostOptions | PluginModuleLoader): PluginHost {
    const loadPluginModule = typeof optionsOrLoader === 'function'
      ? optionsOrLoader
      : optionsOrLoader?.loadPluginModule;
    const host: PluginHost = {
      ...(this.globalFns.length === 0 ? {} : { globalFns: this.globalFns }),
      invokeRawFunction: (fn, args, ctx) => this.invokeRawFunction(fn, args, ctx)
    };
    if (loadPluginModule) {
      host.loadPlugin = (request) => {
        const loaded = loadPluginModule(request);
        const addLoaded = (module: unknown) => {
          const functions = isLoadedPluginModule(module) ? module.functions : undefined;
          if (!functions) {
            return [];
          }
          return Object.entries(functions).map(([name, fn]) => this.addContextualFunction(name, fn));
        };
        return isThenable(loaded) ? Promise.resolve(loaded).then(addLoaded) : addLoaded(loaded);
      };
    }
    return host;
  }
}
