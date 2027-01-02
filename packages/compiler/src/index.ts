import * as path from 'path';
import * as fs from 'fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { configsAboveReadRoot, getConfigWithMeta, hostConfigsFor, prepareConfigsFor, type ConfigWithMeta } from './config.js';
import {
  Context,
  ImportTargets,
  type ContextOptions,
  type ErrorDiagnostic,
  type ExportRuntimeData,
  type WarningDiagnostic,
  JessError,
  toDiagnostic,
  evalErrorFrameFrom,
  WARN,
  Deprecation,
  type WarningsConfigInput,
  type ErrorsConfigInput,
  serialize,
  prepareStaticImports,
  type PreparedImports,
  type PluginInterface,
  type FinishedCss,
  type Position,
  type ScriptSandboxRoute,
  type SourceSettings
} from '@jesscss/core';
import type { Stylesheet } from '@jesscss/core/ast';
import {
  getOptions,
  applyStrictPreset,
  inferLanguage,
  type StylesConfig,
  type OutputOptions
} from 'styles-config';
import { outputDiagnostics } from './diagnostics.js';
import { printConversion } from './convert-to-jess.js';
import {
  createRenderProfile,
  finalizeRenderProfile,
  measureProfileAsync,
  measureProfileSync,
  type RenderProfile
} from './profile.js';
import {
  compilerModuleOf,
  engineReadRoots,
  fromEngine,
  packageInstalled,
  prewarmEngine,
  prewarmWhenInstalled,
  inScriptSandbox,
  routeRender,
  runInEngine,
  sandboxedCss,
  withColors,
  type CompilerModuleIdentity,
  type EngineCache,
  type EngineRequest,
  type EngineSource,
  type EngineMethod,
  type RenderInput,
  type RenderResult,
  type RenderStringOptions,
  type RoutedCall,
  type SafeRenderResult,
  type ConvertOptions,
  type JessConversion
} from './sandbox-route.js';

export type { ConvertedFile, ConvertOptions, JessConversion } from './sandbox-route.js';

export type { CompilerModuleIdentity } from './sandbox-route.js';
import { mergeConfig } from './merge-config.js';
import { packageRuntime } from './runtime-modules.js';

export type ConfigOptions = StylesConfig & {
  /** Output file path for matching against output config options */
  outputFile?: string;

  /** Suppress warnings (similar to Less's suppressWarnings option) */
  suppressWarnings?: boolean;

  /** Break on first error (stop processing after first error). Default: true */
  breakOnError?: boolean;

  /** Show detailed reason and fix in diagnostics. Default: false */
  verbose?: boolean;

  /**
   * Emit ANSI color and terminal hyperlinks in diagnostics. Default: only when
   * stderr is a terminal and NO_COLOR is unset.
   */
  colors?: boolean;

  /** Deprecation warnings of these types will cause an error to be thrown */
  fatalDeprecations?: Iterable<Deprecation>;

  /** Whether to limit repetition of deprecation warnings (max 5). Default: true */
  limitDeprecationRepetition?: boolean;

  /** Warning-display config (scalar tier or object). Default tier: `line`. */
  warnings?: WarningsConfigInput;

  /** Error-display config (scalar tier or object). Default tier: `frame`. */
  errors?: ErrorsConfigInput;
};

function thrownMessage(err: unknown): string {
  return err instanceof JessError
    ? err.message
    : err instanceof Error
      ? err.message
      : String(err);
}

async function readOptionalBinary(context: Context, specifier: string): Promise<Uint8Array | null> {
  try {
    return await context.readBinary(specifier);
  } catch (error) {
    if (error instanceof JessError && error.code === 'import/not-found') {
      return null;
    }
    throw error;
  }
}

/**
 * Build the `internal/unknown` diagnostic for a generic (non-`JessError`) error
 * that escaped eval. The eval dispatch stamps the offending node's source span
 * onto such errors; `evalErrorFrameFrom` recovers it so the diagnostic frames
 * the real line/column/source instead of the `1:1`/empty-frame fallback.
 */
function internalUnknownDiagnostic(
  err: unknown,
  errMsg: string,
  filePath: string | undefined,
  fallbackReason: string
): ErrorDiagnostic {
  const frame = evalErrorFrameFrom(err);
  return {
    code: 'internal/unknown',
    phase: 'eval',
    message: errMsg || 'Unknown error',
    reason: errMsg || fallbackReason,
    fix: 'Check the file and ensure it is valid.',
    filePath,
    line: frame?.line ?? 1,
    column: frame?.column ?? 1,
    lines: frame?.lines,
    ...(frame?.note === undefined ? {} : { note: frame.note })
  };
}

/** Whether a plugin that changes the finished CSS needs nested rules flattened. */
const needFlatCss = (plugins: readonly PluginInterface[]): boolean => plugins.some(plugin => plugin.needsFlatCss);

/** The normalized object form of the `output.sourceMap` option. */
type SourceMapConfig = Exclude<NonNullable<OutputOptions['sourceMap']>, boolean>;

/** The generated CSS plus, when source maps are on, the v3 map and its URL. */
export interface RenderedStylesheet {
  css: string;

  /** v3 source map JSON (external form), when source maps are enabled. */
  map?: string;

  /**
   * The external map's URL, basepath-stripped. The annotation names it, except
   * that `sourceMapFileInline` writes a `data:` URI and
   * `disableSourcemapAnnotation` writes nothing; it is returned either way.
   */
  sourceMapURL?: string;

  /** What the browser runtime module is generated from, when the stylesheet exports a variable (ledger A4). */
  runtime?: ExportRuntimeData;
}

const sourceMapConfig = (option: OutputOptions['sourceMap']): SourceMapConfig => (typeof option === 'object' ? option : {});

/** The files a source map is named after. */
type RenderFiles = Pick<ResolvedRenderConfig, 'filePath' | 'resolvedOutputFilePath'>;

type SourceMapNames = {
  readonly outputFilename: string;
  readonly basepath: string | undefined;
  readonly url: string | undefined;
};

/**
 * What a source map and the comment that names it are called.
 *
 * Sources are paths from the input file's directory, or from `sourceMapBasepath`
 * when that is given; the map's `file` is the output CSS name (`<input>.css` when none is
 * known); the annotation URL is `sourceMapURL`, else `sourceMapFilename`, else
 * that output name + `.map`, appended with no trailing newline;
 * `sourceMapFileInline` embeds the map as a base64 `data:` URI;
 * `disableSourcemapAnnotation` writes nothing; and empty output gets neither a
 * map nor an annotation. The basepath is stripped from the front of the
 * annotation URL too. The corpus
 * `sourcemaps*` fixtures (goldens and expected maps) pin these. The external
 * `.map` string is returned for callers that write it to disk — this compiler
 * has no file-writing CLI. Source-map generation is its own core entry, loaded
 * the first time a render asks for a map.
 */
function sourceMapNames(option: SourceMapConfig, inputFilePath: string | undefined, outputFilePath: string | undefined): SourceMapNames {
  const outputFilename = option.sourceMapOutputFilename
    ?? (outputFilePath === undefined
      ? (inputFilePath === undefined ? 'output.css' : `${path.basename(inputFilePath, path.extname(inputFilePath))}.css`)
      : path.basename(outputFilePath));
  const basepath = (option.sourceMapBasepath
    ?? (inputFilePath === undefined ? undefined : path.dirname(path.resolve(inputFilePath))))?.replace(/\\/g, '/');
  const url = option.sourceMapURL
    ?? option.sourceMapFilename?.replace(/\\/g, '/')
    ?? (option.sourceMapFullFilename === undefined ? undefined : path.basename(option.sourceMapFullFilename))
    ?? (inputFilePath === undefined && outputFilePath === undefined && option.sourceMapOutputFilename === undefined
      ? undefined
      : `${outputFilename}.map`);
  return { outputFilename, basepath, url };
}

/** The CSS with its map; empty CSS has none. */
async function withSourceMap(css: string, positions: Position[], option: SourceMapConfig, files: RenderFiles | undefined): Promise<FinishedCss> {
  if (css.length === 0) {
    return { css };
  }
  const { outputFilename, basepath } = sourceMapNames(option, files?.filePath, files?.resolvedOutputFilePath);
  const { buildAstSourceMap } = await import('@jesscss/core/sourcemap');
  return {
    css,
    map: JSON.stringify(buildAstSourceMap(css, positions, {
      outputFilename,
      sourceMapRootpath: option.sourceMapRootpath,
      sourceMapBasepath: basepath,
      outputSourceFiles: option.outputSourceFiles
    }))
  };
}

