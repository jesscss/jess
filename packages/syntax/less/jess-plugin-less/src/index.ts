import {
  type Plugin,
  Context,
  type UrlTransformRequest,
  ERR,
  EXTERNAL_IMPORT_SPECIFIER,
  type FinishedCss,
  type ISafeParseResult,
  type PluginInterface,
  type SafeParseOptions,
  type SourceOptions,
  type SourceSettings,
  buildEvaluator,
  knownMath,
  locateFile,
  MATH_MODES,
  MODULE_MODES,
  ProvidedModules,
  readSourceFile,
  resolvePaths,
  UNIT_MODES,
  logger, recordPluginModule, type ImportRequest, type PluginHost, type ValueEvaluator } from '@jesscss/core';
import { lessExportNames, makeLessRegistry } from '@jesscss/fns/less/registry';
import { LESS_MODULE, jessFunctions } from './jess-functions.js';
import { LessApiBridge, type NativeLessFileManager, type NativeLessPlugin } from '@jesscss/plugin-less-compat';
import { getOptions, type MathMode, type ModuleMode, type UnitMode, type LessOptions } from 'styles-config';
import path from 'node:path';
import { createRequire } from 'node:module';
import { expandLessImportCandidates } from '@jesscss/style-resolver';
import { safeParse as safeParseLess } from '@jesscss/less-parser';

export type LessPluginOptions = LessOptions & {
  /** Less 4 plugins: the functions they add, and the file managers this plugin loads imports with. */
  plugins?: readonly NativeLessPlugin[];
};
type LessDialectDefaults = Required<Pick<
  NonNullable<ISafeParseResult['dialectDefaults']>,
  'mathMode' | 'unitMode' | 'allowLeakyScope' | 'allowCallerScope' | 'bubbleRootAtRules' | 'processImports'
>>;

/**
 * The Less plugin's default option values — the single source of truth for the
 * v5 defaults. The `LessPlugin` constructor fills any unset option from here,
 * and the `lessc` CLI imports the same object so its defaults can never drift
 * from the engine's. Nesting is not among them: `collapseNesting` is the
 * compiler's `output` option, the same for every source dialect.
 */
export const lessPluginDefaults = {
  mathMode: 'parens-division' as MathMode,
  unitMode: 'preserve' as UnitMode,
  allowLeakyScope: true,

  /*
   * Unset by default: a legacy document reads its caller's variables when its
   * own definition chain has none, and a modern one (`@use`, `@compose`,
   * `@expose`, or `moduleMode: 'modern'`) does not ({@link lessPolicy}).
   */
  allowCallerScope: undefined,
  bubbleRootAtRules: true,
  processImports: true,
  moduleMode: 'auto' as ModuleMode
} as const;

/* Where a page that changes an exposed variable gets each built-in, called with or without `#less` imported. */
const lessFunctions = makeLessRegistry();
for (const [call, name] of lessExportNames()) {
  Object.assign(lessFunctions.get(call)!, { origin: { module: LESS_MODULE, name } });
}
const lessValueEvaluator = buildEvaluator(lessFunctions, { knownMath });

/**
 * The documented values of each mode option. Any other value is rejected: read
 * as some other mode, a typo would silently change the output.
 */
const MODE_OPTION_VALUES = {
  mathMode: MATH_MODES,
  math: [0, 1, 2, 3, ...MATH_MODES, 'strict-legacy'],
  unitMode: UNIT_MODES,
  moduleMode: MODULE_MODES,
  rewriteUrls: ['all', 'local', 'off', true, false]
} as const;

function formatOptionValue(value: unknown): string {
  return typeof value === 'string' ? `'${value}'` : String(value);
}

/**
 * Reject a mode option outside its documented set. With a resolver context, a
 * value the styles.config file sets is reported against that file; a value
 * passed in code has no file to name.
 */
function checkModeOptions(
  opts: object,
  context?: Pick<LessPluginResolverContext, 'configFilePath' | 'configFileOptionsFor'>
): void {
  for (const [option, values] of Object.entries(MODE_OPTION_VALUES)) {
    const allowed: readonly unknown[] = values;
    const value: unknown = Reflect.get(opts, option);
    if (value === undefined || allowed.includes(value)) {
      continue;
    }
    const listed = allowed.map(formatOptionValue);
    const configFilePath = context?.configFilePath;
    throw ERR.pluginInvalidOption({
      filePath: configFilePath !== undefined && context?.configFileOptionsFor?.('less')[option] === value
        ? configFilePath
        : undefined,
      meta: {
        plugin: 'less',
        option,
        value: typeof value === 'string' ? `'${value}'` : JSON.stringify(value) ?? String(value),
        allowed: `${listed.slice(0, -1).join(', ')} or ${listed.at(-1)}`
      }
    });
  }
}

