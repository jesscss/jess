import { type ImportOptions, EXTERNAL_IMPORT_SPECIFIER } from './import-options.js';
import { type ISafeParseResult, type InlineJavaScript, type ParsedDocument, type ImportRequest, type PluginInterface, type ScriptSandboxRoute, type UrlTransformRequest, locateFile, readSourceFile } from './plugin.js';
import type { Stylesheet } from './ast/nodes.js';
import type { ImportTargets } from './import-targets.js';
import type { TriviaMap } from './types/index.js';
import type { ApplySelectorKind, ExtendSelectorKind, OutputOptions } from './types/config.js';
import type { PluginHost, ValueEvaluator } from './ast/value-eval.js';
import { FunctionMode, MathMode, UnitMode, UnresolvedBuiltinsMode } from './types/modes.js';
import { attachDocumentFacts, DocumentContext, documentTriviaOf } from './document-context.js';
import * as path from 'node:path';
import { hashKey, portablePath } from './hash-key.js';
import { readFile } from 'node:fs/promises';
import { type ErrorDiagnostic, type WarningDiagnostic, JessError, makeJessErrorFromDiagnostic, toDiagnostic, ERR } from './jess-error.js';
import { NO_SPAN, recordNodeOwner, sourceStartOf, triviaMapOf } from './ast/provenance.js';
import { forgivenSelectorItemsOf } from './ast/forgiving-selector.js';
import { INJECTED_TEXT_NOTE, extractRelevantLines, fileAt, lineColAt } from './error/code-frame.js';
import { inAuthoredFile } from './error/diagnostics.js';
import { type JessErrorCode, type Phase, resolveTemplate } from './error/codes.js';
import { deprecatedSpelling, type Deprecation } from './deprecation.js';
import {
  type WarningsConfigInput,
  type ErrorsConfigInput,
  type ResolvedWarningsConfig,
  type ResolvedErrorsConfig,
  type CodeWarnStats,
  resolveWarningsConfig,
  resolveErrorsConfig,
  warnCodeMatchesAny,
  makeSuppressionSummary
} from './warnings.js';

/** Extensions of script modules and executable `@plugin` scripts. */
const SCRIPT_MODULE_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts']);
const SCRIPT_RUNTIME_MISSING_MESSAGE = 'Feature not supported. Install @jesscss/plugin-js where the compiler is installed (beside @jesscss/jess or less) to enable script execution features.';
const holdsInlineJavaScript = (document: Stylesheet): boolean =>
  document._deprecated?.some(({ id }) => id === 'inline-javascript') === true;

const SCRIPT_MODULES_DISABLED_MESSAGE = 'Script modules are disabled by disableScriptModules.';

/**
 * Modules and plugins are code or data loaded by the runtime, so they come from
 * local files only: a URL — written, rebased from a remote document, or located
 * by a plugin — is refused without a request.
 */
function refuseRemoteModule(location: string): void {
  if (EXTERNAL_IMPORT_SPECIFIER.test(location)) {
    throw new Error(`Module ${location} is remote; @use and @plugin load modules from local files only.`);
  }
}

type LoadedImportResult = {
  node: ParsedDocument | null;
  triedPaths: string[];
  resolvedPath: string;
} | undefined;

type ResolvedPathResult = {
  triedPaths: string[];
  resolvedPath: string;
  friendlyPath: string;

  /** The file extension that selects a plugin; a URL's comes from its path, not its query. */
  ext: string;

  /** The plugin whose `locate` returned `resolvedPath`. */
  locator: PluginInterface | undefined;

  /** The plugin whose `tryImport` named the file; it parses one that no plugin supports by its extension. */
  namedBy: PluginInterface | undefined;
};

type LoadedPluginModuleResult = {
  module: unknown;
  triedPaths: string[];
  resolvedPath: string;
};

type LoadedModuleResult = {
  module: Record<string, unknown>;
  triedPaths: string[];
  resolvedPath: string;
};

/** What Context loads without being told of a plugin: JSON itself, and a script by loading the plugin for it. */
function isScriptOrData(extension: string): boolean {
  return extension === '.json' || SCRIPT_MODULE_EXTENSIONS.has(extension);
}

function importParseCacheKey(options: ImportOptions): string {
  return options.type === undefined ? '' : `type:${options.type}`;
}

function pluginModuleOptionsCacheKey(options: string | null): string {
  return options === null ? 'null' : `string:${options}`;
}

async function importJsonModule(absoluteFilePath: string): Promise<Record<string, unknown>> {
  const parsed = JSON.parse(await readFile(absoluteFilePath, 'utf8')) as unknown;
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const result: Record<string, unknown> = { default: parsed };
    for (const [key, value] of Object.entries(parsed)) {
      result[key] = value;
    }
    return result;
  }
  return { default: parsed };
}

export interface ContextOptions {
  /** Hash classes for module output */
  module?: boolean;

  /**
   * From docs:
   * "Changes compilation mode so dynamic content
   * is output as CSS variables, and changes
   * the runtime module to generate CSS patches."
   *
   * @todo - Change this behavior to "live expressions"
   * i.e. change compilation to always be static, but
   * generate a separate module for calculated CSS variables.
   */
  dynamic?: boolean;

  /*
   * The mode options (these three and the scope/import modes below) set here are
   * global: they win over every document's own settings (DESIGN-DECISIONS C19).
   */
  mathMode?: MathMode;
  unitMode?: UnitMode;
  functionMode?: FunctionMode;
  unresolvedBuiltins?: UnresolvedBuiltinsMode;

  /** See LessOptions.allowOverloadedImport. Enforcement pending its definition. */
  allowOverloadedImport?: boolean;
  allowApplySelectors?: ApplySelectorKind[];
  processImports?: boolean;
  disableScriptModules?: boolean;

  /**
   * @deprecated Use `disableScriptModules` instead.
   */
  disablePluginRule?: boolean;

  /** Directories to search to resolve files */
  searchPaths?: string[];

  /**
   * Whether a mixin/detached-ruleset body leaks its inner variables and mixins
   * OUT into the caller scope (R9), so subsequent caller rules can reference /
   * call them. Legacy Less behavior; `strict` sets it `false`.
   *
   * @default false
   */
  allowLeakyScope?: boolean;

  /**
   * @deprecated Use `allowLeakyScope` instead. Retained as an alias: when
   * `leakyScope` is set and `allowLeakyScope` is not, `leakyScope` is used.
   */
  leakyScope?: boolean;

  /**
   * Whether a mixin-call / detached-ruleset / value-lambda BODY may resolve a
   * free variable, or call a mixin, in the ambient CALL SITE when its definition
   * scope cannot answer: no binding of that variable, or no mixin there that can
   * be called with those arguments (the legacy Less dynamic caller-read, R16, R20). `true` = legacy caller-read;
   * `false` = lexical/hermetic. Unset, the document's dialect decides: a legacy
   * `.less` document reads from the caller and a modern one does not (R19);
   * every other dialect is hermetic unless it is set. `strict` sets it `false`.
   *
   * @default undefined
   */
  allowCallerScope?: boolean;

  /**
   * Whether to bubble root-only at-rules (like @font-face, @keyframes)
   * to the root level when they're nested inside rulesets.
   *
   * @deprecated - a legacy Less feature; modern CSS allows nesting
   */
  bubbleRootAtRules?: boolean;

  /**
   * Suppress warnings (similar to Less's suppressWarnings option).
   * When true, warnings are collected but not emitted. Back-compat: this maps
   * to `warnings.silence: ['*']` in the unified processor.
   */
  suppressWarnings?: boolean;

  /**
   * Unified warnings processor config. Controls silencing, fatal promotion,
   * de-duplication, the per-code site cap and the display tier. Accepts either a
   * bare display tier (`'summary' | 'line' | 'frame'`) or the full config object.
   */
  warnings?: WarningsConfigInput;

  /**
   * Error-display config. Accepts either a bare display tier
   * (`'summary' | 'line' | 'frame'`) or `{ display }`. Default tier: `frame`.
   */
  errors?: ErrorsConfigInput;

  /**
   * Verbose output. Disables warning de-duplication/capping and skips the tail
   * summary — every warning surfaces.
   */
  verbose?: boolean;

  /** Quiet mode (suppress warning terminal output; collection is unaffected). */
  quiet?: boolean;

  /** Legacy deprecation ids to make fatal (mapped onto `deprecation/<id>` codes). */
  fatalDeprecations?: string[];

  /** Legacy deprecation ids to opt into early (mapped onto `deprecation/<id>` codes). */
  futureDeprecations?: string[];

  /**
   * Break on first error (stop processing after first error).
   * When false, errors are collected and processing continues.
   */
  breakOnError?: boolean;

  /** Output options; overrides any config-file setting. */
  output?: OutputOptions;

  /**
   * Lazily supplies an importer plugin after path resolution proves a module
   * extension needs one. This keeps heavyweight optional runtimes out of
   * plugin-free parse/eval paths.
   */
  loadPluginForExtension?(extension: string): Promise<PluginInterface | undefined> | PluginInterface | undefined;

