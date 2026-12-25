/**
 * @jesscss/plugin-less-compat
 *
 * Less.js compatibility layer for Jess.
 * Runs Less 4 function plugins on the Jess AST, and gives the Less plugin the
 * file managers of its plugins. The other Less 4 plugin-manager hooks (visitors,
 * pre/post-processors) are refused with a diagnostic that names the native
 * replacement.
 */

export { LessCompatPlugin, default as lessCompatPlugin, type LessCompatPluginOptions } from './plugin.js';
export {
  LessApiBridge,
  type ContextualPluginFunction,
  type NativeLessApi,
  type NativeLessFunction,
  type NativeLessFunctionRegistry,
  type NativeLessPlugin,
  type NativeLessPluginManager
} from './less-api-bridge.js';
export { LessFileManager, type LessLoadedFile, type LessLoadFileOptions, type NativeLessFileManager } from './less-file-manager.js';
export { callLessFunction, lessLogger, type LessCallFacts, type LessCallOutcome } from './call-context.js';
export { lessPluginRefusal, lessTreeApi, refuseLessPluginApi, type LessTree, type LessTreeApi } from './less-tree.js';
export { callBuiltIn, checkedResult, fromExportResult, fromNativeLessValue, SCRIPT_CALLER, toNativeLessValue, toResultData } from './values.js';
export { default } from './plugin.js';