/**
 * `#less` is this plugin's private path to the Less built-in module
 * `@jesscss/fns/less`, resolved from THIS package's location so it works
 * whatever the importing project installs. The plugin loads and trusts it (no
 * script runtime); the package spelling reaching the same file is the same module.
 */
const LESS_PACKAGE = '@jesscss/fns/less';
const providedModules = new ProvidedModules([[LESS_MODULE, LESS_PACKAGE]], createRequire(import.meta.url));
type LessPluginCacheKey = string;

export type LessSourcePreparationContext = {
  language?: string;
  activeOptions: Record<string, unknown>;
};

export type LessPluginResolverContext = {
  optionsFor(language?: string): Record<string, unknown>;
  configFilePath?: string;
  configFileOptionsFor?(language?: string): Record<string, unknown>;
};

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

function normalizeVariableName(name: string): string {
  return name.startsWith('@') ? name : `@${name}`;
}

function renderVariableOverrides(vars: Record<string, unknown> | null | undefined): string {
  if (!vars) {
    return '';
  }
  return Object.entries(vars)
    .map(([name, value]) => `${normalizeVariableName(name)}: ${String(value)};`)
    .join('\n');
}

function getVariableOverrides(value: unknown): Record<string, unknown> | null {
  return isObjectRecord(value) ? value : null;
}

function cloneConfiguredPlugin(plugin: PluginInterface): PluginInterface {
  if (plugin.name !== 'less-compat' || typeof plugin.constructor !== 'function') {
    return plugin;
  }
  try {
    const opts = isObjectRecord(plugin) ? plugin.opts : undefined;
    const freshPlugin: unknown = Reflect.construct(plugin.constructor, [opts]);
    return isPluginInterface(freshPlugin) ? freshPlugin : plugin;
  } catch {
    return plugin;
  }
}

/**
 * Prepend `banner`/`globalVars` and append `modifyVars` to a Less entry source.
 * `sourceOffset` is the length of the prepended text, so source maps can point
 * into the file as authored.
 */
export function prepareLessRootSource(
  source: string,
  context: LessSourcePreparationContext
): { source: string; sourceOffset: number } {
  if (context.language !== undefined && context.language !== 'less') {
    return { source, sourceOffset: 0 };
  }
  const prefix = [
    typeof context.activeOptions.banner === 'string' ? context.activeOptions.banner : undefined,
    renderVariableOverrides(getVariableOverrides(context.activeOptions.globalVars))
  ].filter(Boolean).join('\n');
  const suffix = renderVariableOverrides(getVariableOverrides(context.activeOptions.modifyVars));

  return {
    source: [
      prefix,
      source,
      suffix
    ].filter(Boolean).join('\n'),
    sourceOffset: prefix === '' ? 0 : prefix.length + 1
  };
}

export class LessPluginResolver {
  private pluginInstanceCache = new Map<LessPluginCacheKey, PluginInterface>();

  private getCacheKey(lessOptions: Record<string, unknown>): LessPluginCacheKey {
    return stableStringify({
      strict: lessOptions.strict,
      math: lessOptions.math,
      mathMode: lessOptions.mathMode,
      strictMath: lessOptions.strictMath,
      strictUnits: lessOptions.strictUnits,
      unitMode: lessOptions.unitMode,
      moduleMode: lessOptions.moduleMode,
      allowExtendSelectors: lessOptions.allowExtendSelectors,
      allowLeakyScope: lessOptions.allowLeakyScope,
      leakyScope: lessOptions.leakyScope,
      allowCallerScope: lessOptions.allowCallerScope,
      bubbleRootAtRules: lessOptions.bubbleRootAtRules,
      rootpath: lessOptions.rootpath,
      rewriteUrls: lessOptions.rewriteUrls,
      relativeUrls: lessOptions.relativeUrls,
      urlArgs: lessOptions.urlArgs,
      processImports: lessOptions.processImports
    });
  }

  /**
   * The Less plugin for these options. `context`, when the options were
   * resolved for a render, lets an invalid value name the config file it came from.
   * `ownOptions` are the options the user built the plugin with, which the
   * settings scoped to each source override ({@link LessPlugin}). With native
   * plugins it is a new one each time, as it holds what they do in one compile.
   */
  getOrCreate(
    lessOptions: Record<string, unknown>,
    nativePlugins: readonly NativeLessPlugin[] = [],
    context?: LessPluginResolverContext,
    ownOptions: Record<string, unknown> = {}
  ): PluginInterface {
    const ownKey = this.getCacheKey(ownOptions);
    const key = `${this.getCacheKey(lessOptions)}|own:${ownKey}`;
    let plugin = nativePlugins.length === 0 ? this.pluginInstanceCache.get(key) : undefined;
    if (!plugin) {
      checkModeOptions(lessOptions, context);
      const pluginOptions: LessPluginOptions = {
        ...lessOptions,
        ...(nativePlugins.length === 0 ? {} : { plugins: nativePlugins })
      };
      const own: LessPluginOptions = { ...ownOptions };
      plugin = new LessPlugin(pluginOptions, own);
      if (nativePlugins.length === 0) {
        this.pluginInstanceCache.set(key, plugin);
      }
    }
    return plugin;
  }