  /**
   * How this render moves into the script sandbox when it reaches a script
   * boundary; passed to the script plugin's `import` / `importPlugin`. Set by
   * the compiler per render.
   */
  scriptSandbox?: ScriptSandboxRoute;

  /** Whether Less's inline JavaScript may run (ledger A25). Off by default. */
  javascriptEnabled?: boolean;

  /**
   * Awaited before a source file is parsed, so the settings it is about to read
   * (`sourceOptions`) can be prepared asynchronously first: the script sandbox
   * decodes the config chain a file needs only then.
   */
  prepareSource?: (filePath: string) => Promise<void> | void;

  /**
   * The settings that cover one source file, computed for its language (its
   * `styles.config` merged under the settings passed in; global settings under
   * its language's) — supplied by the host. Called once when the file is parsed
   * (`language` is the parsing plugin's name); the answer reaches that plugin's
   * `safeParse` and resolves the document's policy in place of this Context's
   * own mode options, over its dialect's defaults (DESIGN-DECISIONS C19).
   * `pluginSettings` are the parsing plugin's own settings
   * (`PluginInterface.ownSettings`), the lowest place the answer resolves from.
   */
  sourceOptions?(
    filePath: string,
    language: string,
    pluginSettings?: Readonly<Record<string, unknown>>
  ): SourceSettings | undefined;

  /**
   * Per-tree transient serialization data threaded from the parser (source-anchored
   * comment/whitespace runs). Seeded onto the render {@link Context} and read
   * back at emit time.
   */
  trivia?: TriviaMap;

  /**
   * Source `[start, end)` ranges of comments lifted to standalone `Comment` nodes;
   * the render-time trivia view hides these so they aren't double-emitted.
   */
  liftedCommentRanges?: ReadonlyArray<readonly [number, number]>;
}

/**
 * The flat, fully-resolved option set read on the eval fast path. Every field is
 * present (no `undefined`), so a read-site is a single property access —
 * `context.options.unitMode` — with no `?? document ?? default` chain and
 * no per-read merge. Resolved once per document when the document is parsed
 * (its policy), and shared by every document that resolves to the same values;
 * entering a document swaps one pointer, so no cost is paid on an option read.
 */
export interface ResolvedOptions {
  mathMode: MathMode;
  unitMode: UnitMode;
  functionMode: FunctionMode;
  unresolvedBuiltins: UnresolvedBuiltinsMode;
  allowLeakyScope: boolean;
  allowCallerScope: boolean;
  bubbleRootAtRules: boolean;
  processImports: boolean;
}

/**
 * Ultimate fallbacks — used only when neither the compile config, the source's
 * settings nor its dialect supplied a value.
 */
const OPTION_DEFAULTS: ResolvedOptions = {
  mathMode: 'parens-division',
  unitMode: 'preserve',
  functionMode: 'preserve',
  unresolvedBuiltins: 'off',
  allowLeakyScope: false,
  allowCallerScope: false,
  bubbleRootAtRules: false,
  processImports: true
};

/**
 * Resolved-option input to {@link resolveOptions}: a partial resolved set plus the
 * deprecated `leakyScope` alias, which resolves into `allowLeakyScope`.
 */
type OptionInput = Partial<ResolvedOptions> & {
  /** @deprecated alias of `allowLeakyScope`. */
  leakyScope?: boolean;
};

/**
 * The settings a host scopes to one source file: the modes by their canonical
 * names, the selector policies, plus any dialect-specific spelling its plugin
 * reads (Less `strictUnits`).
 */
export type SourceOptions = Readonly<OptionInput & {
  allowExtendSelectors?: ExtendSelectorKind[];
  allowApplySelectors?: ApplySelectorKind[];
} & Record<string, unknown>>;

/** What a host supplies for one source file ({@link ContextOptions.sourceOptions}). */
export interface SourceSettings {
  readonly options: SourceOptions;

  /**
   * The `styles.config` file the settings were read from, with what that file
   * alone sets for the source's language, so a plugin can name the file in a
   * diagnostic about a value it set.
   */
  readonly configFile?: { readonly path: string; readonly options: Readonly<Record<string, unknown>> };
}

/**
 * Resolve one source's option set with a SINGLE precedence (DESIGN-DECISIONS
 * C19): the settings that cover the source; else its dialect's own default;
 * else the hard default. The settings a host supplies for a source are already
 * computed for its language (its global settings under its language settings),
 * so nothing is layered over them here. This is the one place the precedence is
 * defined.
 */
export function resolveOptions(
  settings: OptionInput | undefined,
  dialect?: OptionInput
): Readonly<ResolvedOptions> {
  return Object.freeze({
    mathMode: settings?.mathMode ?? dialect?.mathMode ?? OPTION_DEFAULTS.mathMode,
    unitMode: settings?.unitMode ?? dialect?.unitMode ?? OPTION_DEFAULTS.unitMode,
    functionMode: settings?.functionMode ?? dialect?.functionMode ?? OPTION_DEFAULTS.functionMode,
    unresolvedBuiltins: settings?.unresolvedBuiltins ?? dialect?.unresolvedBuiltins ?? OPTION_DEFAULTS.unresolvedBuiltins,

    /* `leakyScope` is the deprecated alias of `allowLeakyScope`: the new name wins
     * within a tier, else the alias, before the next precedence tier. */
    allowLeakyScope: settings?.allowLeakyScope ?? settings?.leakyScope
      ?? dialect?.allowLeakyScope ?? dialect?.leakyScope ?? OPTION_DEFAULTS.allowLeakyScope,
    allowCallerScope: settings?.allowCallerScope ?? dialect?.allowCallerScope ?? OPTION_DEFAULTS.allowCallerScope,
    bubbleRootAtRules: settings?.bubbleRootAtRules ?? dialect?.bubbleRootAtRules ?? OPTION_DEFAULTS.bubbleRootAtRules,
    processImports: settings?.processImports ?? dialect?.processImports ?? OPTION_DEFAULTS.processImports
  });
}

export interface DocumentContextOptions extends ContextOptions {
  isModule?: boolean;

  file?: {
    /** Filename, e.g. "main.jess" */
    name: string;

    /** Absolute directory containing the file (no filename) */
    path: string;

    /** Absolute file path (directory + filename) */
    fullPath: string;

    /** Full file contents (recommended for code-frames) */
    source?: string;

    /**
     * Length of text injected ahead of the authored file in `source` (Less
     * `banner`/`globalVars`). Source maps subtract it; absent means none.
     */
    sourceOffset?: number;

    /**
     * End of the authored file in `source` when text is injected after it (Less
     * `modifyVars`). Source maps stop there; absent means the end of `source`.
     */
    sourceEnd?: number;
  };

  /**
   * The plugin that parsed this document; it gets first dibs at resolving imports.
   */
  plugin?: PluginInterface;
}

export { DocumentContext, documentTriviaOf };

/** The source facts of the active canonical document. */
export type SourceContext = Pick<DocumentContext, 'options' | 'file' | 'plugin'>;
type DiagnosticFile = NonNullable<DocumentContextOptions['file']>;

function isAsyncDocumentWork<T>(value: T | Promise<T>): value is Promise<T> {
  return value instanceof Promise;
}

/**
 * A stylesheet's key: five characters hashed from its path relative to the
 * working directory, with `/` separators, so it is the same on every machine
 * and in every compile, and an edit to the file does not change it (owner
 * 2026-12-24). A file outside the working directory is keyed by its `../` path,
 * one on another Windows drive, which has no relative path, by its name, and a
 * source with no path by a fixed key. Among 300 stylesheets the odds that any
 * two share a key are about 1 in 1,300 (36^5 keys).
 *
 * @todo - Append file (module) hash after class name
 */
export const generateId = (filePath = ''): string => hashKey(portablePath(filePath), 5);

/**
 * This is the context object used for evaluation.
 *
 * @note
 * Most of context represents "state" while evaluating.
 * There should only ever be one Context singleton per parse & evaluation.
 */
export class Context {
  readonly plugins: PluginInterface[];

  /** Where a namespaced built-in was reported for not computing ({@link unresolvedWatch}), so a call reports once. */
  unresolvedBuiltinSites: Set<string> | undefined = undefined;

  /** Whether some document reports such a call, so a value a reference reaches says whose it is. */
  tracksReachedOwner = false;

  /** The document that wrote the value a reference has reached ({@link reachingOwner}). */
  reachedOwner: DocumentContext | undefined = undefined;

  /** Whether a read looks up the document that wrote a root variable's value: for its policy, or for {@link reachedOwner}. */
  readsValueOwners = false;

  readonly opts: Omit<ContextOptions, keyof ResolvedOptions>
    & Readonly<Pick<ContextOptions, keyof ResolvedOptions>>;

  private _documentContext: DocumentContext | undefined;

  /** Each distinct resolved policy once, so documents that agree share one object. */
  private readonly policies = new Map<string, Readonly<ResolvedOptions>>();

  /** The first document parsed, which every later one is compared with ({@link mixedPolicies}). */
  private firstDocument: DocumentContext | undefined;

