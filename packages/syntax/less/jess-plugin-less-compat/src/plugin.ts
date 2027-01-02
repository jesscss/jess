import { AbstractPlugin, type Context, ERR, type FinishedCss, Fn, recordPluginModule } from '@jesscss/core';
import { LessApiBridge, type NativeLessPlugin } from './less-api-bridge.js';

/**
 * Native AST-v2 functions contributed by an application. Function bodies receive
 * typed value objects and the narrow `FnCtx` capability supplied by core; they
 * never receive Less tree nodes or a legacy evaluation context.
 */
export interface LessCompatPluginOptions {
  readonly functions?: readonly Fn[];
  readonly plugins?: readonly NativeLessPlugin[];
}

/**
 * Transitional package boundary for applications that previously installed the
 * Less compatibility plugin. It contributes only native AST-v2 `Fn` values.
 *
 * Less 4 visitor hooks, `functionRegistry` callbacks, and `@plugin` script
 * execution were legacy tree-runtime APIs. They are intentionally unsupported
 * on the public AST-v2 compiler route: preserving them would require a second
 * evaluator and Node-to-Less/ Less-to-Node conversion bridge. A plugin that adds
 * a file manager goes in the `plugins` of the Less plugin, which loads the imports.
 */
export class LessCompatPlugin extends AbstractPlugin {
  name = 'less-compat';
  private readonly bridges = new WeakMap<Context, LessApiBridge>();

  constructor(public readonly opts: LessCompatPluginOptions = {}) {
    super();
  }

  #installed: LessApiBridge | undefined;

  get needsFlatCss(): boolean {
    return this.#installed !== undefined && this.#installed.postProcessors.length > 0;
  }

  postProcessCss(output: FinishedCss): FinishedCss | Promise<FinishedCss> {
    return this.needsFlatCss ? this.#installed!.postProcess(output) : output;
  }

  prewarm(): void {
    const { plugins = [] } = this.opts;
    this.#installed = plugins.length === 0 ? undefined : new LessApiBridge(plugins);
  }

  setContext(context: Context): void {
    let bridge = this.bridges.get(context);
    if (!bridge) {
      bridge = this.#installed ?? new LessApiBridge(this.opts.plugins ?? []);

      /* This plugin parses no stylesheet, so no import asks it: a file manager added here would never run. */
      if (bridge.fileManagers.length > 0) {
        throw ERR.pluginUnsupported({ meta: { plugin: this.name, feature: 'pluginManager.addFileManager()' } });
      }
      this.bridges.set(context, bridge);
      this.#installed = bridge;
    }
    const bridgeHost = bridge.createPluginHost();
    const functions = this.opts.functions;
    const host = context.pluginHost;
    const globalFns = [
      ...(host?.globalFns ?? []),
      ...(bridgeHost.globalFns ?? []),
      ...(functions ?? [])
    ];
    context.pluginHost = {
      ...host,
      ...(globalFns.length === 0 ? {} : { globalFns }),
      invokeRawFunction: (fn, args, ctx) =>
        bridgeHost.invokeRawFunction?.(fn, args, ctx) ?? host?.invokeRawFunction?.(fn, args, ctx)
    };
  }
}

const lessCompatPlugin = (opts?: LessCompatPluginOptions) =>
  recordPluginModule(new LessCompatPlugin(opts), import.meta.url, 'default', [opts]);

export default lessCompatPlugin;
export { lessCompatPlugin };