  normalizeConfiguredPlugin(
    plugin: PluginInterface,
    context: LessPluginResolverContext
  ): PluginInterface {
    if (plugin.name !== 'less') {
      return cloneConfiguredPlugin(plugin);
    }
    const pluginOptions = isObjectRecord(plugin) && isObjectRecord(plugin.opts)
      ? plugin.opts
      : {};
    const resolvedLessOptions = Object.fromEntries(
      Object.entries(context.optionsFor('less')).filter(([, value]) => value !== undefined)
    );
    const nativePlugins = Array.isArray(pluginOptions.plugins) ? pluginOptions.plugins : [];
    return this.getOrCreate({
      ...pluginOptions,
      ...resolvedLessOptions
    }, nativePlugins, context, pluginOptions);
  }

  dispose(): void {
    for (const plugin of this.pluginInstanceCache.values()) {
      try {
        void plugin.dispose?.();
      } catch {
        // ignore cleanup failures
      }
    }
    this.pluginInstanceCache.clear();
  }
}

/**
 * Where the segments of a URL's path start: after the `/` that is its root, in
 * `https://host/x`, `//host/x` and `/x`, and at 0 in a relative URL.
 */
function urlPathStart(url: string): number {
  const slash = url.indexOf('/');
  if (url[slash + 1] === '/' && (slash === 0 || url[slash - 1] === ':')) {
    const root = url.indexOf('/', slash + 2);
    return root < 0 ? url.length : root + 1;
  }
  return slash === 0 ? 1 : 0;
}

/**
 * Match Less's URL normalization without treating URL text as an import path.
 * A `..` stops at the root of a URL that has one (WHATWG URL, "shorten a path"),
 * and the path at its query or fragment.
 */