  /**
   * Whether this session's documents differ in policy or value evaluator. Until
   * one does, nothing a document wrote needs its own policy looked up, so a
   * single-policy render pays one field read where a lookup would go.
   */
  mixedPolicies = false;
  private readonly loadedImportCache = new Map<string, Promise<LoadedImportResult> | LoadedImportResult>();
  private readonly pluginPathCache = new Map<string, Promise<ResolvedPathResult> | ResolvedPathResult>();
  private readonly pluginModuleCache = new Map<string, Promise<LoadedPluginModuleResult> | LoadedPluginModuleResult>();
  private readonly moduleCache = new Map<string, Promise<LoadedModuleResult> | LoadedModuleResult>();
  private readonly pluginCacheIds = new WeakMap<PluginInterface, number>();
  private nextPluginCacheId = 0;

  /**
   * Flat, fully-resolved options for the currently-active source context — the one
   * place to read a resolved option (`context.options.unitMode`). Every field is
   * present, so there is no `??` and no per-read merge. Context source switches
   * keep it shared with the active document context;
   * consumers must not assign it directly. See {@link ResolvedOptions}.
   */
  private _options: Readonly<ResolvedOptions>;

  /** Immutable view of the resolved policy for the currently active source. */
  get options(): Readonly<ResolvedOptions> {
    return this._options;
  }

  private _evaluator?: ValueEvaluator;

  /**
   * Canonical AST-v2 value evaluator: the active document's own plugin's
   * (`PluginInterface.valueEvaluator`), else the one registered here. Its
   * concrete registry is assembled outside core (`@jesscss/fns`), while
   * Context owns the per-render execution state and lifetime.
   */
  get evaluator(): ValueEvaluator | undefined {
    return this._documentContext?.plugin?.valueEvaluator ?? this._evaluator;
  }

  /** Register the value evaluator for documents whose plugin supplies none. */
  registerValueEvaluator(evaluator: ValueEvaluator): void {
    this._evaluator = evaluator;
  }

  /** Dialect-owned function capability for canonical AST rendering. */
  pluginHost?: PluginHost;

  /** Active canonical AST source identity, independent of legacy tree state. */
  get documentContext(): SourceContext | undefined {
    return this._documentContext;
  }

  /**
   * Absolute path of the render's ENTRY file, when one is known. Legacy Less
   * plugins report diagnostics relative to it (`this.currentFileInfo.entryPath`).
   */
  get entryFilePath(): string {
    const entry = this.document ? this.documentContexts.get(this.document) : undefined;
    return entry?.file?.fullPath ?? '';
  }

  /** Active source facts for resolver, diagnostics, and file-reading consumers. */
  get sourceContext(): SourceContext | undefined {
    return this._documentContext;
  }

  private pluginCacheKey(plugin: PluginInterface | undefined): string {
    if (!plugin) {
      return '';
    }
    let id = this.pluginCacheIds.get(plugin);
    if (id === undefined) {
      id = ++this.nextPluginCacheId;
      this.pluginCacheIds.set(plugin, id);
    }
    return `${plugin.name}:${id}`;
  }

  private loadedImportCacheKey(importPath: string, importOptions: ImportOptions): string {
    const source = this.sourceContext;
    const file = source?.file;
    const sourceKey = file?.fullPath ?? file?.path ?? process.cwd();
    const mustLoad = importOptions.mustLoad === true ? '\0must-load' : '';
    return `${sourceKey}\0${this.pluginCacheKey(source?.plugin)}\0${importPath}\0${importParseCacheKey(importOptions)}${mustLoad}`;
  }

  private moduleCacheKey(importPath: string, importOptions: ImportOptions): string {
    const source = this.sourceContext;
    const file = source?.file;
    const sourceKey = file?.fullPath ?? file?.path ?? process.cwd();
    return `${sourceKey}\0${this.pluginCacheKey(source?.plugin)}\0${importPath}\0${importParseCacheKey(importOptions)}`;
  }

  private pluginPathCacheKey(importPath: string): string {
    const source = this.sourceContext;
    const file = source?.file;
    const sourceKey = file?.fullPath ?? file?.path ?? process.cwd();
    return `${sourceKey}\0${this.pluginCacheKey(source?.plugin)}\0${importPath}`;
  }

  private pluginModuleCacheKey(plugin: PluginInterface, resolvedPath: string, options: string | null): string {
    return `${this.pluginCacheKey(plugin)}\0${resolvedPath}\0${pluginModuleOptionsCacheKey(options)}`;
  }

  private parsedSourceTreeKey(plugin: PluginInterface, resolvedPath: string): string {
    return `${this.pluginCacheKey(plugin)}\0${resolvedPath}`;
  }

  /**
   * Collected errors during safeParse/safeRender.
   * Only populated when using safe methods.
   */
  errors: ErrorDiagnostic[] = [];

  /**
   * An error-severity diagnostic fails the compile, whichever phase recorded it
   * (owner 2026-10-16: "compiling stops on the first error", "if the diagnostic
   * treats it as an error, then no it doesn't succeed"; ledger P47). Throws the
   * first one recorded. Something that must not fail the build is a warning.
   */
  failOnRecordedError(): void {
    if (this.errors[0] !== undefined) {
      throw makeJessErrorFromDiagnostic(this.errors[0]);
    }
  }

  /**
   * Record an evaluation error and go on, for a compile that collects them
   * (`breakOnError: false`, ledger P45). A body evaluated more than once
   * reports the same error once.
   */
  recordError(error: JessError): void {
    if (!this.hasErrorAt(error, true)) {
      this.errors.push(toDiagnostic(error));
    }
  }

  /** Whether an error is already recorded at the place `error` points at, or with `same`, this very error. */
  hasErrorAt(error: JessError, same = false): boolean {
    return this.errors.some(seen => seen.line === error.line && seen.column === error.column && seen.filePath === error.filePath
      && (!same || (seen.code === error.code && seen.reason === error.reason)));
  }

  /*
   * Warning rows deliberately stay columnar until a public result or renderer
   * asks for them. A warning is an expected compiler event—not an exception—so
   * eval must not allocate a JessError and then another diagnostic object just
   * to retain it. Parser/plugin boundaries may still hand us their public
   * WarningDiagnostic objects; those are copied into these scalar columns.
   */
  private readonly _warningCodes: string[] = [];
  private readonly _warningPhases: Phase[] = [];
  private readonly _warningMessages: string[] = [];
  private readonly _warningReasons: string[] = [];
  private readonly _warningFixes: string[] = [];
  private readonly _warningNotes: Array<string | undefined> = [];
  private readonly _warningFiles: Array<DiagnosticFile | undefined> = [];
  private readonly _warningFilePaths: Array<string | undefined> = [];
  private readonly _warningSources: Array<string | undefined> = [];
  private readonly _warningOffsets: number[] = [];
  private readonly _warningLines: number[] = [];
  private readonly _warningColumns: number[] = [];
  private readonly _warningEndLines: Array<number | undefined> = [];
  private readonly _warningEndColumns: Array<number | undefined> = [];
  private _warningsSnapshot?: WarningDiagnostic[];

  /**
   * Public compatibility view. Materialization is intentionally a boundary
   * operation: normal compile throughput reads {@link warningCount} instead.
   */
  get warnings(): WarningDiagnostic[] {
    if (this._warningsSnapshot === undefined) {
      const includeLines = this.warnConfig.display === 'frame' || this.warnConfig.verbose;
      const rows: WarningDiagnostic[] = [];
      for (let index = 0; index < this._warningCodes.length; index++) {
        const source = this._warningSources[index];
        const authored = this._warningFiles[index];
        const offset = this._warningOffsets[index]!;
        const file = authored !== undefined && source !== undefined && offset >= 0 ? fileAt(authored, source, offset) : authored;
        const location = source !== undefined && offset >= 0
          ? lineColAt(source, offset, file)
          : undefined;
        const line = location?.line ?? this._warningLines[index]!;
        const column = location?.column ?? this._warningColumns[index]!;
        rows.push({
          code: this._warningCodes[index]!,
          phase: this._warningPhases[index]!,
          message: this._warningMessages[index]!,
          reason: this._warningReasons[index]!,
          fix: this._warningFixes[index]!,
          note: this._warningNotes[index] ?? (file === authored ? undefined : INJECTED_TEXT_NOTE),
          file: file === undefined
            ? undefined
            : {
                name: file.name,
                path: file.path,
                fullPath: file.fullPath
              },
          filePath: this._warningFilePaths[index],
          line,
          column,
          endLine: this._warningEndLines[index],
          endColumn: this._warningEndColumns[index],
          lines: includeLines ? extractRelevantLines(source, line, 1, file) : undefined
        });
      }
      this._warningsSnapshot = rows;
    }
    return this._warningsSnapshot;
  }

  /** Number of admitted warning rows without forcing public materialization. */
  get warningCount(): number {
    return this._warningCodes.length;
  }

  /** Lazily-resolved warnings config (folded from compile options). */
  private _warnConfig?: ResolvedWarningsConfig;

  /** Lazily-resolved error-display config (folded from compile options). */
  private _errorsConfig?: ResolvedErrorsConfig;

  /** Per-code de-dup / cap / summary bookkeeping. */
  private readonly _warnStats = new Map<string, CodeWarnStats>();

  /** Guards {@link finalizeWarnings} idempotency. */
  private _warningsFinalized = false;

