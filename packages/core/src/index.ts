import '@ungap/set-methods';

/**
 * Public API surface. The old tree classes are intentionally not exported from
 * the package root; consumers should use the AST/value entrypoints below.
 * Core-internal helpers (print state, trivia emission, compare/cast/lookup
 * machinery) are intentionally NOT exported — import them relatively inside
 * core. See docs/architecture/core/CORE-CLEANUP.md.
 */

export {
  Context,
  type ContextOptions,
  type SourceContext,
  type SourceOptions,
  type SourceSettings
} from './context.js';
export { ImportTargets, type CssImport } from './import-targets.js';
export { logger, type Logger } from './logger.js';
export {
  type DiagnosticDisplay,
  type WarningsConfig,
  type WarningsConfigInput,
  type ErrorsConfig,
  type ErrorsConfigInput,
  type ResolvedWarningsConfig,
  type ResolvedErrorsConfig,
  warnCodeMatches,
  warnCodeMatchesAny,
  resolveWarningsConfig,
  resolveErrorsConfig
} from './warnings.js';
export * from './plugin.js';
export { EXTERNAL_IMPORT_SPECIFIER } from './import-options.js';
export * from './provided-modules.js';
export * from './jess-error.js';
export * from './deprecation.js';
export type { ApplySelectorKind, ExtendSelectorKind, SelectorPolicyKind } from './types/config.js';

/** Canonical AST-v2 stylesheet execution. Parser construction stays under `./ast`. */
export { prepareStaticImports, serialize } from './ast/serialize.js';
export type { PreparedImports, PrepareStaticImportsOptions, SerializeOptions, Position } from './ast/serialize.js';
export type { ExportArg, ExportColor, ExportIf, ExportRecipe, ExportText } from './ast/exposed-page.js';
export type { ExportRuntimeData } from './ast/exposed-declare.js';
export type { ExportTest, TestArg } from './ast/exposed-test.js';
export type { BodyOrigin, FnOrigin } from './ast/functions/types.js';

/** Print a parsed stylesheet as `.jess` source (no evaluation). */
export { emitJess, NoJessSpelling } from './ast/emit-jess.js';
export type { EmitJessOptions, JessSpellingGap } from './ast/emit-jess.js';

/** Construct the typed value evaluator used by the canonical AST-v2 execution path. */
export { buildEvaluator } from './ast/evaluator.js';
export { knownMath } from './ast/known-math.js';
export type { ValueEvaluator } from './ast/value-eval.js';
export type {
  ValueGroup,
  Value,
  Dimension,
  Color,
  Quoted,
  Keyword,
  Arithmetic,
  FunctionCall,
  CallResult,
  Any,
  UrlValue,
  Bool,
  Null,
  List,
  ListSeparator,
  Block,
  Collection,
  CollectionEntry,
  EvalModes,
  PluginHost,
  PluginCallCtx,
  PluginVariableHit,
  PluginRawArgument,
  PluginDetachedRuleset,
  PluginDetachedDeclaration,
  DefinedFunction,
  Fn,
  FnSpec,
  ParamSpec,
  FnCtx,
  FnIo,
  SelectorParse,
  FnRecord,
  FunctionBodyArgs,
  Kind,
  LazyValue,
  ParamInput,
  ParamValue,
  FnRegistry
} from './value.js';

/* The constructors and the math a script uses, checked. */
export { any, collection, color, compare, dimension, keyword, list, operate, quoted } from './script.js';
export {
  emitValue,
  isValueGroup,
  isValueGroupArray,
  hslColor,
  bool,
  NULL,
  NULL_LITERAL,
  block,
  numOf,
  colorHsl,
  colorHslClamped,
  colorRawRgb,
  colorRgbRounded,
  withFields,
  groupItems,
  groupSeparator,
  listValueAt,
  isBracketedList,
  CollectionOverlay,
  isCollection,
  collectionEntries,
  collectionEntryIndex,
  collectionKeyIndex,
  HEX,
  RGB,
  HSL,
  serializeColor,
  hslToRgb,
  serializeValue,
  round,
  compareOrder,
  foldUnit,
  groupOf,
  unify,
  unitFactor,
  convertValue,
  parseHex,
  sniffLiteral,
  coerceNamedColorKeyword,
  namedColor,
  selectorValue,
  createFnRegistry,
  defineFunction,
  FunctionDeclined
} from './value.js';
export { PROGID_IE_SYNTAX, invalidValuePunctuation, invalidValueSyntaxError, nameArguments, nameValueIeSyntax, type InvalidValueSyntax } from './ast/invalid-value-syntax.js';
export * from './types/index.js';