/** The CSS the plugins make of `output`, each in turn, with the comment that names its map, or holds it. */
async function finishCss(output: FinishedCss, plugins: readonly PluginInterface[], { sourceMap }: OutputOptions, files: RenderFiles | undefined): Promise<RenderedStylesheet> {
  for (const plugin of plugins) {
    if (plugin.postProcessCss) {
      output = await plugin.postProcessCss(output);
    }
  }
  const { css, map } = output;
  if (map === undefined || css.length === 0) {
    return { css };
  }
  const option = sourceMapConfig(sourceMap);
  const { basepath, url } = sourceMapNames(option, files?.filePath, files?.resolvedOutputFilePath);
  const { removeSourceMapBasepath } = await import('@jesscss/core/sourcemap');
  const sourceMapURL = url === undefined ? undefined : removeSourceMapBasepath(url, basepath);
  const annotationURL = option.sourceMapFileInline === true
    ? `data:application/json;base64,${Buffer.from(map, 'utf8').toString('base64')}`
    : sourceMapURL;
  const annotatedCss = option.disableSourcemapAnnotation !== true && annotationURL !== undefined
    ? `${css}/*# sourceMappingURL=${annotationURL} */`
    : css;

  return { css: annotatedCss, map, sourceMapURL };
}

/**
 * Context records a plugin diagnostic before it throws the corresponding
 * JessError. Public compiler result methods begin with that recorded list, so
 * only append the thrown conversion when it is a distinct diagnostic. This
 * preserves independent sites while avoiding a second copy of one parser (or
 * context-owned) failure.
 */
function sameDiagnosticSite(
  left: ErrorDiagnostic | WarningDiagnostic,
  right: ErrorDiagnostic | WarningDiagnostic
): boolean {
  return left.code === right.code
    && left.phase === right.phase
    && left.message === right.message
    && left.reason === right.reason
    && left.fix === right.fix
    && left.note === right.note
    && left.filePath === right.filePath
    && left.line === right.line
    && left.column === right.column;
}

function appendThrownJessDiagnostic(
  errors: ErrorDiagnostic[],
  warnings: WarningDiagnostic[],
  error: JessError
): void {
  const diagnostic = toDiagnostic(error);
  const target = error.severity === 'error' ? errors : warnings;
  if (!target.some(existing => sameDiagnosticSite(existing, diagnostic))) {
    target.push(diagnostic);
  }
}

/** The session's diagnostics with the one `err` a compile threw added. */
function thrownDiagnostics(
  context: Pick<Context, 'errors' | 'warnings'>,
  err: unknown,
  filePath: string | undefined,
  fallbackReason: string
): { errors: ErrorDiagnostic[]; warnings: WarningDiagnostic[] } {
  const errors: ErrorDiagnostic[] = [...context.errors];
  const warnings: WarningDiagnostic[] = [...context.warnings];
  if (err instanceof JessError) {
    appendThrownJessDiagnostic(errors, warnings, err);
  } else {
    errors.push(internalUnknownDiagnostic(err, thrownMessage(err), filePath, fallbackReason));
  }
  return { errors, warnings };
}

type PluginFactoryCacheKey = string;
type LazyPluginInterface = PluginInterface;
type ExecutablePluginInterface = PluginInterface & {
  importPlugin(absoluteFilePath: string, options?: string | null, route?: ScriptSandboxRoute): Promise<unknown>;
};
type PluginFactoryRecord = {
  name: string;
  create: (overrideConfig?: JsPluginConfig & { runtimeApi?: string }) => PluginInterface;
};

type JsPluginConfig = {
  allowHttp?: boolean;
  allowNetHosts?: string[];
  jsReadRoot?: string;
};

export type CompilerPluginContext = {
  filePath?: string;
  configFilePath?: string;
  effectiveConfig: ConfigOptions;
  activeOptions: Record<string, unknown>;
  resolvedOutputFilePath?: string;
  language?: string;
  resolutionBaseDir?: string;
  optionsFor(language?: string): Record<string, unknown>;

  /**
   * The options `configFilePath` alone sets (empty when no config file was
   * found), so a plugin can name that file when one of its values is invalid.
   */
  configFileOptionsFor(language?: string): Record<string, unknown>;
};

export type CompilerHooks = {
  defaultPlugins?(context: CompilerPluginContext): readonly PluginInterface[];
  normalizeConfiguredPlugin?(plugin: PluginInterface, context: CompilerPluginContext): PluginInterface;

  /**
   * Rewrite the entry source before it is parsed. The object form keeps the
   * authored source unchanged at `sourceOffset`, with any injected text ahead
   * of it and after it, so source maps still point into, and embed, the file as
   * written.
   */
  prepareSource?(
    source: string,
    context: CompilerPluginContext
  ): string | { source: string; sourceOffset: number };
  scriptPluginSpecifier?: string | false;
  scriptPluginResolveFrom?: string | URL;
};

type ResolvedRenderConfig = {
  filePath?: string;
  configFilePath?: string;
  effectiveConfig: ConfigOptions;
  activeOptions: Record<string, unknown>;
  resolvedOutputFilePath?: string;
  jsPluginConfig: JsPluginConfig;
  printOptions: {
    collapseNesting?: OutputOptions['collapseNesting'];
    compress?: boolean;
    sourceMap?: OutputOptions['sourceMap'];
  };

  /** Dialect of this render's entry source; selects the built-in fn set. */
  language?: string;
  optionsFor(language?: string): Record<string, unknown>;
  configFileOptionsFor(language?: string): Record<string, unknown>;

  /** The compile modes passed to the compiler or the render; the Context's own. */
  explicitModes: NonNullable<StylesConfig['compile']>;

  /** The settings covering one source file; see `ContextOptions.sourceOptions`. */
  sourceOptions(filePath: string, language: string, pluginSettings?: Readonly<Record<string, unknown>>): SourceSettings;
};

const isSourceMapOption = (value: unknown): value is NonNullable<OutputOptions['sourceMap']> =>
  typeof value === 'boolean' || (typeof value === 'object' && value !== null);

/** The prepared entry source, and where the authored source sits in it. */
const preparedSourceOf = (
  prepared: string | { source: string; sourceOffset: number },
  authored: string
): { source: string; sourceOffset: number; sourceEnd?: number } =>
  typeof prepared === 'string'
    ? { source: prepared, sourceOffset: 0 }
    : { ...prepared, sourceEnd: prepared.sourceOffset + authored.length };

/**
 * Serialize accepts only `false | 'native' | 'compact' | 'concat'`; `collapseNesting: true`
 * is a deprecated alias for `'native'`. Normalize the config value here.
 */
const collapseNestingFor = (
  value: OutputOptions['collapseNesting']
): false | 'native' | 'compact' | 'concat' => (value === true ? 'native' : (value ?? false));

const createBaseConfig = (): ConfigOptions => ({
  compile: {},
  output: {},
  language: {}
});