  /** While set, warnings are dropped, except a fatal one: a compile run again keeps the first run's (serialize.ts `serializeHolding`). */
  warningsMuted = false;

  /** The resolved warnings config, computed once from the compile options. */
  private get warnConfig(): ResolvedWarningsConfig {
    if (!this._warnConfig) {
      this._warnConfig = resolveWarningsConfig({
        warnings: this.opts.warnings,
        suppressWarnings: this.opts.suppressWarnings,
        verbose: this.opts.verbose,
        fatalDeprecations: this.opts.fatalDeprecations,
        futureDeprecations: this.opts.futureDeprecations
      });
    }
    return this._warnConfig;
  }

  /** The resolved error-display config, computed once from the compile options. */
  get errorsConfig(): ResolvedErrorsConfig {
    if (!this._errorsConfig) {
      this._errorsConfig = resolveErrorsConfig(this.opts.errors);
    }
    return this._errorsConfig;
  }

  /**
   * The unified warnings entry point. Accepts a {@link JessError} (from
   * `WARN.x(...)`) or an already-normalized {@link WarningDiagnostic} and
   * applies, in order: silencing, fatal promotion, then de-duplication +
   * per-code site capping. It normalizes to a display diagnostic only after the
   * warning survives those policy decisions.
   *
   * Pass `options.code` to override the diagnostic code used for matching /
   * dedup / summary (e.g. deprecations routed as `deprecation/<id>`).
   */
  warn(warning: JessError | WarningDiagnostic, options?: { code?: string }): void {
    const code = options?.code ?? warning.code;
    if (warnCodeMatchesAny(code, this.warnConfig.silence)) {
      return;
    }
    const source = warning instanceof JessError
      ? warning.source ?? warning.fileObj?.source
      : undefined;
    const file = warning instanceof JessError ? warning.fileObj : undefined;
    const line = warning.line;
    const column = warning.column;
    if (!this.admitWarning(code, warning.phase, `${warning.filePath ?? ''}:${line}:${column}`, () => warning.message)) {
      return;
    }
    this.appendWarning(
      code,
      warning.phase,
      warning.message,
      warning.reason,
      warning.fix,
      warning.note,
      file,
      warning.filePath,
      source,
      -1,
      line,
      column,
      warning.endLine,
      warning.endColumn
    );
  }

  /**
   * Record a Jess-originated warning at an AST node without allocating a
   * JessError or WarningDiagnostic. Template strings and source line/column are
   * resolved only after warning policy admits the row; lines/frame remain lazy.
   */
  warnAtNode(
    templateCode: JessErrorCode,
    phase: Phase,
    node: object,
    meta: Record<string, unknown>,
    options?: { code?: string; note?: string }
  ): void {
    const code = options?.code ?? templateCode;
    if (warnCodeMatchesAny(code, this.warnConfig.silence)) {
      return;
    }

    /* Read the inline span slot, and only past the silence gate: a silenced
     * warning must construct nothing (V8-ARCH #10). */
    const file = this.sourceContext?.file;
    const source = file?.source;
    const offset = source === undefined ? NO_SPAN : sourceStartOf(node);
    const site = offset >= 0
      ? `${file?.fullPath ?? ''}:@${offset}`
      : `${file?.fullPath ?? ''}:1:1`;
    if (!this.admitWarning(code, phase, site, () => resolveTemplate(templateCode, meta).summary)) {
      return;
    }
    const template = resolveTemplate(templateCode, meta);
    this.appendWarning(
      code,
      phase,
      template.summary,
      template.reason,
      template.fix,
      options?.note,
      file,
      file?.fullPath,
      source,
      offset,
      1,
      1,
      undefined,
      undefined
    );
  }

  private admitWarning(
    code: string,
    phase: Phase,
    site: string,
    fatalMessage: () => string
  ): boolean {
    const cfg = this.warnConfig;
    if (warnCodeMatchesAny(code, cfg.fatal)) {
      const message = fatalMessage();
      const error = new Error(`${message}\n\nThis is only an error because you've set ${code} to be fatal.\n`
        + 'Remove this setting if you need to keep using this feature.');
      error.name = 'FatalWarningError';
      throw error;
    }
    if (this.warningsMuted || !cfg.limitRepetition || cfg.verbose) {
      return !this.warningsMuted;
    }
    let stats = this._warnStats.get(code);
    if (!stats) {
      stats = {
        phase,
        emittedSites: new Set<string>(),
        suppressedSites: new Set<string>(),
        suppressedCount: 0
      };
      this._warnStats.set(code, stats);
    }
    if (stats.emittedSites.has(site) || stats.emittedSites.size >= cfg.maxSitesPerCode) {
      stats.suppressedCount++;
      stats.suppressedSites.add(site);
      return false;
    }
    stats.emittedSites.add(site);
    return true;
  }

  private appendWarning(
    code: string,
    phase: Phase,
    message: string,
    reason: string,
    fix: string,
    note: string | undefined,
    file: DiagnosticFile | undefined,
    filePath: string | undefined,
    source: string | undefined,
    offset: number,
    line: number,
    column: number,
    endLine: number | undefined,
    endColumn: number | undefined
  ): void {
    this._warningCodes.push(code);
    this._warningPhases.push(phase);
    this._warningMessages.push(message);
    this._warningReasons.push(reason);
    this._warningFixes.push(fix);
    this._warningNotes.push(note);
    this._warningFiles.push(file);
    this._warningFilePaths.push(filePath);
    this._warningSources.push(source);
    this._warningOffsets.push(offset);
    this._warningLines.push(line);
    this._warningColumns.push(column);
    this._warningEndLines.push(endLine);
    this._warningEndColumns.push(endColumn);
    this._warningsSnapshot = undefined;
  }

  /**
   * Route a deprecation warning through {@link warn} with the canonical
   * `deprecation/<id>` code, so `warnings.silence`/`fatal` `deprecation/*`
   * wildcards (and legacy `fatalDeprecations`) apply uniformly.
   */
  warnDeprecation(deprecation: Deprecation, warning: JessError | WarningDiagnostic): void {
    this.warn(warning, { code: `deprecation/${deprecation.id}` });
  }

  /**
   * Append one tail-summary {@link WarningDiagnostic} per code that had
   * suppressed repeats/over-cap sites. Skipped entirely under `verbose`.
   * Idempotent — safe to call from every result-assembly path.
   */
  finalizeWarnings(): void {
    if (this._warningsFinalized) {
      return;
    }
    this._warningsFinalized = true;
    if (this.warnConfig.verbose) {
      return;
    }
    for (const [code, stats] of this._warnStats) {
      if (stats.suppressedCount > 0) {
        const summary = makeSuppressionSummary(code, stats);
        this.appendWarning(
          summary.code,
          summary.phase,
          summary.message,
          summary.reason,
          summary.fix,
          summary.note,
          undefined,
          summary.filePath,
          undefined,
          -1,
          summary.line,
          summary.column,
          summary.endLine,
          summary.endColumn
        );
      }
    }
  }

  /** Canonical parsed document for the AST-v2 execution route. */
  document?: Stylesheet;

  /**
   * Per-session source identity for canonical AST documents. AST nodes stay
   * plain source facts; the render session carries the file/plugin context
   * required by the retained Context resolver when an import enters a child
   * document.
   */
  private readonly documentContexts = new Map<Stylesheet, DocumentContext>();

  /** The document that parsed each node, filled by {@link fileOfNode} on the first diagnostic that asks. */
  private readonly nodeDocuments = new WeakMap<object, DocumentContext>();

  /** How many of {@link documentContexts}, in the order they entered, {@link nodeDocuments} covers. */
  private indexedDocuments = 0;

  /**
   * Deferred executable bodies retain the source document that introduced
   * them into this session. This is session provenance, not AST metadata: the
   * same canonical body can be placed in more than one render frame without a
   * node mutation, parser walk, or secondary source tree.
   */
  private readonly documentBodyContexts = new WeakMap<object, DocumentContext>();

  private _id: string | undefined;

  /** The compiled stylesheet's key ({@link generateId}), the same at compile time as at run time. */
  get id(): string {
    return (this._id ??= generateId(this.entryFilePath));
  }

  private _classMap: Map<string, string> | undefined;
  get classMap() {
    return (this._classMap ??= new Map());
  }

  constructor(opts: ContextOptions = {}, plugins?: PluginInterface[]) {
    this.opts = opts;

    /* The policy outside any document; entering a document swaps in its own. */
    this._options = this.policyFor(undefined, undefined);
    this.plugins = plugins ?? [];
  }

  /** Full resolved path -> canonical parsed document (legacy Rules during migration or AST v2 Stylesheet). */
  sourceTrees = new Map<string, ParsedDocument>();

  /** Every file or URL the compile read, in the order they were first read. */
  readonly loadedFiles = new Set<string>();

  /** Set before a render to record what each import it evaluates resolved to. Unset, nothing is recorded. */
  importTargets?: ImportTargets;
  private readonly parsedSourceTrees = new Map<string, ParsedDocument>();

  /** The plugin that located each document read here, `undefined` for the disk: a plugin can supply a file that is also on disk. */
  private readonly documentLocators = new WeakMap<ParsedDocument, PluginInterface | undefined>();