function normalizeUrlPath(url: string): string {
  const start = urlPathStart(url);
  const normalized: string[] = [];
  const end = url.slice(start).search(/[?#]/);
  const pathEnd = end < 0 ? url.length : start + end;
  for (const segment of url.slice(start, pathEnd).split('/')) {
    if (segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (normalized.length === 0 || normalized[normalized.length - 1] === '..') {
        if (start === 0) {
          normalized.push(segment);
        }
      } else {
        normalized.pop();
      }
      continue;
    }
    normalized.push(segment);
  }
  return url.slice(0, start) + normalized.join('/') + url.slice(pathEnd);
}

function isUrlRelative(url: string): boolean {
  if (url.startsWith('/') || url.startsWith('#')) {
    return false;
  }
  const colon = url.indexOf(':');
  if (colon < 0) {
    return true;
  }
  for (let index = 0; index < colon; index++) {
    const code = url.charCodeAt(index);
    const isLetter = (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
    if (!isLetter && url[index] !== '-') {
      return true;
    }
  }
  return false;
}

function rewriteUrlPath(url: string, rootpath: string): string {
  const rewritten = normalizeUrlPath(rootpath + url);
  return url.startsWith('.') && isUrlRelative(rootpath) && !rewritten.startsWith('.')
    ? `./${rewritten}`
    : rewritten;
}

/**
 * A relative URL in a fetched document names a resource beside that document,
 * so rewriting rebases it onto the document's URL — the remote counterpart of
 * prefixing a local import's directory. The result is absolute, so `rootpath`
 * has nothing to prefix. Only the leading `./`/`../` segments are resolved as a
 * URL (clamped at the host's root); the rest keeps its authored text, escapes
 * included.
 */
function rebaseOntoDocumentUrl(url: string, documentUrl: string, quoted: boolean): string {
  let rest = url;
  while (rest.startsWith('./') || rest.startsWith('../')) {
    rest = rest.slice(rest.indexOf('/') + 1);
  }
  const directory = new URL(url.slice(0, url.length - rest.length) || '.', documentUrl).href;
  return (quoted ? directory : escapeUnquotedUrlPath(directory)) + rest;
}

function escapeUnquotedUrlPath(pathValue: string): string {
  let escaped = '';
  for (const char of pathValue) {
    escaped += char === '(' || char === ')' || char === '\'' || char === '"' || ' \t\n\r\f'.includes(char)
      ? `\\${char}`
      : char;
  }
  return escaped;
}

/**
 * A Less source's policy: the modes its settings name over the Less defaults.
 * A legacy and a modern document (ledger P36) differ only in an unset
 * `allowCallerScope` (R19), so the parse picks one of the two.
 */
type LessPolicy = {
  readonly dialectDefaults: LessDialectDefaults;
  readonly modernDefaults: LessDialectDefaults;
  readonly moduleMode: ModuleMode;
};

/** The modes one tier of Less settings sets, by their canonical names. */
type LessModeSettings = Partial<LessDialectDefaults> & { moduleMode?: ModuleMode };

/** The Less settings that name a mode, deprecated spellings included. */
type LessModeInput = Pick<
  LessPluginOptions,
  'strict' | 'mathMode' | 'math' | 'strictMath' | 'unitMode' | 'strictUnits' | 'allowLeakyScope' | 'leakyScope'
  | 'allowCallerScope' | 'bubbleRootAtRules' | 'processImports' | 'moduleMode'
>;

/** The settings that name a mode or the `strict` preset ({@link LessModeInput}). */
const LESS_MODE_KEYS = [
  'strict', 'mathMode', 'math', 'strictMath', 'unitMode', 'strictUnits', 'allowLeakyScope', 'leakyScope',
  'allowCallerScope', 'bubbleRootAtRules', 'processImports', 'moduleMode'
] as const satisfies ReadonlyArray<keyof LessModeInput>;

/** The mode settings `opts` sets, `strict` included and not yet expanded. */
function lessModeInput(opts: LessPluginOptions): Readonly<Record<string, unknown>> {
  return Object.freeze(Object.fromEntries(LESS_MODE_KEYS.filter(key => opts[key] !== undefined).map(key => [key, opts[key]])));
}

/**
 * The modes `opts` sets, each deprecated spelling read as the mode it names
 * within this one tier of settings, so a spelling keeps the precedence of the
 * tier it is written in. `warn` reports each deprecated spelling. `strict` is
 * not read here: it is expanded once, where every place that can set it is
 * known (`getOptions`).
 */
function lessModeSettings(opts: LessModeInput, warn: (message: string) => void): LessModeSettings {
  // Handle deprecated math option -> mathMode conversion
  let mathMode: MathMode | undefined;
  if (opts.mathMode !== undefined) {
    mathMode = opts.mathMode;
  } else if (opts.math !== undefined) {
    // Convert deprecated math option to mathMode
    if (opts.math === 0 || opts.math === 'always') {
      mathMode = 'always';
    } else if (opts.math === 1 || opts.math === 'parens-division') {
      mathMode = 'parens-division';
    } else if (opts.math === 2 || opts.math === 'parens' || opts.math === 'strict') {
      mathMode = 'parens';
    } else {
      // 3 or 'strict-legacy' -> 'parens' (deprecated, use 'strict' instead)
      mathMode = 'parens';
    }
  } else if (opts.strictMath !== undefined) {
    mathMode = opts.strictMath ? 'parens' : lessPluginDefaults.mathMode;

    /*
     * `strictMath` is the Less 4.x boolean alias of `math` (orchestrator judgment
     * under owner delegation, 2026-10-05), on the `strictUnits` pattern: `true`
     * is 'parens', `false` the default, and an explicit `mathMode` or `math`
     * wins. Any use warns.
     */
    warn(`strictMath is deprecated; use mathMode. strictMath: ${String(opts.strictMath)} now means mathMode: '${mathMode}'`);
  }

  /*
   * `strictUnits` is the deprecated boolean alias of `unitMode` (owner ruling
   * 2026-09-02): `true` → 'strict'; `false` means "not strict", i.e. the
   * default 'preserve' — NOT the Less 4.x 'loose' fold, which is only ever
   * selected by an explicit `unitMode: 'loose'`. Any use warns so the mapping
   * is never discovered by staring at output.
   */
  let unitMode = opts.unitMode;
  if (unitMode === undefined && opts.strictUnits !== undefined) {
    unitMode = opts.strictUnits ? 'strict' : lessPluginDefaults.unitMode;
    warn(
      `strictUnits is deprecated; use unitMode. strictUnits: ${String(opts.strictUnits)} now means `
      + `unitMode: '${unitMode}'${opts.strictUnits ? '' : ' (Less 4.x unit folding is unitMode: \'loose\')'}`
    );
  }
  return {
    mathMode,
    unitMode,
    allowLeakyScope: opts.allowLeakyScope ?? opts.leakyScope,
    allowCallerScope: opts.allowCallerScope,
    bubbleRootAtRules: opts.bubbleRootAtRules,
    processImports: opts.processImports,
    moduleMode: opts.moduleMode
  };
}

/** The policy `source`'s settings over `own` over the Less defaults ({@link LessPlugin}). */
function lessPolicy(own: LessModeSettings, source: LessModeSettings = {}): LessPolicy {
  const dialectDefaults = {
    mathMode: source.mathMode ?? own.mathMode ?? lessPluginDefaults.mathMode,
    unitMode: source.unitMode ?? own.unitMode ?? lessPluginDefaults.unitMode,
    allowLeakyScope: source.allowLeakyScope ?? own.allowLeakyScope ?? lessPluginDefaults.allowLeakyScope,
    bubbleRootAtRules: source.bubbleRootAtRules ?? own.bubbleRootAtRules ?? lessPluginDefaults.bubbleRootAtRules,
    processImports: source.processImports ?? own.processImports ?? lessPluginDefaults.processImports
  };

  /* An explicit value wins; unset, only a legacy document reads its caller (R19). */
  const allowCallerScope = source.allowCallerScope ?? own.allowCallerScope ?? lessPluginDefaults.allowCallerScope;
  return {
    dialectDefaults: Object.freeze({ ...dialectDefaults, allowCallerScope: allowCallerScope ?? true }),
    modernDefaults: Object.freeze({ ...dialectDefaults, allowCallerScope: allowCallerScope ?? false }),
    moduleMode: source.moduleMode ?? own.moduleMode ?? lessPluginDefaults.moduleMode
  };
}

/** Names no Less 4 file manager is asked about, with the modules this plugin provides (`#less`). */
const WEB_ADDRESS = /^(?:https?:|\/\/)/i;

/** How a file manager says a file does not exist: `less.FileManager` and `less-loader` by `type`, Node by `code`. */
const NOT_FOUND: readonly unknown[] = ['File', 'Next', 'MODULE_NOT_FOUND', 'ENOENT'];

/**
 * The same said by a message alone: a Node error loses its `code` on the way from
 * the thread Vite 7 and later resolve in, and the `resolve` package
 * `less-plugin-npm-import` depends on gives none.
 */
const NOT_FOUND_MESSAGE = /^(?:ENOENT:|Cannot find module )/;

const isNotFound = (error: unknown): boolean =>
  isObjectRecord(error)
  && (NOT_FOUND.includes(error.type) || NOT_FOUND.includes(error.code) || NOT_FOUND_MESSAGE.test(String(error.message)));

/**
 * Imports go to the file managers of the Less 4 plugins in `plugins` first, and
 * to the disk when they have no answer (owner 2026-12-24). An instance with
 * `plugins` holds one compile's file managers and the text they supplied, so each
 * compile needs its own; {@link LessPluginResolver} makes it.
 */
export class LessPlugin implements PluginInterface {
  name = 'less';
  supportedExtensions = ['.less'];
  readonly valueEvaluator: ValueEvaluator = lessValueEvaluator;

  /* Owner 2026-12-14: a parentless `&` with other content warns; combinators alone are an error. */
  readonly diagnosesParentlessAmpersand = true;
  readonly jessFunctions = jessFunctions;
  readonly #policy: LessPolicy;

  /** The modes this plugin was built with, under the settings a host scopes to each source. */
  readonly #own: LessModeSettings;

  /**
   * The mode settings this plugin was built with, `strict` unexpanded: a host
   * resolves them as the lowest place of each source's settings, so the most
   * specific place that sets `strict` decides it (DESIGN-DECISIONS C19(3)).
   */
  readonly ownSettings: Readonly<Record<string, unknown>>;
  readonly #warned = new Set<string>();

  /** `rewriteUrls`, or what the deprecated `relativeUrls` names when it is unset. */
  readonly #rewriteUrls: LessPluginOptions['rewriteUrls'];
  private readonly pluginHosts = new WeakMap<Context, PluginHost>();

  /** `plugins`, installed for this compile, with the file managers they added. */
  #installed: LessApiBridge | undefined;

  /** Text a file manager supplied, by its file, for one import: `resolve` adds it, `locate` answers for it once, `getSource` gives it. */
  readonly #supplied = new Map<string, { readonly text: string; readonly located: boolean }>();

  /** A `require` per base directory; it holds only that directory's `node_modules` lookup paths, never file state. */
  readonly #requires = new Map<string, NodeJS.Require>();

  /**
   * `own` is the options a user built the plugin with, when `opts` also carries
   * settings a host resolved for the entry ({@link LessPluginResolver}): under a
   * host that scopes settings to each source, those reach every file through
   * its own settings instead.
   */
  constructor(public opts: LessPluginOptions = {}, own: LessPluginOptions = opts) {
    checkModeOptions(opts);
    const warn = (message: string): void => this.#warn(message);
    this.#policy = lessPolicy(lessModeSettings(getOptions({}, { language: 'less', pluginOptions: lessModeInput(opts) }), warn));
    if (own !== opts) {
      checkModeOptions(own);
    }
    this.#own = lessModeSettings(own, warn);
    this.ownSettings = lessModeInput(own);

    /*
     * `relativeUrls` is the Less 4.x boolean alias of `rewriteUrls` (orchestrator
     * judgment under owner delegation 2026-10-07), on the `strictMath` pattern:
     * `true` is 'all', `false` the default, and an explicit `rewriteUrls` wins.
     * Any use warns.
     */
    this.#rewriteUrls = opts.rewriteUrls;
    if (opts.rewriteUrls === undefined && opts.relativeUrls !== undefined) {
      this.#rewriteUrls = opts.relativeUrls ? 'all' : undefined;
      warn(`relativeUrls is deprecated; use rewriteUrls. relativeUrls: ${String(opts.relativeUrls)} now means rewriteUrls: '${opts.relativeUrls ? 'all' : 'off'}'`);
    }
  }

  /** Each deprecated spelling warns once, however many files are read with it. */
  #warn(message: string): void {
    if (!this.#warned.has(message)) {
      this.#warned.add(message);
      logger.warn(message);
    }
  }

  /**
   * The policy for one source (DESIGN-DECISIONS C19): the settings the host
   * scopes to that file over the options this plugin was built with. A value
   * its `styles.config` set wrong names that file.
   */
  #policyFor(settings: SourceOptions | undefined, configFile: SourceSettings['configFile']): LessPolicy {
    if (settings === undefined) {
      return this.#policy;
    }
    checkModeOptions(settings, configFile && {
      configFilePath: configFile.path,
      configFileOptionsFor: () => configFile.options
    });
    return lessPolicy(this.#own, lessModeSettings(settings, message => this.#warn(message)));
  }

  transformUrl({ value, quoted, fromFilePath, entryFilePath }: UrlTransformRequest): string {
    let transformed: string;
    if (isUrlRelative(value)) {
      const rewriteUrls = this.#rewriteUrls;
      const local = value.startsWith('.');

      /*
       * `rootpath` applies to every relative URL by default, but the explicit
       * Less `local` mode narrows that to authored ./ and ../ paths.
       */
      if (rewriteUrls !== 'local' || local) {
        const rebasesImportedUrl = rewriteUrls === true || rewriteUrls === 'all' || (rewriteUrls === 'local' && local);
        if (rebasesImportedUrl && fromFilePath !== undefined && EXTERNAL_IMPORT_SPECIFIER.test(fromFilePath)) {
          transformed = rebaseOntoDocumentUrl(value, fromFilePath, quoted);
        } else {
          let rootpath = this.opts.rootpath ?? '';
          if (!quoted) {
            rootpath = escapeUnquotedUrlPath(rootpath);
          }
          if (rebasesImportedUrl && fromFilePath && entryFilePath) {
            const relativeDirectory = path.relative(path.dirname(entryFilePath), path.dirname(fromFilePath));
            if (relativeDirectory) {
              rootpath += `${relativeDirectory.split(path.sep).join('/')}/`;
            }
          }
          transformed = rewriteUrlPath(value, rootpath);
        }
      } else {
        transformed = normalizeUrlPath(value);
      }
    } else {
      transformed = normalizeUrlPath(value);
    }
    if (this.#addsUrlArgs(value)) {
      const args = `${transformed.includes('?') ? '&' : '?'}${this.opts.urlArgs}`;
      const fragment = transformed.indexOf('#');
      transformed = fragment < 0
        ? transformed + args
        : transformed.slice(0, fragment) + args + transformed.slice(fragment);
    }
    return transformed;
  }

  /** `urlArgs`, when {@link transformUrl} would add it to an escaped `url()` body. */
  escapedUrlSkips({ value }: UrlTransformRequest): string | undefined {
    return this.#addsUrlArgs(value) ? 'urlArgs' : undefined;
  }

  /** Whether `urlArgs` goes on a `url()` or CSS `@import` target (ledger N8): never on a `data:` URI or a fragment of this document. */
  #addsUrlArgs(value: string): boolean {
    const target = value.trimStart();
    return Boolean(this.opts.urlArgs) && !target.startsWith('#') && !target.toLowerCase().startsWith('data:');
  }

  /** `foo` is `foo.less`, and `theme.txt` that file, then `theme.txt.less`; for a Less document's own imports only. */
  tryImport({ specifier, importer }: ImportRequest): string[] | undefined {
    return importer === this.name ? expandLessImportCandidates(specifier) : undefined;
  }

  /** Claims a name that looks like a URL (`npm://pkg/a.less`) for the file manager that supports it. */
  async canResolveImport(specifier: string, currentDir: string, searchPaths: string[]): Promise<boolean> {
    return await this.#fileManagerFor(specifier, currentDir, searchPaths) !== undefined;
  }

  /** Installs `plugins` before the entry is parsed, so what a host set up in `install` is there when the parse fails. */
  prewarm(): void {
    const { plugins = [] } = this.opts;
    this.#installed = plugins.length === 0 ? undefined : new LessApiBridge(plugins);
  }

  /** Less 4 plugins were written before CSS nesting: `clean-css` drops the rules inside a rule. */
  get needsFlatCss(): boolean {
    return this.#installed !== undefined && this.#installed.postProcessors.length > 0;
  }

  postProcessCss(output: FinishedCss): FinishedCss | Promise<FinishedCss> {
    return this.needsFlatCss ? this.#installed!.postProcess(output) : output;
  }

  setContext(context: Context): void {
    const { plugins = [] } = this.opts;
    const isEntry = context.documentContext?.plugin === this;

    /* An entry of another language can import a Less file, whose imports the file managers load. */
    if (!isEntry && plugins.length === 0) {
      return;
    }

    let host = this.pluginHosts.get(context);
    if (!host) {
      this.#installed ??= plugins.length === 0 ? undefined : new LessApiBridge(plugins);
      host = (this.#installed ?? new LessApiBridge([])).createPluginHost({
        loadPluginModule: async ({ specifier, options }) => {
          /*
           * `@plugin` loads and executes a script module. When script modules
           * are disabled the load must REFUSE here: the ast/ evaluator reaches
           * `loadPlugin` directly (prepareBodyPlugins), so the import-path
           * check in Context is not on this route.
           */
          if (context.opts.disableScriptModules || context.opts.disablePluginRule) {
            throw ERR.pluginLoadFailed({
              meta: {
                specifier,
                reason: 'script module execution is disabled by disableScriptModules'
              },
              reason: `"@plugin \\"${specifier}\\"" loads and executes a script module, which this compile disabled.`,
              fix: 'Remove the @plugin statement, or stop setting disableScriptModules for this compile.'
            });
          }
          const loaded = await context.getPluginModule(specifier, options);
          return loaded.module;
        }
      });
      this.pluginHosts.set(context, host);
    }
    if (!isEntry) {
      return;
    }
    const existingHost = context.pluginHost;
    const globalFns = [
      ...(existingHost?.globalFns ?? []),
      ...(host.globalFns ?? [])
    ];
    context.pluginHost = {
      ...existingHost,
      ...host,
      ...(globalFns.length === 0 ? {} : { globalFns }),
      loadPlugin: host.loadPlugin || existingHost?.loadPlugin
        ? request => Promise.all([
          existingHost?.loadPlugin?.(request) ?? [],
          host.loadPlugin?.(request) ?? []
        ]).then(([existingFns, hostFns]) => [
          ...existingFns,
          ...hostFns
        ])
        : undefined,
      invokeRawFunction: (fn, args, ctx) =>
        host.invokeRawFunction?.(fn, args, ctx) ?? existingHost?.invokeRawFunction?.(fn, args, ctx)
    };
  }

  canImportModule(absoluteFilePath: string): boolean {
    return providedModules.owns(absoluteFilePath);
  }

  /** The built-ins as a page imports them, without the evaluator that prints a CSS form. */
  packageModule(specifier: string): string | undefined {
    return specifier === LESS_MODULE || specifier === LESS_PACKAGE ? `${LESS_PACKAGE}/runtime` : undefined;
  }

  import(absoluteFilePath: string): Promise<Record<string, unknown>> {
    return providedModules.import(absoluteFilePath);
  }

  /**
   * The file manager that loads `name`, as written: the last added one that
   * supports it. In the script sandbox that is asked of the process the managers
   * are in, so the answer can be a promise.
   */
  async #fileManagerFor(name: string, currentDir: string, paths: string[]): Promise<NativeLessFileManager | undefined> {
    if (WEB_ADDRESS.test(name) || providedModules.packageOf(name) !== undefined) {
      return undefined;
    }
    for (const manager of this.#installed?.fileManagers.toReversed() ?? []) {
      if (await manager.supports(name, `${currentDir}/`, { paths, ext: '.less' }, {})) {
        return manager;
      }
    }
    return undefined;
  }

  resolve(filePath: string | string[], currentDir: string, searchPaths: string[], request?: ImportRequest): string[] | Promise<string[]> {
    const candidates = Array.isArray(filePath) ? filePath : [filePath];

    /* A file manager is asked for the name as written: any a Less document writes, and a URL from another. */
    const name = request?.specifier;
    const asks = name !== undefined && candidates.includes(name) && this.#installed !== undefined && this.#installed.fileManagers.length > 0
      && (request?.importer === this.name || EXTERNAL_IMPORT_SPECIFIER.test(name));
    return asks
      ? this.#load(name, currentDir, searchPaths).then(file =>
          file === undefined ? this.#resolveOnDisk(candidates, currentDir, searchPaths) : [file])
      : this.#resolveOnDisk(candidates, currentDir, searchPaths);
  }

  /** Loads `name` with the file manager that supports it and returns its file, made absolute; `undefined` when none does or it is not found. */
  async #load(name: string, currentDir: string, paths: string[]): Promise<string | undefined> {
    const manager = await this.#fileManagerFor(name, currentDir, paths);
    if (manager === undefined) {
      return undefined;
    }
    try {
      const loaded: unknown = await manager.loadFile(name, `${currentDir}/`, { paths, ext: '.less' }, {});
      if (!isObjectRecord(loaded) || typeof loaded.filename !== 'string' || loaded.contents == null) {
        throw new Error(`the file manager that loads "${name}" gave no file. Its loadFile() must give { filename, contents }, or reject.`);
      }

      /* Without the byte order mark, which is no part of the stylesheet. */
      const file = path.resolve(currentDir, loaded.filename);
      this.#supplied.set(file, { text: String(loaded.contents).replace(/^\uFEFF/, ''), located: false });
      return file;
    } catch (error) {
      if (isNotFound(error)) {
        return undefined;
      }

      /* Less 4 rejects with a plain `{ message }`. */
      throw error instanceof Error || !isObjectRecord(error) ? error : new Error(String(error.message));
    }
  }

  locate(pathCandidates: string[]): string | null {
    for (const file of pathCandidates) {
      const supplied = this.#supplied.get(file);
      if (supplied?.located === false) {
        this.#supplied.set(file, { text: supplied.text, located: true });
        return file;
      }
    }
    return null;
  }

  getSource(absoluteFilePath: string): Promise<string> {
    const supplied = this.#supplied.get(absoluteFilePath);
    return supplied ? Promise.resolve(supplied.text) : readSourceFile(absoluteFilePath);
  }

  #resolveOnDisk(paths: string[], currentDir: string, searchPaths: string[]): string[] {
    const mapped = paths.map((candidate) => {
      const provided = providedModules.resolve(candidate);
      if (provided !== null) {
        return provided;
      }
      if (candidate.startsWith('@less/test-import-module/')) {
        const after = candidate.slice('@less/test-import-module/'.length);
        const marker = `${path.sep}packages${path.sep}test-data${path.sep}`;
        const idx = currentDir.indexOf(marker);
        if (idx !== -1) {
          const packagesRoot = currentDir.slice(0, idx + `${path.sep}packages`.length);
          return path.join(packagesRoot, 'test-import-module', after);
        }
      }
      return candidate;
    });

    const resolved = resolvePaths(mapped, currentDir, searchPaths);
    const bare = mapped.filter(p =>
      !path.isAbsolute(p)
      && !p.startsWith('./')
      && !p.startsWith('../')
      && !p.startsWith('/')
      && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(p));

    /*
     * Node resolution only appends candidates after these, and the first that
     * exists is taken, so when one of these exists it cannot change which file
     * loads.
     */
    if (bare.length === 0 || locateFile(resolved, currentDir) !== null) {
      return resolved;
    }
    const bases = [currentDir, ...searchPaths, process.cwd()];
    const guessed: string[] = [];
    for (const candidate of bare) {
      for (const base of bases) {
        const baseDir = path.isAbsolute(base) ? base : path.resolve(currentDir, base);
        let req = this.#requires.get(baseDir);
        if (req === undefined) {
          req = createRequire(path.join(baseDir, '__jess_resolve__.js'));
          this.#requires.set(baseDir, req);
        }
        let resolvedModule: string;
        try {
          resolvedModule = req.resolve(candidate);
        } catch {
          // keep trying other base dirs
          continue;
        }

        /* Node adds `.js` to a name and reads a folder's main file; a file with the name's own extension comes first. */
        (path.extname(resolvedModule) === path.extname(candidate) ? resolved : guessed).push(resolvedModule);
        break;
      }
    }
    return [...new Set([...resolved, ...guessed])];
  }

  /**
   * `mathMode` reaches the GRAMMAR, not the evaluator (§12.6b): Less's `math:`
   * policy decides at parse whether each operation computes with no enclosing
   * math context, and the answer is written onto the node.
   *
   * The grammar receives the same precedence that Context installs after
   * parsing (`resolveOptions`): the settings the host supplies for the source,
   * else the compile's, over the Less defaults. It does not depend on
   * `documentContext`, which is populated only after the parse returns.
   *
   * `moduleMode` reaches the grammar for the same reason: whether the Less
   * built-ins are ambient is decided per document, where the grammar sees its
   * `@use`/`@compose` directives, and every call node carries the answer
   * (ledger P36). The parse reports that answer, and an unset
   * `allowCallerScope` follows it (R19).
   */
  safeParse(filePath: string, source: string, parseOptions?: SafeParseOptions): ISafeParseResult {
    const settings = parseOptions?.sourceOptions;
    const policy = this.#policyFor(settings, parseOptions?.sourceConfigFile);
    const result = safeParseLess(filePath, source, {
      mathMode: (settings === undefined ? parseOptions?.compilerOptions?.mathMode : undefined)
        ?? policy.dialectDefaults.mathMode,
      moduleMode: policy.moduleMode
    });
    if (result.document) {
      result.dialectDefaults = result.modern ? policy.modernDefaults : policy.dialectDefaults;
    }
    return result;
  }
}

export type { LessOptions } from 'styles-config';
export { jessFunctions } from './jess-functions.js';
const lessPlugin = ((opts?: LessPluginOptions) =>
  recordPluginModule(new LessPlugin(opts), import.meta.url, 'default', [opts])) satisfies Plugin;

export default lessPlugin;