function stableStringify(value: unknown): string {
  if (value == null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (!isObjectRecord(value)) {
    return JSON.stringify(value);
  }
  const entries = Object.keys(value)
    .sort()
    .map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
  return `{${entries.join(',')}}`;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function isPluginInterface(value: unknown): value is PluginInterface {
  return isObjectRecord(value) && typeof value.name === 'string';
}

function isExecutablePluginInterface(value: PluginInterface): value is ExecutablePluginInterface {
  return typeof value.importPlugin === 'function';
}

function getSearchPaths(options: Record<string, unknown>): string[] | undefined {
  if (Array.isArray(options.searchPaths)) {
    return options.searchPaths.filter((value): value is string => typeof value === 'string');
  }
  if (Array.isArray(options.paths)) {
    return options.paths.filter((value): value is string => typeof value === 'string');
  }
  return undefined;
}

const resolveFromModule = (specifier: string, moduleUrl: string | URL = import.meta.url): string | undefined => {
  try {
    return createRequire(moduleUrl).resolve(specifier);
  } catch (err: unknown) {
    if (err instanceof Error && 'code' in err && err.code === 'MODULE_NOT_FOUND') {
      return undefined;
    }
    throw err;
  }
};

const resolvePackageImportEntry = (specifier: string, moduleUrl: string | URL): string | undefined => {
  const resolvePackageJson = (requireFrom: NodeRequire) => {
    try {
      return requireFrom.resolve(`${specifier}/package.json`);
    } catch (err: unknown) {
      if (err instanceof Error && 'code' in err && err.code === 'MODULE_NOT_FOUND') {
        return undefined;
      }
      throw err;
    }
  };
  const packageJsonPath = resolvePackageJson(createRequire(moduleUrl));
  if (!packageJsonPath) {
    return undefined;
  }
  const packageRoot = path.dirname(packageJsonPath);
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')) as unknown;
  const moduleEntry = packageJson
    && typeof packageJson === 'object'
    && 'module' in packageJson
    && typeof packageJson.module === 'string'
    ? packageJson.module
    : undefined;
  const rootExport = packageJson
    && typeof packageJson === 'object'
    && 'exports' in packageJson
    && packageJson.exports
    && typeof packageJson.exports === 'object'
    && '.' in packageJson.exports
    ? packageJson.exports['.']
    : undefined;
  const rawImport = rootExport !== null && typeof rootExport === 'object' && 'import' in rootExport
    ? (rootExport as Record<string, unknown>).import
    : undefined;
  const exportImport = typeof rawImport === 'string' ? rawImport : undefined;
  const entry = moduleEntry ?? exportImport;
  if (!entry) {
    return undefined;
  }
  return path.resolve(packageRoot, entry);
};

const resolveJsReadRoot = (
  filePath: string | undefined,
  configFilePath: string | undefined,
  explicitReadRoot: string | undefined
): string => {
  if (explicitReadRoot) {
    return path.resolve(explicitReadRoot);
  }
  const entryRoot = filePath ? path.resolve(path.dirname(filePath)) : undefined;
  const configRoot = configFilePath ? path.resolve(path.dirname(configFilePath)) : undefined;
  if (entryRoot && configRoot) {
    if (entryRoot.startsWith(`${configRoot}${path.sep}`) || entryRoot === configRoot) {
      return configRoot;
    }
    if (configRoot.startsWith(`${entryRoot}${path.sep}`) || configRoot === entryRoot) {
      return entryRoot;
    }
    return configRoot.length < entryRoot.length ? configRoot : entryRoot;
  }
  return entryRoot ?? configRoot ?? process.cwd();
};

/**
 * Whether a source file's settings load its `styles.config` files. A config is
 * code, so none is loaded for a file in an installed package: compiling a
 * project never runs a dependency's config.
 */
const loadsConfig = (sourcePath: string): boolean =>
  path.isAbsolute(sourcePath) && !sourcePath.split(path.sep).includes('node_modules');

/** The files a render read (`RenderResult.loadedUrls`). */
const importedFiles = (context: Context): string[] => {
  const entry = path.resolve(context.entryFilePath);
  return [...context.loadedFiles].filter(file => file !== entry);
};

const getConsumerResolutionBaseDir = (
  filePath: string | undefined,
  configFilePath: string | undefined
): string | undefined => {
  if (filePath) {
    return path.dirname(filePath);
  }
  if (configFilePath) {
    return path.dirname(configFilePath);
  }
  return process.cwd();
};

export class Compiler {
  /**
   * The module and export of this compiler class. A render that reaches a
   * stylesheet script runs whole in the `@jesscss/plugin-js` sandbox, which
   * makes the same compiler from this. A subclass that declares its own runs
   * there as itself. This base class declares none, because its hooks are
   * functions the sandbox cannot make again: a render by it, or by a subclass
   * that declares none, is refused when it reaches a script.
   */
  static readonly moduleIdentity: CompilerModuleIdentity | undefined = undefined;

  /** @internal */
  public opts: ConfigOptions;
  private baseOptsNormalized: ConfigOptions;
  private configuredPluginFactoryCache = new Map<PluginFactoryCacheKey, Promise<PluginFactoryRecord>>();
  private jsPluginFactoryCache = new Map<PluginFactoryCacheKey, Promise<PluginFactoryRecord>>();
  private jsPluginProxyCache = new Map<PluginFactoryCacheKey, LazyPluginInterface>();

  /** The script plugin's compile engine per script-plugin config: one Deno process each. */
  private engines: EngineCache = new Map();

  /** Entries whose render reached a stylesheet script: they render in the engine directly. */
  private sandboxedEntries = new Set<string>();

  constructor(opts: ConfigOptions = {
      compile: {},
      output: {},
      language: {}
    },
  private readonly hooks: CompilerHooks = {}
  ) {
    this.opts = opts;
    this.baseOptsNormalized = mergeConfig(createBaseConfig(), opts);
  }

  private resolveEffectiveConfig(
    filePath?: string,
    renderOptions?: Partial<ConfigOptions>,
    parseInput: { language?: string; extension?: string } = {}
  ): ResolvedRenderConfig {
    const entryFolder: ConfigWithMeta = filePath ? getConfigWithMeta(path.dirname(filePath)) : { config: {} };
    const { config: loadedFileConfig, configFilePath } = entryFolder;
    const explicitConfig: ConfigOptions = mergeConfig(createBaseConfig(), this.baseOptsNormalized, renderOptions);
    const effectiveConfig: ConfigOptions = mergeConfig(createBaseConfig(), loadedFileConfig, explicitConfig);

    /*
     * Expand the `strict` convenience preset once, on the compile config, so the
     * non-mode option it sets (`allowOverloadedImport`) reaches the Context; the
     * modes it sets are read per source file, below. Individual options already
     * set always win.
     */
    if (effectiveConfig.compile?.strict) {
      effectiveConfig.compile = applyStrictPreset(effectiveConfig.compile);
    }

    /*
     * Compile settings resolve per source file (DESIGN-DECISIONS C19). A file's
     * settings are its nearest `styles.config` merged under the settings passed
     * to the compiler and the render, which win field by field (O13). On that
     * merge they are computed for the file's language: its language's defaults,
     * under the `compile` settings (the `strict` preset filling only what nothing
     * sets), under `language.<lang>`. The Context asks for them once per parsed
     * file, through `sourceOptions`; the compile modes passed in are its own
     * mode options only for a source it has no settings for.
     */
    const explicitModes = explicitConfig.compile ?? {};
    const sourceOptions = (
      sourcePath: string,
      sourceLanguage: string,
      pluginSettings?: Readonly<Record<string, unknown>>
    ): SourceSettings => {
      /*
       * A config file is code: none is loaded for a file in an installed
       * package, so compiling a project never runs a dependency's config.
       */
      const folder: ConfigWithMeta = sourcePath === filePath
        ? entryFolder
        : loadsConfig(sourcePath)
          ? getConfigWithMeta(path.dirname(sourcePath))
          : { config: {} };
      const params = { language: sourceLanguage, input: sourcePath };

      /*
       * ponytail: an invalid value is reported against the nearest config file
       * only when that file sets it itself; one a config above it sets names no
       * file. Pass every file with its own settings if that location is needed.
       */
      return {
        options: getOptions([folder.config, explicitConfig], { ...params, pluginOptions: pluginSettings }),
        configFile: folder.configFilePath === undefined
          ? undefined
          : { path: folder.configFilePath, options: getOptions(folder.ownConfig ?? {}, params) }
      };
    };
    const jsPluginConfig: JsPluginConfig = {
      jsReadRoot: resolveJsReadRoot(filePath, configFilePath, effectiveConfig.compile?.jsReadRoot)
    };
    let resolvedOutputFilePath: string | undefined = renderOptions?.outputFile;
    if (!resolvedOutputFilePath) {
      if (Array.isArray(effectiveConfig.output)) {
        // If output is an array, we need the expected output file path to match
      } else if (effectiveConfig.output && !Array.isArray(effectiveConfig.output) && effectiveConfig.output.file) {
        const dir = filePath ? path.dirname(filePath) : '.';
        const name = filePath ? path.basename(filePath, path.extname(filePath)) : 'output';
        resolvedOutputFilePath = path.join(dir, effectiveConfig.output.file.replace('{name}', name));
      } else if (renderOptions?.output && !Array.isArray(renderOptions.output) && 'file' in renderOptions.output && renderOptions.output.file) {
        const dir = filePath ? path.dirname(filePath) : '.';
        const name = filePath ? path.basename(filePath, path.extname(filePath)) : 'output';
        resolvedOutputFilePath = path.join(dir, renderOptions.output.file.replace('{name}', name));
      }
    }
    const configInputPath = filePath ?? (
      parseInput.extension
        ? `virtual${parseInput.extension.startsWith('.') ? parseInput.extension : `.${parseInput.extension}`}`
        : undefined
    );
    const activeOptions = getOptions(effectiveConfig, {
      language: parseInput.language,
      input: configInputPath,
      output: resolvedOutputFilePath
    });

    /*
     * The entry source's dialect: an explicit `language` wins, else the file (or
     * virtual `.ext`) extension, via the same map option resolution uses.
     */
    const language = parseInput.language ?? inferLanguage(configInputPath);

    /*
     * Resolve one `output` option, honored whether or not an `outputFile`
     * selects a specific array entry. Entries apply in order and a later one
     * wins, as the config's own entries do (styles-config `getMatchingOptions`):
     * a file-less entry applies to every output, a `file` entry to the output it
     * names. A render-time output follows the config's entries
     * (`arrayConcatCustomizer`), so it overrides them for EVERY key —
     * collapseNesting, compress, and sourceMap alike. Returns undefined when
     * nothing sets the key; the caller applies its own fallback.
     */
    const readOutput = <K extends keyof OutputOptions>(key: K): OutputOptions[K] | undefined => {
      const output = effectiveConfig.output;
      if (!Array.isArray(output)) {
        return output?.[key];
      }
      const isObj = (e: OutputOptions | undefined): e is OutputOptions =>
        !!e && typeof e === 'object';
      const dir = filePath ? path.dirname(filePath) : '.';
      const name = filePath ? path.basename(filePath, path.extname(filePath)) : 'output';
      const applies = (entry: OutputOptions): boolean => !('file' in entry) || (resolvedOutputFilePath !== undefined
        && path.join(dir, String(entry.file ?? '{name}.css').replace('{name}', name)) === resolvedOutputFilePath);
      const set = output.filter((e): e is OutputOptions => isObj(e) && key in e);
      const last = set.findLast(applies);
      if (last !== undefined || resolvedOutputFilePath) {
        return last?.[key];
      }

      /*
       * No target selects a `file` entry and no file-less entry sets the key:
       * a lone file entry's flag applies. Stay out of it when several file
       * entries disagree (fall to the default).
       */
      return set.length === 1 ? set[0]![key] : undefined;
    };

    /*
     * Resolve all three output options here. `compress` and `sourceMap` also
     * honor the less.js `language.less.*` shape surfaced on `activeOptions`;
     * `sourceMap` keeps its object form so the sub-options survive.
     */
    const lessSourceMap: unknown = activeOptions.sourceMap;
    const printOptions = {
      collapseNesting: readOutput('collapseNesting'),
      compress: readOutput('compress')
        ?? (typeof activeOptions.compress === 'boolean' ? activeOptions.compress : undefined),
      sourceMap: readOutput('sourceMap') ?? (isSourceMapOption(lessSourceMap) ? lessSourceMap : undefined)
    };

    return {
      filePath,
      configFilePath,
      effectiveConfig,
      activeOptions,
      resolvedOutputFilePath,
      jsPluginConfig,
      printOptions,
      language,
      explicitModes,
      sourceOptions,
      optionsFor: (targetLanguage?: string) =>
        getOptions(effectiveConfig, {
          language: targetLanguage,
          input: configInputPath,
          output: resolvedOutputFilePath
        }) as Record<string, unknown>,
      configFileOptionsFor: (targetLanguage?: string) =>
        getOptions(entryFolder.ownConfig ?? {}, {
          language: targetLanguage,
          input: configInputPath,
          output: resolvedOutputFilePath
        }) as Record<string, unknown>
    };
  }

  private getConfiguredPluginFactory(specifier: string): Promise<PluginFactoryRecord> {
    let factoryPromise = this.configuredPluginFactoryCache.get(specifier);
    if (!factoryPromise) {
      factoryPromise = import(specifier).then((mod: Record<string, unknown>) => {
        const pluginFactoryOrInstance = mod.default ?? mod.plugin ?? mod;
        if (typeof pluginFactoryOrInstance === 'function') {
          return {
            name: specifier,
            create: (): PluginInterface => {
              const plugin = pluginFactoryOrInstance();
              if (!isPluginInterface(plugin)) {
                throw new Error(`Configured plugin "${specifier}" did not resolve to a valid plugin instance`);
              }
              return plugin;
            }
          };
        }
        if (!isPluginInterface(pluginFactoryOrInstance)) {
          throw new Error(`Configured plugin "${specifier}" did not resolve to a valid plugin instance`);
        }
        return {
          name: pluginFactoryOrInstance.name,
          create: (): PluginInterface => pluginFactoryOrInstance
        };
      });
      this.configuredPluginFactoryCache.set(specifier, factoryPromise);
    }
    return factoryPromise;
  }

  private createConfiguredPluginProxy(specifier: string): LazyPluginInterface {
    let factoryPromise: Promise<PluginFactoryRecord> | undefined;
    let pluginPromise: Promise<PluginInterface> | undefined;
    let loadedPlugin: PluginInterface | undefined;
    const getFactory = (): Promise<PluginFactoryRecord> => {
      factoryPromise ??= this.getConfiguredPluginFactory(specifier);
      return factoryPromise;
    };
    const getPlugin = async (): Promise<PluginInterface> => {
      if (!pluginPromise) {
        pluginPromise = getFactory().then((factory) => {
          loadedPlugin = factory.create();
          return loadedPlugin;
        });
      }
      return pluginPromise;
    };

    const base: LazyPluginInterface = {
      name: specifier,
      prewarm: async () => {
        const plugin = await getPlugin();
        await plugin.prewarm?.();
      }
    };

    return new Proxy<LazyPluginInterface>(base, {
      get(target, prop, receiver) {
        if (prop === 'name' && loadedPlugin?.name) {
          return loadedPlugin.name;
        }
        if (Reflect.has(target, prop)) {
          const value = Reflect.get(target, prop, receiver) as unknown;
          return typeof value === 'function' ? value.bind(receiver) : value;
        }
        if (!loadedPlugin) {
          return undefined;
        }
        const value = Reflect.get(loadedPlugin, prop, loadedPlugin) as unknown;
        return typeof value === 'function' ? value.bind(loadedPlugin) : value;
      }
    });
  }

  private getJsPluginFactory(
    jsConfig: JsPluginConfig
  ): { key: PluginFactoryCacheKey; factoryPromise: Promise<PluginFactoryRecord>; resolvedSpecifier: string } | undefined {
    const specifier = this.scriptPluginSpecifier;
    if (!specifier) {
      return undefined;
    }

    /*
     * The script plugin IS the sandbox, so it comes from where the compiler is
     * installed, never from the stylesheet's folder: a `node_modules` there
     * belongs to the code being compiled, whose scripts run sandboxed
     * (ledger A19), and one that shipped its own `@jesscss/plugin-js` would
     * run in this process.
     */
    const from = this.hooks.scriptPluginResolveFrom ?? import.meta.url;
    const resolvedSpecifier = resolvePackageImportEntry(specifier, from) ?? resolveFromModule(specifier, from);
    if (!resolvedSpecifier) {
      return undefined;
    }
    const key = stableStringify({
      resolvedSpecifier,
      jsConfig
    });
    let factoryPromise = this.jsPluginFactoryCache.get(key);
    if (!factoryPromise) {
      factoryPromise = import(pathToFileURL(resolvedSpecifier).href).then((mod: Record<string, unknown>) => {
        const pluginFactory = mod.default ?? mod;
        if (typeof pluginFactory !== 'function') {
          throw new Error(`${specifier} did not resolve to a plugin factory`);
        }
        return {
          name: 'js',
          create: (overrideConfig) => {
            const plugin = pluginFactory(overrideConfig ?? jsConfig);
            if (!isPluginInterface(plugin)) {
              throw new Error(`${specifier} did not resolve to a valid plugin instance`);
            }
            return plugin;
          }
        };
      });
      this.jsPluginFactoryCache.set(key, factoryPromise);
    }
    return {
      key,
      factoryPromise,
      resolvedSpecifier
    };
  }

  private createJsPluginProxy(jsConfig: JsPluginConfig): LazyPluginInterface | undefined {
    const factoryRecord = this.getJsPluginFactory(jsConfig);
    if (!factoryRecord) {
      return undefined;
    }
    const cachedProxy = this.jsPluginProxyCache.get(factoryRecord.key);
    if (cachedProxy) {
      return cachedProxy;
    }

    let pluginPromise: Promise<PluginInterface> | undefined;
    let loadedPlugin: PluginInterface | undefined;
    let scriptRuntimePluginPromise: Promise<PluginInterface> | undefined;
    const scriptPluginLabel = this.scriptPluginSpecifier ?? 'the configured script plugin';
    const getPlugin = async (): Promise<PluginInterface> => {
      if (!pluginPromise) {
        pluginPromise = factoryRecord.factoryPromise.then((factory) => {
          loadedPlugin = factory.create();
          return loadedPlugin;
        });
      }
      return pluginPromise;
    };
    const getScriptRuntimePlugin = async (): Promise<PluginInterface> => {
      if (!scriptRuntimePluginPromise) {
        scriptRuntimePluginPromise = factoryRecord.factoryPromise.then(factory =>
          factory.create({
            ...jsConfig,
            runtimeApi: 'less'
          }));
      }
      return scriptRuntimePluginPromise;
    };

    const proxy: LazyPluginInterface = {
      name: 'js',
      supportedExtensions: ['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts'],

      /* It hands every `@plugin` to the script plugin, which runs it in the sandbox. */
      sandboxesScripts: true,
      import: async (absoluteFilePath, route) => {
        const plugin = await getPlugin();
        if (!plugin.import) {
          throw new Error(`Feature not supported. Install ${scriptPluginLabel} where the compiler is installed (beside @jesscss/jess or less) to enable script execution features.`);
        }
        return plugin.import(absoluteFilePath, route);
      },
      inlineJavaScript: async (route) => {
        const plugin = await getPlugin();
        if (!plugin.inlineJavaScript) {
          throw new Error('The installed @jesscss/plugin-js is too old to run inline JavaScript. Update it to the version of the compiler.');
        }
        return plugin.inlineJavaScript(route);
      },
      importPlugin: async (absoluteFilePath: string, options?: string | null, route?: ScriptSandboxRoute) => {
        const plugin = await getScriptRuntimePlugin();
        if (!isExecutablePluginInterface(plugin)) {
          throw new Error(`Feature not supported. Install ${scriptPluginLabel} where the compiler is installed (beside @jesscss/jess or less) to enable executable plugin modules.`);
        }
        return plugin.importPlugin(absoluteFilePath, options, route);
      },
      dispose: async () => {
        const plugins = await Promise.all([
          pluginPromise?.catch(() => undefined),
          scriptRuntimePluginPromise?.catch(() => undefined)
        ]);
        for (const plugin of plugins) {
          await plugin?.dispose?.();
        }
      }
    };
    this.jsPluginProxyCache.set(factoryRecord.key, proxy);
    return proxy;
  }

  private buildPlugins(resolved: ResolvedRenderConfig): PluginInterface[] {
    const pluginMap = new Map<string, PluginInterface>();
    const resolutionBaseDir = getConsumerResolutionBaseDir(resolved.filePath, resolved.configFilePath);
    const pluginContext = this.createPluginContext(resolved, resolutionBaseDir);

    for (const plugin of this.hooks.defaultPlugins?.(pluginContext) ?? []) {
      pluginMap.set(plugin.name, plugin);
    }

    const configuredPlugins = resolved.effectiveConfig.compile?.plugins;
    if (configuredPlugins) {
      for (const plugin of configuredPlugins) {
        if (typeof plugin === 'string') {
          const scriptPluginSpecifier = this.scriptPluginSpecifier;
          if (scriptPluginSpecifier && plugin === scriptPluginSpecifier) {
            const jsPlugin = this.createJsPluginProxy(resolved.jsPluginConfig);
            if (jsPlugin) {
              pluginMap.set(jsPlugin.name, jsPlugin);
            }
            continue;
          }
          pluginMap.set(plugin, this.createConfiguredPluginProxy(plugin));
          continue;
        }
        if (!isPluginInterface(plugin)) {
          throw new Error('Configured plugin did not resolve to a valid plugin instance');
        }
        const normalized = this.hooks.normalizeConfiguredPlugin?.(plugin, pluginContext) ?? plugin;

        /* One in place of a default keeps the place the config gives it. */
        pluginMap.delete(normalized.name);
        pluginMap.set(normalized.name, normalized);
      }
    }

    return [...pluginMap.values()];
  }

  private get scriptPluginSpecifier(): string | undefined {
    return this.hooks.scriptPluginSpecifier === false
      ? undefined
      : this.hooks.scriptPluginSpecifier;
  }

  private createPluginContext(
    resolved: ResolvedRenderConfig,
    resolutionBaseDir: string | undefined
  ): CompilerPluginContext {
    return {
      filePath: resolved.filePath,
      configFilePath: resolved.configFilePath,
      effectiveConfig: resolved.effectiveConfig,
      activeOptions: resolved.activeOptions,
      resolvedOutputFilePath: resolved.resolvedOutputFilePath,
      language: resolved.language,
      resolutionBaseDir,
      optionsFor: resolved.optionsFor,
      configFileOptionsFor: resolved.configFileOptionsFor
    };
  }

  private createContextFromResolved(
    resolved: ResolvedRenderConfig,
    plugins: PluginInterface[],
    route?: ScriptSandboxRoute
  ): Context {
    const searchPaths = getSearchPaths(resolved.activeOptions)
      ?? getSearchPaths(resolved.effectiveConfig.compile ?? {});
    const explicit = resolved.explicitModes;
    const contextOptions: ContextOptions & Record<string, unknown> = {
      ...resolved.effectiveConfig.compile,
      ...resolved.activeOptions,
      ...(searchPaths ? { searchPaths } : {}),

      /*
       * The Context's mode options are the compile modes passed in alone, for a
       * source with no settings of its own; every parsed file, the entry
       * included, gets its settings through `sourceOptions`, so the entry's
       * config file and language settings never reach the files it imports. A parser
       * reads its other per-file settings (the selector policies) from
       * `sourceOptions` too, so the entry's copies spread above are never read
       * for another file.
       */
      mathMode: explicit.mathMode,
      unitMode: explicit.unitMode,
      functionMode: explicit.functionMode,
      unresolvedBuiltins: explicit.unresolvedBuiltins,
      allowLeakyScope: explicit.allowLeakyScope,
      leakyScope: explicit.leakyScope,
      allowCallerScope: explicit.allowCallerScope,
      bubbleRootAtRules: undefined,
      processImports: explicit.processImports,
      sourceOptions: resolved.sourceOptions
    };

    /*
     * Auto-wire a configured script plugin when it is resolvable: Less `@plugin` and
     * script-module imports lazily request an importer for the JS/TS extension
     * via `loadPluginForExtension`. When no script plugin is configured or
     * resolvable, the proxy factory returns undefined and core emits the
     * install gate for script execution. A user-configured
     * `loadPluginForExtension` (if any) still wins.
     */
    const userLoadPluginForExtension = contextOptions.loadPluginForExtension;
    const autoWireJsPlugin = (extension: string): PluginInterface | undefined => {
      if (!this.scriptPluginSpecifier) {
        return undefined;
      }
      const jsPlugin = this.createJsPluginProxy(resolved.jsPluginConfig);
      if (jsPlugin?.supportedExtensions?.includes(extension)) {
        return jsPlugin;
      }
      return undefined;
    };
    contextOptions.loadPluginForExtension = (extension: string) => {
      if (!userLoadPluginForExtension) {
        return autoWireJsPlugin(extension);
      }
      const fromUser = userLoadPluginForExtension(extension);
      if (fromUser instanceof Promise) {
        return Promise.resolve(fromUser).then(resolvedPlugin => resolvedPlugin ?? autoWireJsPlugin(extension));
      }
      return fromUser ?? autoWireJsPlugin(extension);
    };

    /*
     * `breakOnError` is a top-level render option (consumed by outputDiagnostics for
     * display), but eval-time collection-vs-throw also reads it off `context.opts`
     * (Context.getTree / the spine import fold). Thread it through so a render called
     * with `breakOnError: false` actually COLLECTS parse/resolution failures instead
     * of hard-throwing out of the whole render.
     */
    if (resolved.effectiveConfig.breakOnError !== undefined) {
      contextOptions.breakOnError = resolved.effectiveConfig.breakOnError;
    }

    /* What is collected reads these two, as what is printed does: a limit on repeats, and codes to drop or throw. */
    contextOptions.verbose ??= resolved.effectiveConfig.verbose;
    contextOptions.warnings ??= resolved.effectiveConfig.warnings;
    if (route !== undefined) {
      contextOptions.scriptSandbox = route;
    }

    /* In the sandbox, the config chain a file's settings need is decoded before it is parsed. */
    if (inScriptSandbox()) {
      contextOptions.prepareSource = file => (loadsConfig(file) ? prepareConfigsFor(path.dirname(file)) : undefined);
    }
    const usesDeprecatedDisablePluginRule = Boolean(contextOptions.disablePluginRule);
    contextOptions.disableScriptModules = Boolean(contextOptions.disableScriptModules
      || contextOptions.disablePluginRule);
    contextOptions.output = {
      /*
       * All three projection/serialization options are resolved once in
       * resolveRenderConfig via readOutput — honoring a render-time output entry
       * over a file-local config for every key, and the object form of
       * `sourceMap` (basepath/rootpath/inline/…) — so a render can combine e.g.
       * `collapseNesting` with `sourceMap`. `compress` keeps its
       * `language.less.compress` (`activeOptions`) fallback, applied there.
       */
      compress: resolved.printOptions.compress,
      sourceMap: resolved.printOptions.sourceMap,
      collapseNesting: resolved.printOptions.collapseNesting
    };

    const context = new Context(contextOptions, plugins);

    /* Option deprecations are about the options, not a stylesheet, so they carry no source location. */
    if (usesDeprecatedDisablePluginRule) {
      const deprecation = Deprecation.fromId('disable-plugin-rule-option') ?? Deprecation.userAuthored;
      context.warnDeprecation(deprecation, WARN.deprecated({
        meta: { what: 'disablePluginRule', use: 'disableScriptModules', deprecation }
      }));
    }

    /*
     * Less 4.x `dumpLineNumbers` is accepted and otherwise ignored: v5 emits no
     * line-number comments or debug media queries. A falsy value is 4.x's "off"
     * and requests nothing, so only a real request warns.
     */
    if (contextOptions.dumpLineNumbers) {
      const deprecation = Deprecation.fromId('dump-line-numbers-option') ?? Deprecation.userAuthored;
      context.warnDeprecation(deprecation, WARN.deprecated({
        reason: '"dumpLineNumbers" is deprecated and has no effect: no line-number comments or debug media queries are emitted.',
        fix: 'Remove the option; use "sourceMap" to map the output back to its source.',
        meta: { what: 'dumpLineNumbers', use: 'sourceMap', deprecation }
      }));
    }

    /*
     * Less 4.x `insecure` let a remote import skip certificate checks. Remote
     * imports are https-only and always verify the certificate, so the option
     * is accepted and has no effect; a real request warns.
     */
    if (contextOptions.insecure) {
      const deprecation = Deprecation.fromId('insecure-option') ?? Deprecation.userAuthored;
      context.warnDeprecation(deprecation, WARN.deprecated({
        reason: '"insecure" is deprecated and has no effect: remote imports are https-only and always verify the server certificate.',
        fix: 'Remove the option.',
        meta: { what: 'insecure', use: 'https', deprecation }
      }));
    }

    /*
     * `strictImports` is removed (owner ruling 2026-10-09): it ignored an
     * `@import` inside a selector block while its help text said it forced
     * evaluation of imports. Every `@import` is processed where it is written,
     * so the option is accepted and has no effect; a real request warns.
     */
    if (contextOptions.strictImports) {
      const deprecation = Deprecation.fromId('strict-imports-option') ?? Deprecation.userAuthored;
      context.warnDeprecation(deprecation, WARN.deprecated({
        reason: '"strictImports" is deprecated and has no effect: every @import is processed where it is written.',
        fix: 'Remove the option.',
        meta: { what: 'strictImports', use: '@import', deprecation }
      }));
    }

    /*
     * Less 4.x `ieCompat` made `data-uri()` fall back to `url()` for a file too
     * large for IE8. `data-uri()` always inlines the file, so the option is
     * accepted and has no effect; a real request warns.
     */
    if (contextOptions.ieCompat) {
      const deprecation = Deprecation.fromId('ie-compat-option') ?? Deprecation.userAuthored;
      context.warnDeprecation(deprecation, WARN.deprecated({
        reason: '"ieCompat" is deprecated and has no effect: data-uri() always inlines the file.',
        fix: 'Remove the option.',
        meta: { what: 'ieCompat', use: 'data-uri()', deprecation }
      }));
    }
    return context;
  }

  private async prepareRender(
    filePath?: string,
    renderOptions?: Partial<ConfigOptions>,
    parseInput?: { language?: string; extension?: string },
    route?: ScriptSandboxRoute
  ) {
    const profile = createRenderProfile('prepareRender', { filePath });
    const resolved = measureProfileSync(profile, 'resolveEffectiveConfig', () =>
      this.resolveEffectiveConfig(filePath, renderOptions, parseInput));
    const plugins = measureProfileSync(profile, 'buildPlugins', () =>
      this.buildPlugins(resolved));
    const context = measureProfileSync(profile, 'createContextFromResolved', () =>
      this.createContextFromResolved(resolved, plugins, route));
    return { resolved, plugins, context, profile };
  }

  /**
   * Create a context with the configured plugins
   *
   * @internal
   */
  createContext(filePath?: string, renderOptions?: Partial<ConfigOptions>): Context {
    const resolved = this.resolveEffectiveConfig(filePath, renderOptions);
    const plugins = this.buildPlugins(resolved);
    return this.createContextFromResolved(resolved, plugins);
  }

  private async prewarmPlugins(context: Context) {
    for (const plugin of context.plugins) {
      await plugin.prewarm?.();
    }
  }

  /** Parse the source once through the Context-selected AST plugin. */
  private async prepareStylesheet(
    context: Context,
    resolved: ResolvedRenderConfig,
    input: { filePath?: string; source?: string; language?: string; extension?: string },
    profile?: RenderProfile
  ): Promise<Stylesheet> {
    const { filePath, source, language, extension } = input;
    const pluginContext = this.createPluginContext(
      resolved,
      getConsumerResolutionBaseDir(resolved.filePath, resolved.configFilePath)
    );

    await measureProfileAsync(profile, 'prewarmPlugins', () => this.prewarmPlugins(context));

    if (source != null) {
      const prepared = preparedSourceOf(this.hooks.prepareSource?.(source, pluginContext) ?? source, source);
      const parsed = await measureProfileAsync(profile, 'parseString', () =>
        context.parseString(prepared.source, {
          filePath,
          type: language,
          extension,
          sourceOffset: prepared.sourceOffset,
          sourceEnd: prepared.sourceEnd
        }));
      return parsed.node;
    }
    const loaded = this.hooks.prepareSource
      ? await measureProfileAsync(profile, 'getPreparedRootTree', async () => {
          const { resolvedPath, locator } = await context.resolveImportPath(filePath!);
          const rootSource = await context.readSource(resolvedPath, locator);
          const prepared = preparedSourceOf(this.hooks.prepareSource?.(rootSource, {
            ...pluginContext,
            filePath: resolvedPath
          }) ?? rootSource, rootSource);
          const parsed = await context.parseString(prepared.source, {
            filePath: resolvedPath,
            type: language,
            extension,
            sourceOffset: prepared.sourceOffset,
            sourceEnd: prepared.sourceEnd
          });
          if (parsed.node) {
            context.sourceTrees.set(resolvedPath, parsed.node);
          }
          return parsed;
        })
      : await measureProfileAsync(profile, 'getTree', () => context.getTree(filePath!));
    if (!loaded.node) {
      throw new Error(`Failed to load ${filePath!}`);
    }
    return loaded.node;
  }

  private activateDocumentPlugins(context: Context): void {
    const activePlugin = context.documentContext?.plugin;
    for (const plugin of context.plugins) {
      if (plugin !== activePlugin) {
        plugin.setContext?.(context);
      }
    }
    activePlugin?.setContext?.(context);
  }

  private prepareStaticImportsForStylesheet(
    document: Stylesheet,
    context: Context,
    profile?: RenderProfile
  ): Promise<PreparedImports> {
    return measureProfileAsync(profile, 'prepareStaticImports', () =>
      Promise.resolve(context.withDocument(document, () => {
        this.activateDocumentPlugins(context);
        return prepareStaticImports(document, {
          collapseNesting: collapseNestingFor(context.opts.output?.collapseNesting ?? (sandboxedCss()?.flat ?? needFlatCss(context.plugins))),
          context,
          pluginHost: context.pluginHost,
          io: { readFile: specifier => readOptionalBinary(context, specifier) }
        });
      })));
  }

  private async renderStylesheet(
    document: Stylesheet,
    context: Context,
    profile?: RenderProfile,
    preparedImports?: PreparedImports,
    files?: RenderFiles
  ): Promise<RenderedStylesheet> {
    const sandboxed = sandboxedCss();
    const sourceMapOption = context.opts.output?.sourceMap;
    const trackPositions = Boolean(sourceMapOption);
    const result = await measureProfileAsync(profile, 'renderAstStylesheet', () =>
      Promise.resolve(context.withDocument(document, () => {
        this.activateDocumentPlugins(context);
        return serialize(document, {
          collapseNesting: collapseNestingFor(context.opts.output?.collapseNesting ?? (sandboxedCss()?.flat ?? needFlatCss(context.plugins))),
          compress: context.opts.output?.compress ?? false,
          context,
          pluginHost: context.pluginHost,
          io: { readFile: specifier => readOptionalBinary(context, specifier) },
          preparedImports,
          trackPositions
        });
      })));

    /* Collecting diagnostics (`breakOnError: false`) evaluates on past an error; the compile still fails. */
    context.failOnRecordedError();
    const output: FinishedCss = trackPositions && result.positions !== undefined
      ? await withSourceMap(result.css, result.positions, sourceMapConfig(sourceMapOption), files)
      : { css: result.css };
    if (sandboxed) {
      sandboxed.css = output;
    }
    return {
      ...sandboxed ? { css: output.css } : await finishCss(output, context.plugins, context.opts.output ?? {}, files),
      ...result.runtime === undefined ? {} : { runtime: packageRuntime(result.runtime, context.plugins) }
    };
  }

  /** @internal AST document preparation; no legacy evaluator tree is exposed. */
  async compile(filePath: string, options?: Partial<ConfigOptions>) {
    const { resolved, context, profile } = await this.prepareRender(filePath, options);

    try {
      const document = await this.prepareStylesheet(context, resolved, { filePath }, profile);
      const preparedImports = await this.prepareStaticImportsForStylesheet(document, context, profile);

      this.reportCollected(context, options);

      finalizeRenderProfile(profile, {
        method: 'compile',
        filePath,
        errors: context.errors.length,
        warnings: context.warningCount
      });
      return { document, context, preparedImports };
    } catch (err: unknown) {
      this.reportCollected(context, options, err);
      finalizeRenderProfile(profile, {
        method: 'compile',
        filePath,
        errors: context.errors.length,
        warnings: context.warningCount,
        failed: true,
        errorMessage: thrownMessage(err)
      });
      throw err;
    }
  }

  /**
   * Prints the diagnostics a call collected. A SUCCESSFUL render can still have
   * recorded real problems (a plugin function that threw, an unresolved
   * function); dropping those on the floor is how a broken plugin stays
   * invisible, so they are always printed here.
   *
   * A FAILED call passes the error it is about to throw, and that error is not
   * printed here, even when it was also recorded (a parse error is both
   * recorded and thrown). A library call never prints what it throws: the
   * caller receives the error and reports it, so printing it here too is how
   * a caller such as a bundler plugin ends up showing it twice.
   */
  private reportCollected(context: Context, options?: Partial<ConfigOptions>, thrown?: unknown): void {
    let errors = context.errors;
    let warnings = context.warningCount === 0 ? [] : context.warnings;
    if (thrown instanceof JessError) {
      const site = toDiagnostic(thrown, { includeLines: false });
      errors = errors.filter(error => !sameDiagnosticSite(error, site));
      warnings = warnings.filter(warning => !sameDiagnosticSite(warning, site));
    }
    if (errors.length === 0 && warnings.length === 0) {
      return;
    }
    outputDiagnostics(errors, warnings, {
      suppressWarnings: options?.suppressWarnings ?? false,
      breakOnError: options?.breakOnError ?? true,
      verbose: options?.verbose ?? false,
      warnings: options?.warnings,
      errors: options?.errors,
      colors: options?.colors
    });
  }

  /**
   * Runs a render where it belongs (ledger A19, `docs/design/DENO-SANDBOX-COMPILE.md`):
   * see {@link routeRender}.
   */
  private routed<T>(method: EngineMethod, call: RoutedCall<T>): Promise<T> {
    const compiler = compilerModuleOf(this);
    if (compiler === undefined || this.scriptPluginSpecifier === undefined || inScriptSandbox()) {
      return call.here(undefined);
    }

    /*
     * The first render in this process starts its engine ahead of time, so
     * Deno starts while the render runs here; if it never reaches a script,
     * the engine is let go, and no later render starts one ahead of time.
     * Where the script plugin is not installed, nothing more than an
     * asynchronous look for it happens, where the compiler loads it from (its
     * own install, never the stylesheet's folder).
     */
    const specifier = this.scriptPluginSpecifier;
    const prewarm = () => prewarmWhenInstalled(
      packageInstalled(specifier, [this.hooks.scriptPluginResolveFrom ?? import.meta.url]),
      () => prewarmEngine(...this.engineFor(compiler, call))
    );
    return routeRender({
      ...call,
      entries: this.sandboxedEntries,
      prewarm,
      inEngine: async () => {
        const [source, request] = this.engineFor(compiler, call);
        const { resolved, plugins } = await this.finishingPlugins(call);
        const entryDir = call.filePath === undefined ? undefined : path.dirname(path.resolve(call.filePath));
        const { value, css } = await runInEngine(source, {
          ...request,
          method,
          args: call.engineArgs,

          /*
           * The sandbox may not read the configs above its read root: the host
           * sends what it resolved for the entry, and resolves the chain above
           * each read root when the script plugin knows the roots.
           */
          configs: hostConfigsFor(entryDir),
          configsAbove: configsAboveReadRoot,
          flatCss: needFlatCss(plugins)
        });
        const result = await call.check(value);
        return css === undefined || call.finish === undefined
          ? result
          : call.finish(result, () => finishCss(css, plugins, resolved.effectiveConfig.output ?? {}, resolved));
      }
    });
  }

  /** The plugins that change the CSS of a render in the engine, made and installed in this process. */
  private async finishingPlugins({ filePath, options, finish }: Pick<RoutedCall<unknown>, 'filePath' | 'options'> & { finish?: unknown }) {
    const resolved = this.resolveEffectiveConfig(filePath, options);
    const plugins = finish === undefined ? [] : this.buildPlugins(resolved);
    for (const plugin of plugins) {
      await plugin.prewarm?.();
    }
    return { resolved, plugins };
  }

  /** The folders a render's engine may read, computed on this host ({@link engineReadRoots}). */
  private engineReadRoots(call: { filePath: string | undefined; options: Partial<ConfigOptions> | undefined }): Promise<readonly string[]> {
    const compiler = compilerModuleOf(this);
    return compiler === undefined
      ? Promise.reject(new Error('A conversion from the compile engine needs a compiler the engine can rebuild.'))
      : engineReadRoots(...this.engineFor(compiler, call));
  }

  /** Where a render's engine comes from, and what decides its read root. */
  private engineFor(
    compiler: CompilerModuleIdentity,
    call: { filePath: string | undefined; options: Partial<ConfigOptions> | undefined }
  ): [EngineSource, EngineRequest] {
    const resolved = this.resolveEffectiveConfig(call.filePath, call.options);
    return [{
      configured: resolved.effectiveConfig.compile?.plugins?.filter(isPluginInterface) ?? [],
      engines: this.engines,
      label: this.scriptPluginSpecifier ?? 'the configured script plugin',
      factory: () => this.getJsPluginFactory(resolved.jsPluginConfig)
    }, { compiler, compilerOptions: this.opts, filePath: call.filePath, jsReadRoot: resolved.jsPluginConfig.jsReadRoot }];
  }

  async render(filePath: string, options?: Partial<ConfigOptions>): Promise<string> {
    return this.routed('render', {
      engineArgs: [filePath, withColors(options)],
      filePath,
      memoKey: filePath,
      options,
      check: fromEngine.render,
      finish: async (_css, finished) => (await finished()).css,
      here: route => this.renderHere(route, filePath, options)
    });
  }

  private async renderHere(route: ScriptSandboxRoute | undefined, filePath: string, options?: Partial<ConfigOptions>) {
    const { resolved, context, profile } = await this.prepareRender(filePath, options, undefined, route);
    try {
      const input = { filePath };
      const { css } = await this.renderStylesheet(
        await this.prepareStylesheet(context, resolved, input, profile),
        context,
        profile,
        undefined,
        resolved
      );
      context.finalizeWarnings();
      this.reportCollected(context, options);
      finalizeRenderProfile(profile, {
        method: 'render',
        filePath,
        errors: context.errors.length,
        warnings: context.warningCount
      });
      return css;
    } catch (err: unknown) {
      this.reportCollected(context, options, err);
      finalizeRenderProfile(profile, {
        method: 'render',
        filePath,
        errors: context.errors.length,
        warnings: context.warningCount,
        failed: true,
        errorMessage: thrownMessage(err)
      });
      throw err;
    }
  }

  async renderString(content: string, options: RenderStringOptions = {}): Promise<string> {
    return this.routed('renderString', {
      engineArgs: [content, { ...options, config: withColors(options.config) }],
      filePath: options.filePath,
      options: options.config,
      check: fromEngine.render,
      finish: async (_css, finished) => (await finished()).css,
      here: route => this.renderStringHere(route, content, options)
    });
  }

  private async renderStringHere(route: ScriptSandboxRoute | undefined, content: string, options: RenderStringOptions) {
    const { filePath, language, extension, config: renderOptions } = options;
    const { resolved, context, profile } = await this.prepareRender(filePath, renderOptions, { language, extension }, route);

    try {
      const input = { filePath, source: content, language, extension };
      const { css } = await this.renderStylesheet(
        await this.prepareStylesheet(context, resolved, input, profile),
        context,
        profile,
        undefined,
        resolved
      );
      context.finalizeWarnings();
      this.reportCollected(context, renderOptions);
      finalizeRenderProfile(profile, {
        method: 'renderString',
        filePath,
        errors: context.errors.length,
        warnings: context.warningCount
      });
      return css;
    } catch (err: unknown) {
      this.reportCollected(context, renderOptions, err);
      finalizeRenderProfile(profile, {
        method: 'renderString',
        filePath,
        errors: context.errors.length,
        warnings: context.warningCount,
        failed: true,
        errorMessage: thrownMessage(err)
      });
      throw err;
    }
  }

  async renderToResult(
    input: RenderInput,

    /*
     * `language` here is the per-language config (`language.less`), as
     * everywhere in `ConfigOptions`. The entry's language name comes only from
     * the input object, else from the file extension.
     */
    options?: Partial<ConfigOptions>
  ): Promise<RenderResult> {
    const isSourceContent = typeof input === 'object' && 'source' in input;
    const filePath = isSourceContent ? input.filePath : input;
    return this.routed('renderToResult', {
      engineArgs: [input, withColors(options)],
      filePath,
      memoKey: isSourceContent ? undefined : filePath,
      options,
      check: fromEngine.renderResult,
      finish: async (result, finished) => {
        try {
          return { ...result, ...await finished() };
        } catch (err) {
          return this.failedResult(result, err, filePath, result.loadedUrls, options);
        }
      },
      here: route => this.renderToResultHere(route, input, options)
    });
  }

  private async renderToResultHere(
    route: ScriptSandboxRoute | undefined,
    input: RenderInput,
    options?: Partial<ConfigOptions>
  ): Promise<RenderResult> {
    const isSourceContent = typeof input === 'object' && 'source' in input;
    const source = isSourceContent ? input.source : undefined;
    const filePath = isSourceContent ? input.filePath : input;
    const language = isSourceContent ? input.language : undefined;
    const extension = isSourceContent ? input.extension : undefined;
    const renderOptions = options;
    const { resolved, context, profile } = await this.prepareRender(filePath, renderOptions, { language, extension }, route);

    try {
      const input = { filePath, source, language, extension };
      const { css, map, sourceMapURL, runtime } = await this.renderStylesheet(
        await this.prepareStylesheet(context, resolved, input, profile),
        context,
        profile,
        undefined,
        resolved
      );

      context.finalizeWarnings();

      finalizeRenderProfile(profile, {
        method: 'renderToResult',
        filePath,
        errors: context.errors.length,
        warnings: context.warningCount
      });
      return {
        css,
        errors: [...context.errors],
        warnings: [...context.warnings],
        loadedUrls: importedFiles(context),
        ...(map === undefined ? {} : { map }),
        ...(sourceMapURL === undefined ? {} : { sourceMapURL }),
        ...(runtime === undefined ? {} : { runtime })
      };
    } catch (err: unknown) {
      const failed = this.failedResult(context, err, filePath, importedFiles(context), renderOptions);
      finalizeRenderProfile(profile, {
        method: 'renderToResult',
        filePath,
        errors: failed.errors.length,
        warnings: failed.warnings.length,
        failed: true,
        errorMessage: thrownMessage(err)
      });
      return failed;
    }
  }

  /** What `renderToResult` returns when the render throws, its diagnostics printed. */
  private failedResult(
    collected: Pick<Context, 'errors' | 'warnings'>,
    err: unknown,
    filePath: string | undefined,
    loadedUrls: string[],
    options: Partial<ConfigOptions> | undefined
  ): RenderResult {
    const { errors, warnings } = thrownDiagnostics(collected, err, filePath ?? undefined, 'An unexpected error occurred during compilation.');
    if (options?.suppressWarnings !== true) {
      outputDiagnostics(errors, warnings, {
        suppressWarnings: options?.suppressWarnings ?? false,
        breakOnError: options?.breakOnError ?? true,
        verbose: options?.verbose ?? false,
        warnings: options?.warnings,
        errors: options?.errors,
        colors: options?.colors
      });
    }
    return { css: '', errors, warnings, loadedUrls };
  }

  /** @internal */
  async safeCompile(filePath: string, options?: Partial<ConfigOptions>): Promise<{
    document: Stylesheet | null;
    context: Context;
    errors: ErrorDiagnostic[];
    warnings: WarningDiagnostic[];
  }> {
    const { resolved, context, profile } = await this.prepareRender(filePath, {
      ...options,
      breakOnError: false,
      suppressWarnings: options?.suppressWarnings ?? false
    });

    try {
      const document = await this.prepareStylesheet(context, resolved, { filePath }, profile);

      context.finalizeWarnings();

      finalizeRenderProfile(profile, {
        method: 'safeCompile',
        filePath,
        errors: context.errors.length,
        warnings: context.warningCount
      });
      return {
        document,
        context,
        errors: [...context.errors],
        warnings: [...context.warnings]
      };
    } catch (err: unknown) {
      const { errors, warnings } = thrownDiagnostics(context, err, filePath, 'An unexpected error occurred during compilation.');
      const errMsg = thrownMessage(err);

      finalizeRenderProfile(profile, {
        method: 'safeCompile',
        filePath,
        errors: errors.length,
        warnings: warnings.length,
        failed: true,
        errorMessage: errMsg
      });
      return { document: null, context, errors, warnings };
    }
  }

  /**
   * @internal `.less` / `.scss` → `.jess` from an EVALUATED render: the render
   * records what each import resolved to, and {@link printConversion} prints the
   * entry and every document it loaded from those facts.
   *
   * Routed like {@link safeRender}: a conversion whose render reaches a
   * sandboxed script runs whole in the sandbox, and returns plain data.
   *
   * A `.jess` path that already exists is a gap unless `conversion.overwrite`
   * is set; a symlink, or a file the render loaded, never is written.
   */
  async convertToJess(filePath: string, options?: Partial<ConfigOptions>, conversion?: ConvertOptions): Promise<JessConversion> {
    const overwrite = conversion?.overwrite === true;
    return this.routed('convertToJess', {
      engineArgs: [filePath, withColors(options), { overwrite }],
      filePath,
      memoKey: filePath,
      options,
      check: async value => fromEngine.conversion(value, await this.engineReadRoots({ filePath, options }), overwrite),
      here: route => this.convertToJessHere(route, filePath, options, overwrite)
    });
  }

  private async convertToJessHere(
    route: ScriptSandboxRoute | undefined,
    filePath: string,
    options: Partial<ConfigOptions> | undefined,
    overwrite: boolean
  ): Promise<JessConversion> {
    const { resolved, context, profile } = await this.prepareRender(filePath, {
      ...options,
      breakOnError: false,
      suppressWarnings: options?.suppressWarnings ?? false
    }, undefined, route);
    const loads = context.importTargets = new ImportTargets();
    try {
      const entry = await this.prepareStylesheet(context, resolved, { filePath }, profile);
      await this.renderStylesheet(entry, context, profile, undefined, resolved);
      const files = printConversion(context, entry, loads, overwrite);
      finalizeRenderProfile(profile, {
        method: 'convertToJess',
        filePath,
        errors: context.errors.length,
        warnings: context.warningCount
      });
      return { files, errors: [...context.errors], warnings: [...context.warnings] };
    } catch (err: unknown) {
      const { errors, warnings } = thrownDiagnostics(context, err, filePath, 'An unexpected error occurred during conversion.');
      finalizeRenderProfile(profile, {
        method: 'convertToJess',
        filePath,
        errors: errors.length,
        warnings: warnings.length,
        failed: true,
        errorMessage: thrownMessage(err)
      });
      return { files: [], errors, warnings };
    }
  }

  /** @internal */
  async safeRender(filePath: string, options?: Partial<ConfigOptions>): Promise<SafeRenderResult> {
    return this.routed('safeRender', {
      engineArgs: [filePath, withColors(options)],
      filePath,
      memoKey: filePath,
      options,
      check: fromEngine.safeRenderResult,
      finish: async (result, finished) => {
        try {
          return { ...result, css: (await finished()).css };
        } catch (err) {
          return { css: null, ...thrownDiagnostics(result, err, filePath, 'An unexpected error occurred during rendering.') };
        }
      },
      here: route => this.safeRenderHere(route, filePath, options)
    });
  }

  private async safeRenderHere(
    route: ScriptSandboxRoute | undefined,
    filePath: string,
    options?: Partial<ConfigOptions>
  ): Promise<SafeRenderResult> {
    const { resolved, context, profile } = await this.prepareRender(filePath, {
      ...options,
      breakOnError: false,
      suppressWarnings: options?.suppressWarnings ?? false
    }, undefined, route);

    try {
      const input = { filePath };
      const { css } = await this.renderStylesheet(
        await this.prepareStylesheet(context, resolved, input, profile),
        context,
        profile,
        undefined,
        resolved
      );

      finalizeRenderProfile(profile, {
        method: 'safeRender',
        filePath,
        errors: context.errors.length,
        warnings: context.warningCount
      });
      return {
        css,
        errors: [...context.errors],
        warnings: [...context.warnings]
      };
    } catch (err: unknown) {
      const { errors, warnings } = thrownDiagnostics(context, err, filePath, 'An unexpected error occurred during rendering.');
      const errMsg = thrownMessage(err);

      finalizeRenderProfile(profile, {
        method: 'safeRender',
        filePath,
        errors: errors.length,
        warnings: warnings.length,
        failed: true,
        errorMessage: errMsg
      });
      return { css: null, errors, warnings };
    }
  }

  dispose() {
    for (const engine of this.engines.values()) {
      void engine.then(plugin => plugin?.dispose?.(), () => undefined);
    }
    this.engines.clear();
    for (const plugin of this.jsPluginProxyCache.values()) {
      try {
        void plugin.dispose?.();
      } catch {
        // ignore cleanup failures
      }
    }
    this.jsPluginProxyCache.clear();
    this.jsPluginFactoryCache.clear();
    this.configuredPluginFactoryCache.clear();
  }
}