  /**
   * One document's policy (DESIGN-DECISIONS C19): the settings the host supplies
   * for the source, else this Context's own mode options, over its dialect's
   * defaults, resolved once when the document is parsed. Documents that resolve
   * to the same values share one frozen object, so entering one is a pointer
   * compare when nothing changes.
   */
  private policyFor(
    settings: SourceOptions | undefined,
    dialectDefaults: Readonly<Partial<ResolvedOptions>> | undefined
  ): Readonly<ResolvedOptions> {
    const resolved = resolveOptions(settings ?? this.opts, dialectDefaults);
    const key = Object.values(resolved).join('\0');
    const known = this.policies.get(key);
    if (known !== undefined) {
      return known;
    }
    this.policies.set(key, resolved);
    return resolved;
  }

  /**
   * Runs one inline JavaScript expression, or says why this compile cannot. Set
   * when a document that holds one loads ({@link prepareInlineJavaScript}).
   */
  inlineJavaScript?: InlineJavaScript | { readonly reason: string; readonly fix: string };

  /**
   * Gets the runtime of inline JavaScript ready, so evaluating it need not wait:
   * the script plugin's, which moves this render into the sandbox first. Whether
   * it may run is `javascriptEnabled` (ledger A25) and `disableScriptModules`.
   */
  private async prepareInlineJavaScript(): Promise<void> {
    if (this.opts.javascriptEnabled !== true) {
      this.inlineJavaScript = { reason: 'it is off unless a compile turns it on.', fix: 'Set `javascriptEnabled: true`, or write a function in a JavaScript file and load it with `@use`.' };
    } else if (this.opts.disableScriptModules || this.opts.disablePluginRule) {
      this.inlineJavaScript = { reason: SCRIPT_MODULES_DISABLED_MESSAGE, fix: 'Stop setting disableScriptModules for this compile.' };
    } else {
      const plugin = await this.pluginModuleLoaderFor('.js');
      this.inlineJavaScript = await plugin?.inlineJavaScript?.(this.opts.scriptSandbox)
        ?? { reason: 'no script plugin is installed.', fix: 'Install @jesscss/plugin-js where the compiler is installed (beside @jesscss/jess or less).' };
    }
  }

  /** Record the parser/source identity once, when an AST document enters this session. */
  private rememberDocumentContext(
    document: Stylesheet,
    filePath: string,
    source: string | undefined,
    plugin: PluginInterface,
    policy: Readonly<ResolvedOptions>,
    sourceOffset?: number,
    sourceEnd?: number
  ): void {
    const documentContext = new DocumentContext(policy, {
      file: {
        name: path.basename(filePath),
        path: path.dirname(filePath),
        fullPath: filePath,
        ...(source === undefined ? {} : { source }),
        ...(sourceOffset ? { sourceOffset } : {}),
        ...(sourceEnd === undefined ? {} : { sourceEnd })
      },
      plugin
    });
    attachDocumentFacts(documentContext, triviaMapOf(document));
    this.documentContexts.set(document, documentContext);

    /* Each `:is()` / `:where()` item the parse kept because it is not a selector warns where it is written. */
    const forgiven = forgivenSelectorItemsOf(document);
    if (forgiven.length > 0) {
      void this.withSourceOwner(documentContext, () => {
        for (const { item, written } of forgiven) {
          this.warnAtNode('css/forgiving-selector-item', 'parse', item, { item: written === '' ? 'An empty item' : `\`${written}\`` });
        }
      });
    }
    const deprecated = document._deprecated;
    if (deprecated !== undefined) {
      void this.withSourceOwner(documentContext, () => {
        for (const { id, written, at } of deprecated) {
          this.warnAtNode(id === 'variable-in-unknown-value' ? 'parse/variable-as-text' : 'parse/deprecated-syntax', 'parse', at, deprecatedSpelling(id, written), { code: `deprecation/${id}` });
        }
      });
    }

    /*
     * A document's root definitions and variable values can be reached from
     * any other document (an import splices them into the importer's frame),
     * so each records the document it is written in, once: its math answers
     * that document's policy wherever it is read (DESIGN-DECISIONS C19).
     */
    for (const statement of document.rules) {
      if (statement.type === 'MixinDefinition' || statement.type === 'Ruleset') {
        this.documentBodyContexts.set(statement.rules, documentContext);
      } else if (statement.type === 'VariableDeclaration') {
        this.documentBodyContexts.set(statement.value, documentContext);
      }
    }
    const first = this.firstDocument ??= documentContext;
    if (first.options !== policy || first.plugin?.valueEvaluator !== plugin.valueEvaluator) {
      this.mixedPolicies = true;
    }
    this.tracksReachedOwner ||= policy.unresolvedBuiltins !== 'off';
    this.readsValueOwners = this.mixedPolicies || this.tracksReachedOwner;
  }

  /**
   * Run work with the source identity of a canonical AST document active.
   * The Context resolver, option cache, diagnostics and plugin priority all
   * remain one session-owned path.
   */
  withDocument<T>(document: Stylesheet, run: () => T | Promise<T>): T | Promise<T> {
    return this.withSourceOwner(this.documentContexts.get(document), run);
  }

  /** The plugin that parsed a document of this session. */
  pluginOf(document: Stylesheet): PluginInterface | undefined {
    return this.documentContexts.get(document)?.plugin;
  }

  /**
   * Dispatch a rendered URL target to the plugin that parsed the active
   * document. The entry/source paths are provenance facts already retained by
   * this Context; this does not perform resolution, loading, or parsing.
   */
  transformUrl(value: string, quoted: boolean, kind: NonNullable<UrlTransformRequest['kind']> = 'url'): string {
    const document = this.sourceContext;
    const transform = document?.plugin?.transformUrl;
    if (!transform) {
      return value;
    }
    return transform.call(document.plugin, this.urlRequest(document, value, quoted, kind)) ?? value;
  }

  /**
   * The URL option the active document's plugin would add to an escaped `url()`
   * body `value`, which an escaped string does not get ({@link Plugin.escapedUrlSkips}).
   */
  escapedUrlSkips(value: string): string | undefined {
    const document = this.sourceContext;
    const skips = document?.plugin?.escapedUrlSkips;
    return document === undefined || skips === undefined ? undefined : skips.call(document.plugin, this.urlRequest(document, value, false, 'url'));
  }

  private urlRequest(document: SourceContext, value: string, quoted: boolean, kind: NonNullable<UrlTransformRequest['kind']>): UrlTransformRequest {
    const entry = this.document ? this.documentContexts.get(this.document) : undefined;
    return {
      value,
      quoted,
      kind,
      ...(document.file?.fullPath === undefined ? {} : { fromFilePath: document.file.fullPath }),
      ...(entry?.file?.fullPath === undefined ? {} : { entryFilePath: entry.file.fullPath })
    };
  }

  /**
   * Associate one deferred callable body with an already-known document.
   * Import execution supplies the document identity explicitly because the
   * lexical splice publishes its callable facts before entering that document's
   * active Context scope.
   */
  rememberDocumentBody(document: Stylesheet, body: object): void {
    const owner = this.documentContexts.get(document);
    if (owner) {
      this.documentBodyContexts.set(body, owner);
    }
  }

  /**
   * Execute a deferred callable body in the source scope that introduced it.
   * The promise branch deliberately retains the scope until that body has
   * completed its own async imports or IO, then restores the caller scope.
   */
  withDocumentBody<T>(body: object, run: () => T | Promise<T>): T | Promise<T> {
    return this.withSourceOwner(this.documentBodyContexts.get(body), run);
  }

  /** Opaque source identity carried by render-local frames/bindings. */
  currentSourceOwner(): object | null {
    return this._documentContext ?? null;
  }

  /** Run a deferred render activation in its recorded source identity. */
  withSourceOwner<T>(owner: object | null | undefined, run: () => T | Promise<T>): T | Promise<T> {
    if (!(owner instanceof DocumentContext)) {
      return run();
    }
    const previous = this._documentContext;
    const previousOptions = this._options;
    this._documentContext = owner;
    this._options = owner.options;
    try {
      const result = run();
      if (isAsyncDocumentWork(result)) {
        return result.finally(() => {
          this._documentContext = previous;
          this._options = previousOptions;
        });
      }
      this._documentContext = previous;
      this._options = previousOptions;
      return result;
    } catch (error) {
      this._documentContext = previous;
      this._options = previousOptions;
      throw error;
    }
  }

  /** The source owner that authored a callable body, if one is known. */
  sourceOwnerForBody(body: object): object | null {
    return this.documentBodyContexts.get(body) ?? this._documentContext ?? null;
  }

  /**
   * The file that wrote a parsed node, or undefined for a node no document holds.
   * A diagnostic asks this, so the cost is one walk of each document the first time
   * a diagnostic is raised after it entered, and nothing on a compile that raises none.
   */
  fileOfNode(node: object): DocumentContext['file'] | undefined {
    if (this.indexedDocuments < this.documentContexts.size) {
      let position = 0;
      for (const [document, owner] of this.documentContexts) {
        if (position++ >= this.indexedDocuments) {
          recordNodeOwner(document, owner, this.nodeDocuments);
        }
      }
      this.indexedDocuments = this.documentContexts.size;
    }
    return this.nodeDocuments.get(node)?.file;
  }

  /** The document that recorded `body` (a root definition's body or a root variable's value), if one did. */
  bodyOwner(body: object): DocumentContext | undefined {
    return this.documentBodyContexts.get(body);
  }

  /**
   * The resource an import path names from the current document. A path written
   * inside a remote document is relative to that document's URL, never a local
   * file — `/etc/x.less` in `https://h/a.less` is `https://h/etc/x.less` — so a
   * fetched document reaches only what its own host serves.
   */
  private importTarget(importPath: string): string {
    const importer = this.sourceContext?.file?.fullPath;
    if (importer === undefined || !EXTERNAL_IMPORT_SPECIFIER.test(importer) || EXTERNAL_IMPORT_SPECIFIER.test(importPath)) {
      return importPath;
    }
    const target = new URL(importPath, importer);

    /** A one-letter "scheme" (`C:/x.less`) is a drive path, not a relative reference. */
    if (target.origin !== new URL(importer).origin) {
      throw new Error(`Import "${importPath}" in ${importer} does not name a resource on its host.`);
    }
    return target.href;
  }

  /**
   * Whether a plugin opts in to loading this import. Only an external specifier
   * needs a claim; unclaimed, it stays a CSS terminal unless it `mustLoad`. A
   * plugin refuses one by throwing, with its own reason.
   */
  private async isClaimed(importPath: string, mustLoad: boolean): Promise<boolean> {
    if (!EXTERNAL_IMPORT_SPECIFIER.test(importPath)) {
      return true;
    }
    const currentDirectory = this.sourceContext?.file?.path ?? process.cwd();
    const { searchPaths = [] } = this.opts;
    for (const plugin of this.pluginsInOrder()) {
      if (await plugin.canResolveImport?.(importPath, currentDirectory, searchPaths, mustLoad)) {
        return true;
      }
    }
    return false;
  }

  /** The plugins in the order every question about an import is asked: the importing document's, then the others as listed. */
  private pluginsInOrder(): readonly PluginInterface[] {
    const importer = this.sourceContext?.plugin;
    return importer ? [...new Set([importer, ...this.plugins])] : this.plugins;
  }

  /** The name to look for: what the first plugin that renames it answers (`renameImport`), else the one written. The entry file is no import. */
  private renamedImport(importPath: string): string {
    if (this.sourceContext !== undefined && !EXTERNAL_IMPORT_SPECIFIER.test(importPath)) {
      for (const plugin of this.pluginsInOrder()) {
        const renamed = plugin.renameImport?.(importPath);
        if (renamed !== undefined) {
          return renamed;
        }
      }
    }
    return importPath;
  }

  /** The source text at a located path: what the plugin that located it supplies, else the disk. */
  readSource(resolvedPath: string, locator: PluginInterface | undefined): Promise<string> {
    this.loadedFiles.add(resolvedPath);
    return locator?.getSource?.(resolvedPath) ?? readSourceFile(resolvedPath);
  }

  /**
   * Every path a document names — `@import`, `(inline)`, `data-uri()`, `@use`,
   * `@plugin` — is resolved here, so the remote-document rebase holds for all.
   *
   * A plugin may first rename it (`renameImport`), as an alias does.
   *
   * 1. The importing document's plugin does not support the extension and another
   *    does: that file, exactly as written.
   * 2. Otherwise, or when it is not there: the names each plugin would try
   *    (`tryImport`), the importing document's plugin first.
   * 3. When no plugin would try it: the file as written.
   *
   * @param importPath - The bare import path e.g. `@import "foo";` in a .less file.
   * @param inFull - A script, a data file or a file a function reads is only ever named in full.
   */
  private async _getPath(importPath: string, inFull = false): Promise<ResolvedPathResult> {
    importPath = this.renamedImport(this.importTarget(importPath));
    const importer = this.sourceContext?.plugin;
    const currentDirectory = this.sourceContext?.file?.path ?? process.cwd();
    const { searchPaths = [] } = this.opts;
    const plugins = this.pluginsInOrder();
    const request: ImportRequest = { specifier: importPath, importer: importer?.name };
    const triedPaths: string[] = [];
    let locator: PluginInterface | undefined;
    let namedBy: PluginInterface | undefined;

    /** The first of `names` that is a file: one a plugin locates, else one on disk. */
    const find = async (names: string[]): Promise<string | null> => {
      let paths = names;

      /** Each plugin resolves what the one before it answered. */
      for (const plugin of plugins) {
        paths = await plugin.resolve?.(paths, currentDirectory, searchPaths, request) ?? paths;
      }
      triedPaths.push(...paths);
      for (const plugin of plugins) {
        const located = await plugin.locate?.(paths, currentDirectory);
        if (located) {
          locator = plugin;
          return located;
        }
      }
      return locateFile(paths, currentDirectory);
    };

    const written = path.extname(importPath);
    const supports = (plugin: PluginInterface) => plugin.supportedExtensions?.includes(written) === true;

    /** A URL is one resource, and a language without `tryImport` writes its own files in full. */
    const asWritten = inFull || EXTERNAL_IMPORT_SPECIFIER.test(importPath)
      || (importer && supports(importer) ? !importer.tryImport : isScriptOrData(written) || plugins.some(supports));
    let finalPath = asWritten ? await find([importPath]) : null;
    let tried = asWritten;
    for (const plugin of inFull || EXTERNAL_IMPORT_SPECIFIER.test(importPath) ? [] : plugins) {
      if (finalPath) {
        break;
      }
      const names = plugin.tryImport?.(request)?.filter(name => !asWritten || name !== importPath);
      tried ||= names !== undefined;
      if (names && names.length > 0) {
        finalPath = await find(names);
        namedBy = plugin;
      }
    }
    if (!tried) {
      finalPath = await find([importPath]);
    }

    if (!finalPath) {
      throw ERR.importNotFound({
        meta: { specifier: importPath, from: currentDirectory }
      });
    }

    /*
     * A path on disk drops its `?query`/`#fragment`, and one a plugin supplied
     * is the name it gave. A URL keeps its query: it is part of which resource
     * the server returns, so it is part of the identity. Its extension comes from
     * its path, not its host or query.
     */
    const isUrl = EXTERNAL_IMPORT_SPECIFIER.test(finalPath);
    const normalizedFinalPath = isUrl ? finalPath.split('#')[0]! : locator ? finalPath : finalPath.split(/[?#]/)[0]!;
    const ext = path.extname(isUrl ? new URL(normalizedFinalPath, 'file:///').pathname : normalizedFinalPath);
    const friendlyPath = isUrl ? normalizedFinalPath : path.relative(process.cwd(), normalizedFinalPath);

    if (!ext && !locator && !inFull) {
      throw new Error(`File "${friendlyPath}" not supported`);
    }

    return {
      triedPaths,
      resolvedPath: normalizedFinalPath,
      friendlyPath,
      ext,
      locator,
      namedBy
    };
  }

  /** The plugin that parses a source: the one named `type`, else the one for its extension, else `fallback`. */
  private findParserPlugin(type?: string, extension?: string, fallback?: PluginInterface): PluginInterface {
    const plugins = this.pluginsInOrder();

    if (type) {
      const plugin = plugins.find(plugin => plugin.name === type);
      if (!plugin) {
        throw new Error(`Plugin "${type}" not found`);
      }
      if (!plugin.safeParse) {
        throw new Error(`Plugin "${type}" does not support parsing`);
      }
      return plugin;
    }

    if (extension || fallback) {
      const plugin = plugins.find(plugin => plugin.supportedExtensions?.includes(extension ?? '') && plugin.safeParse) ?? fallback;
      if (!plugin) {
        throw new Error(`No plugin found for extension "${extension}"`);
      }
      return plugin;
    }

    throw new Error('No plugin type or extension specified');
  }

  /**
   * Normalize parser plugins through the retained Context dispatcher. A plugin
   * returns one canonical Stylesheet result; callers never select a second
   * parser/load route themselves.
   */
  private parseSource(
    plugin: PluginInterface,
    filePath: string,
    source: string,
    importOptions?: ImportOptions
  ): { result: ISafeParseResult; settings: SourceOptions | undefined } {
    if (!plugin.safeParse) {
      throw new Error(`Plugin "${plugin.name}" does not support parsing`);
    }
    const supplied = this.opts.sourceOptions?.(filePath, plugin.name, plugin.ownSettings);
    const settings = supplied?.options;
    const result = plugin.safeParse(filePath, source, {
      compilerOptions: this.opts,
      sourceOptions: settings,
      sourceConfigFile: supplied?.configFile,
      importOptions
    });
    return { result, settings };
  }

  async getTree(importPath: string, importOptions: ImportOptions = {}) {
    const importer = this.sourceContext?.plugin;
    const { resolvedPath, triedPaths, friendlyPath, ext, locator, namedBy } = await this._getPath(importPath);
    const { type } = importOptions;

    /** A document read here answers only an import the same plugin located. */
    const cached = (node: ParsedDocument | undefined) =>
      node && (!this.documentLocators.has(node) || this.documentLocators.get(node) === locator)
        ? { node, triedPaths, resolvedPath }
        : undefined;

    /** A path-only seed answers for the plugin that supports the extension; any other document is looked up by its parser below. */
    const supporter = type === undefined ? this.pluginsInOrder().find(candidate => candidate.supportedExtensions?.includes(ext)) : undefined;
    const seed = supporter && this.sourceTrees.get(resolvedPath);
    const seeded = seed && (this.pluginOf(seed) ?? supporter) === supporter ? cached(seed) : undefined;
    if (seeded) {
      return seeded;
    }

    /** No plugin supports the file: the one that named it parses it, but never a script. What a plugin supplied is in the importing document's language. */
    const plugin = this.findParserPlugin(type, ext, (locator || !isScriptOrData(ext) ? namedBy : undefined) ?? (locator && importer));
    const parsedSourceKey = this.parsedSourceTreeKey(plugin, resolvedPath);
    const parsed = cached(this.parsedSourceTrees.get(parsedSourceKey));
    if (parsed) {
      return parsed;
    }

    const source = await this.readSource(resolvedPath, locator);
    const loading = plugin.loadParser?.();
    if (loading) {
      await loading;
    }

    /* Only a host that prepares sources waits here: a render outside the sandbox goes straight on. */
    if (this.opts.prepareSource) {
      await this.opts.prepareSource(resolvedPath);
    }
    const { result: parseResult, settings } = this.parseSource(plugin, resolvedPath, source, importOptions);

    // Collect normalized errors and warnings from plugin
    this.errors.push(...parseResult.errors);
    for (const warning of parseResult.warnings) {
      this.warn(warning);
    }

    /*
     * Stop on a parse error, whether or not the parser recovered from it and
     * returned its document. Collecting diagnostics (`breakOnError: false`)
     * goes on with that document, so the rest of the sheet is still checked
     * (P45, owner 2026-10-09), and the compile fails at the end.
     */
    if (this.opts.breakOnError !== false) {
      this.failOnRecordedError();
    }

    const document = parseResult.document;
    if (document) {
      if (!this.document) {
        this.document = document;
      }
      this.rememberDocumentContext(document, resolvedPath, source, plugin, this.policyFor(settings, parseResult.dialectDefaults));
      if (holdsInlineJavaScript(document)) {
        await this.prepareInlineJavaScript();
      }

      this.documentLocators.set(document, locator);
      this.parsedSourceTrees.set(parsedSourceKey, document);
      if (type === undefined) {
        this.sourceTrees.set(resolvedPath, document);
      }
      return {
        node: document,
        triedPaths,
        resolvedPath
      };
    }

    /*
     * A parser diagnostic already explains why no document exists. Even when
     * collection mode is enabled, downstream import/eval cannot proceed
     * without a document; rethrow that exact diagnostic instead of adding a
     * misleading unsupported-file error.
     */
    if (parseResult.errors.length > 0) {
      throw makeJessErrorFromDiagnostic(parseResult.errors[0]!);
    }

    // No tree and no errors means unsupported file
    const notSupportedError = new Error(`File "${friendlyPath}" not supported`);
    if (this.opts.breakOnError !== false) {
      throw notSupportedError;
    }

    // Add error for unsupported file
    this.errors.push({
      code: 'parse/unsupported-file',
      phase: 'parse',
      message: notSupportedError.message,
      reason: `The file "${friendlyPath}" is not supported by any available plugin.`,
      fix: 'Ensure the file has a supported extension or specify a plugin type.',
      filePath: resolvedPath,
      line: 1,
      column: 1
    });
    return {
      node: null,
      triedPaths,
      resolvedPath
    };
  }

  /**
   * Load a stylesheet import through the existing plugin dispatcher. External
   * identifiers are deliberately opt-in: without a plugin that claims one,
   * they stay CSS terminals and Context never attempts a network read. A
   * claiming plugin still uses the ordinary resolve/locate/source/parse path.
   */
  async loadImport(importPath: string, importOptions: ImportOptions = {}) {
    const cacheKey = this.loadedImportCacheKey(importPath, importOptions);
    const cached = this.loadedImportCache.get(cacheKey);
    if (cached !== undefined || this.loadedImportCache.has(cacheKey)) {
      return cached;
    }
    const loading = this.loadImportUncached(importPath, importOptions);
    this.loadedImportCache.set(cacheKey, loading);
    try {
      const loaded = await loading;
      this.loadedImportCache.set(cacheKey, loaded);
      return loaded;
    } catch (error) {
      this.loadedImportCache.delete(cacheKey);
      throw error;
    }
  }

  private async loadImportUncached(importPath: string, importOptions: ImportOptions = {}) {
    const target = this.importTarget(importPath);
    const mustLoad = importOptions.mustLoad === true;
    if (await this.isClaimed(target, mustLoad)) {
      return this.getTree(target, importOptions);
    }

    /** No plugin loads it, and it has no CSS meaning, so it cannot stay a CSS `@import` either. */
    if (mustLoad) {
      throw new Error(
        `No plugin loads ${target}, and this import cannot stay a CSS @import. `
        + 'Remote imports need @jesscss/plugin-remote-import with the host on its allow list.'
      );
    }
    return undefined;
  }

  /**
   * The text of an `(inline)` import, read the way `@import` reads a source: an
   * external specifier must be claimed (unclaimed, there is nothing to inline,
   * so it is missing), and the plugin that located the path reads it. A file
   * path drops its `?query`/`#fragment`; a URL keeps its query. Returns the
   * text as the file it resolved to, which source maps name as its source.
   */
  async readInlineImport(importPath: string): Promise<{ name: string; path: string; fullPath: string; source: string }> {
    const target = this.importTarget(importPath);
    if (!(await this.isClaimed(target, true))) {
      throw ERR.importNotFound({
        meta: { specifier: importPath, from: this.sourceContext?.file?.path ?? process.cwd() }
      });
    }
    const { resolvedPath, locator } = await this._getPath(EXTERNAL_IMPORT_SPECIFIER.test(target) ? target : target.split(/[?#]/)[0]!);
    return {
      name: path.basename(resolvedPath),
      path: path.dirname(resolvedPath),
      fullPath: resolvedPath,
      source: await this.readSource(resolvedPath, locator)
    };
  }

  /**
   * Public path resolution for import nodes that need source-path lookups
   * without triggering parse/eval.
   */
  async resolveImportPath(importPath: string) {
    return this._getPath(importPath);
  }

  /**
   * Read a file's raw bytes, resolving the path through the same plugin file
   * manager the import subsystem uses (`_getPath`: expand → resolve → locate,
   * honoring search paths). Used by file-reading functions like `data-uri()`
   * and `image-size()` so they never touch raw `fs` for path resolution.
   *
   * A `#fragment` or `?query` suffix is stripped before resolution. A path that
   * locates to a URL is never read: as in Less 4.x, these functions read local
   * files only, so it is missing and `data-uri()` keeps its `url()` fallback.
   */
  async readBinary(importPath: string): Promise<Uint8Array> {
    const cleanPath = importPath.split(/[?#]/)[0]!;
    const { resolvedPath } = await this._getPath(cleanPath, true);
    if (EXTERNAL_IMPORT_SPECIFIER.test(resolvedPath)) {
      throw ERR.importNotFound({
        meta: { specifier: importPath, from: this.sourceContext?.file?.path ?? process.cwd() }
      });
    }
    this.loadedFiles.add(resolvedPath);
    return readFile(resolvedPath);
  }

  /**
   * Parse a string content directly using the appropriate plugin
   */
  async parseString(content: string, options: {
    filePath?: string;
    type?: string;
    extension?: string;

    /** See `DocumentContextOptions.file.sourceOffset`. */
    sourceOffset?: number;

    /** See `DocumentContextOptions.file.sourceEnd`. */
    sourceEnd?: number;
  } = {}) {
    const { filePath, type, extension, sourceOffset, sourceEnd } = options;

    /* `extension` comes with or without its dot ('.less' or 'less'). */
    const virtualPath = filePath || `virtual${extension?.startsWith('.') ? extension : `.${extension || 'jess'}`}`;
    const ext = extension || path.extname(virtualPath);

    const plugin = this.findParserPlugin(type, ext);
    const loading = plugin.loadParser?.();
    if (loading) {
      await loading;
    }
    const { result, settings } = this.parseSource(plugin, virtualPath, content);
    if (sourceOffset || sourceEnd !== undefined) {
      const owner = { sourceOffset, sourceEnd };
      result.errors = result.errors.map(error => inAuthoredFile(error, content, owner));
      result.warnings = result.warnings.map(warning => inAuthoredFile(warning, content, owner));
    }
    this.errors.push(...result.errors);
    for (const warning of result.warnings) {
      this.warn(warning);
    }

    /* As in `getTree`: stop on a parse error unless collecting diagnostics. */
    if (this.opts.breakOnError !== false) {
      this.failOnRecordedError();
    }
    const document = result.document;
    if (!document) {
      if (result.errors.length > 0) {
        /*
         * Collection mode retains the diagnostic, but a caller asking for a
         * document still needs the structured parser failure—not a generic
         * secondary error with no source provenance.
         */
        throw makeJessErrorFromDiagnostic(result.errors[0]!);
      }
      throw new Error('Failed to parse content');
    }
    if (!this.document) {
      this.document = document;
    }
    this.rememberDocumentContext(
      document,
      virtualPath,
      content,
      plugin,
      this.policyFor(settings, result.dialectDefaults),
      sourceOffset,
      sourceEnd
    );
    if (holdsInlineJavaScript(document)) {
      await this.prepareInlineJavaScript();
    }

    return {
      node: document,
      resolvedPath: virtualPath
    };
  }

  /**
   *
   * @param importPath
   * @param importOptions
   */
  async getModule(importPath: string, importOptions: ImportOptions = {}): Promise<LoadedModuleResult> {
    const cacheKey = this.moduleCacheKey(importPath, importOptions);
    const cached = this.moduleCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }
    const loading = this.getModuleUncached(importPath, importOptions);
    this.moduleCache.set(cacheKey, loading);
    try {
      const loaded = await loading;
      this.moduleCache.set(cacheKey, loaded);
      return loaded;
    } catch (error) {
      this.moduleCache.delete(cacheKey);
      throw error;
    }
  }

  private async getModuleUncached(importPath: string, importOptions: ImportOptions = {}): Promise<LoadedModuleResult> {
    refuseRemoteModule(this.importTarget(importPath));
    const { resolvedPath, triedPaths, friendlyPath, ext } = await this._getPath(importPath, true);
    refuseRemoteModule(resolvedPath);
    const isJsonImport = ext === '.json';
    const isScriptModuleImport = SCRIPT_MODULE_EXTENSIONS.has(ext);
    const { type } = importOptions;

    const plugins = this.pluginsInOrder();

    if (!type && isJsonImport) {
      this.loadedFiles.add(resolvedPath);
      return {
        module: await importJsonModule(resolvedPath),
        triedPaths,
        resolvedPath
      };
    }

    let plugin = type ? undefined : plugins.find(plugin => plugin.import && plugin.canImportModule?.(resolvedPath) === true);

    /* A module a dialect provides, such as `#less`, is part of the compiler, not a script of the project's. */
    if (isScriptModuleImport && !plugin?.packageModule && (this.opts.disableScriptModules || this.opts.disablePluginRule)) {
      throw new Error(SCRIPT_MODULES_DISABLED_MESSAGE);
    }

    if (type) {
      plugin = plugins.find(plugin => plugin.name === type);
      if (!plugin) {
        throw new Error(`Plugin "${type}" not found`);
      }
      if (!plugin.import) {
        throw new Error(`Plugin "${type}" can't import modules`);
      }
    }

    if (!plugin) {
      /* A dialect that has just said no to the file parses its extension: a stylesheet, never a module. */
      plugin = plugins.find(plugin => plugin.supportedExtensions?.includes(ext) && plugin.import && !(plugin.canImportModule && plugin.safeParse));
      if (!plugin) {
        plugin = await this.opts.loadPluginForExtension?.(ext);
        if (plugin && !this.plugins.includes(plugin)) {
          this.plugins.push(plugin);
        }
        if (plugin && (!plugin.supportedExtensions?.includes(ext) || !plugin.import)) {
          plugin = undefined;
        }
      }
      if (!plugin) {
        if (isScriptModuleImport) {
          throw new Error(SCRIPT_RUNTIME_MISSING_MESSAGE);
        }
        if (plugins.some(plugin => plugin.safeParse && plugin.supportedExtensions?.includes(ext))) {
          throw new Error(`"${friendlyPath}" is a stylesheet, not a module. Load it with \`@compose\`, or \`@-compose\` in a .jess file.`);
        }
        throw new Error(`File "${friendlyPath}" not supported`);
      }
    }
    if (plugin.sandboxesScripts && (this.opts.disableScriptModules || this.opts.disablePluginRule)) {
      throw new Error(SCRIPT_MODULES_DISABLED_MESSAGE);
    }

    this.loadedFiles.add(resolvedPath);
    const module = await plugin.import!(resolvedPath, this.opts.scriptSandbox);
    if (!module) {
      throw new Error(`File "${friendlyPath}" not supported`);
    }

    return {
      module,
      triedPaths,
      resolvedPath
    };
  }

  /**
   * Resolve a `@plugin` specifier. Less lets a plugin be named without an
   * extension (`@plugin "../plugins/breakpoints"`), and the stylesheet
   * candidate expansion the dialect supplies looks for `.less`, never a script.
   * Script extensions are therefore tried FIRST for an extensionless specifier,
   * with the literal spelling last so an explicit path still wins.
   */
  private async _getPluginPath(importPath: string): Promise<ResolvedPathResult> {
    const cacheKey = this.pluginPathCacheKey(importPath);
    const cached = this.pluginPathCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }
    const loading = this.getPluginPathUncached(importPath);
    this.pluginPathCache.set(cacheKey, loading);
    try {
      const resolved = await loading;
      this.pluginPathCache.set(cacheKey, resolved);
      return resolved;
    } catch (error) {
      this.pluginPathCache.delete(cacheKey);
      throw error;
    }
  }

  private async getPluginPathUncached(importPath: string): Promise<ResolvedPathResult> {
    const candidates = path.extname(importPath) === ''
      ? [...Array.from(SCRIPT_MODULE_EXTENSIONS, ext => importPath + ext), importPath]
      : [importPath];
    const tried: string[] = [];
    let lastError: unknown;
    for (const candidate of candidates) {
      try {
        return await this._getPath(candidate, true);
      } catch (err) {
        tried.push(candidate);
        lastError = err;
      }
    }
    if (lastError instanceof JessError || lastError instanceof Error) {
      throw lastError;
    }
    throw new Error(`Plugin not found: ${importPath} (tried ${tried.join(', ')})`);
  }

  /** The plugin that loads an executable Plugin module of this extension, as {@link getPluginModule} selects it. */
  private async pluginModuleLoaderFor(ext: string): Promise<PluginInterface | undefined> {
    /* A plugin already here that loads it wins; only without one is a plugin for the extension loaded, and kept. */
    const plugin = this.pluginsInOrder().find(candidate => candidate.supportedExtensions?.includes(ext) && candidate.importPlugin)
      ?? await this.opts.loadPluginForExtension?.(ext);
    if (plugin && !this.plugins.includes(plugin)) {
      this.plugins.push(plugin);
    }
    return plugin && plugin.supportedExtensions?.includes(ext) && plugin.importPlugin ? plugin : undefined;
  }

  /** Where an executable Plugin module comes from, and the plugin that loads it, as {@link getPluginModule} finds them. */
  private async pluginModuleTarget(importPath: string) {
    refuseRemoteModule(this.importTarget(importPath));
    const resolved = await this._getPluginPath(importPath);
    refuseRemoteModule(resolved.resolvedPath);
    return { ...resolved, plugin: await this.pluginModuleLoaderFor(resolved.ext) };
  }

  /**
   * Whether the executable Plugin module `importPath` names loads, as
   * {@link getPluginModule} would load it, through a plugin that runs every
   * script in the sandbox (`sandboxesScripts`); false when it does not load.
   */
  sandboxesPluginScript(importPath: string): Promise<boolean> {
    return this.pluginModuleTarget(importPath).then(({ plugin }) => plugin?.sandboxesScripts === true, () => false);
  }

  /**
   * Load an executable Plugin module through the same Context-owned path and
   * extension dispatch used by ordinary modules. The active dialect adapter
   * interprets the returned module; Context does not know a dialect ABI.
   */
  async getPluginModule(importPath: string, options: string | null = null) {
    const { resolvedPath, triedPaths, friendlyPath, ext, plugin } = await this.pluginModuleTarget(importPath);
    if (!plugin?.importPlugin) {
      if (SCRIPT_MODULE_EXTENSIONS.has(ext)) {
        throw new Error(SCRIPT_RUNTIME_MISSING_MESSAGE);
      }
      throw new Error(`File "${friendlyPath}" is not supported as an executable plugin module.`);
    }
    const cacheKey = this.pluginModuleCacheKey(plugin, resolvedPath, options);
    const cached = this.pluginModuleCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }
    this.loadedFiles.add(resolvedPath);
    const loading = plugin.importPlugin(resolvedPath, options, this.opts.scriptSandbox).then(module => ({
      module,
      triedPaths,
      resolvedPath
    }));
    this.pluginModuleCache.set(cacheKey, loading);
    try {
      const loaded = await loading;
      this.pluginModuleCache.set(cacheKey, loaded);
      return loaded;
    } catch (error) {
      this.pluginModuleCache.delete(cacheKey);
      throw error;
    }
  }

  /**
   * Hash a CSS class name or not depending on the `module` setting
   *
   * @todo - do module files have different contexts, therefore different
   * hash maps?
   */
  hashClass(name: string) {
    /** Remove dot for mapping */
    name = name.slice(1);
    let lookup = this.classMap.get(name);
    if (lookup) {
      return `.${lookup}`;
    }
    let mapVal: string;
    if (this.opts.module) {
      mapVal = `${name}_${this.id}`;
    } else {
      mapVal = name;
    }
    this.classMap.set(name, mapVal);
    return `.${mapVal}`;
  }
}
