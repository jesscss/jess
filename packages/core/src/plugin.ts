import type { Statement, Stylesheet } from './ast/nodes.js';
import { type ImportOptions, EXTERNAL_IMPORT_SPECIFIER } from './import-options.js';
export type { ImportOptions } from './import-options.js';
import type { Context, ContextOptions, ResolvedOptions, SourceOptions, SourceSettings } from './context.js';
import { join, isAbsolute, resolve } from 'node:path';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import { type ErrorDiagnostic, type WarningDiagnostic } from './jess-error.js';
import type { ApplySelectorKind, ExtendSelectorKind } from './types/config.js';
import type { ValueEvaluator } from './ast/value-eval.js';
import type { EmitJessOptions } from './ast/emit-jess.js';

export type ISafeParseResult = {
  /** Canonical parser document on successful parsing. */
  document?: Stylesheet;

  /**
   * This document's dialect defaults: the parsing plugin's own settings over its
   * language's implicit defaults. Context resolves the document's policy from
   * them once, under the settings scoped to the source and the Context's
   * explicit options (DESIGN-DECISIONS C19), so a document keeps its own
   * language's defaults whichever document imported it.
   */
  dialectDefaults?: Readonly<Partial<ResolvedOptions>>;

  /**
   * Normalized errors from parsing.
   * This should include ALL errors from lexing, parsing, and any plugin-level issues.
   * Plugins should convert all errors to normalized ErrorDiagnostic format.
   * Always an array (empty if no errors).
   */
  errors: ErrorDiagnostic[];

  /**
   * Normalized warnings from parsing.
   * This should include ALL warnings from lexing, parsing, and any plugin-level issues.
   * Plugins should convert all warnings to normalized WarningDiagnostic format.
   * Always an array (empty if no warnings).
   */
  warnings: WarningDiagnostic[];
};

/** The single parser-result contract carried by Context during the cutover. */
export type ParsedDocument = Stylesheet;

export type SafeParseOptions = {
  /*
   * There is no `trackLines` here. Line-aware parsing is a property of the
   * compiled grammar table a parser package loads, chosen by importing that
   * package's `./positions` entry; an option would force one module to name
   * both tables, and Node executes every module it statically imports.
   */

  /**
   * The compile-level option bag threaded to a plugin's `safeParse` (the caller
   * passes the render {@link Context}'s `opts`). Includes `allowExtendSelectors`,
   * which is not a {@link ContextOptions} field.
   */
  compilerOptions?: ContextOptions & {
    /** Extend-selector kinds a plugin permits. */
    allowExtendSelectors?: ExtendSelectorKind[];

    /** Jess `$apply` selector kinds a plugin permits. Defaults to class-only. */
    allowApplySelectors?: ApplySelectorKind[];
  };
  importOptions?: ImportOptions;

  /**
   * The settings that cover this source (its folder's `styles.config`, then its
   * language's settings, then the compile's own), when the host supplies them.
   * A plugin reads the settings for this document from them in place of
   * `compilerOptions`, and over its own constructor options, so a setting
   * reaches only the files it covers.
   */
  sourceOptions?: SourceOptions;

  /** The `styles.config` file `sourceOptions` were read from ({@link SourceSettings.configFile}). */
  sourceConfigFile?: SourceSettings['configFile'];
};

/**
 * A rendered URL target together with the source identities needed by a
 * dialect-owned transform. Context supplies these facts from the active
 * document; plugins must not resolve or re-read either file to rewrite a URL.
 */
export interface UrlTransformRequest {
  /** The unquoted URL target after value evaluation. */
  value: string;

  /** Whether the target was authored as a quoted URL token. */
  quoted: boolean;

  /**
   * The typed syntax that owns the path. Direct quoted imports use import-path
   * rewriting, while `url(...)` keeps URL-only policy such as query arguments.
   * Context always supplies this fact so plugin implementations do not need to
   * reconstruct it from target bytes. Omission by an older direct caller keeps
   * ordinary URL behavior.
   */
  kind?: 'url' | 'import';

  /** The document that authored this URL. */
  fromFilePath?: string;

  /** The entry document currently being rendered. */
  entryFilePath?: string;
}

/** One file a stylesheet names, as {@link PluginInterface.tryImport} and {@link PluginInterface.resolve} are asked about it. */
export interface ImportRequest {
  /** The name as the stylesheet writes it (`foo` in `@import "foo"`), or as {@link PluginInterface.renameImport} changed it. In a remote stylesheet, the URL it makes. */
  readonly specifier: string;

  /** The {@link PluginInterface.name} of the plugin whose document wrote it; undefined for the entry file. */
  readonly importer: string | undefined;
}

/**
 * A module-configuration request handed to the PROVIDING plugin (the plugin that
 * supplies the configured module, chosen by extension). Spec R6 Part E §E.4: the
 * provider's dialect owns "what a value does" — it decides whether a configured
 * name is a valid knob and may reject. Core owns the actual scope write (it owns
 * the eval frame) and the `with`/`set` propagation (§E.2); the provider only
 * validates the NAMES against the module's own declarations.
 */
export interface ModuleConfigRequest {
  /** `with` = this import edge only; `set` = persists onward (§E.2). */
  kind: 'with' | 'set';

  /** The module's own top-level statements, so a provider can see which names it declares as knobs (`!default`, `?:`). */
  moduleRules: readonly Statement[];

  /** The configured names supplied by the importer. */
  bindings: readonly { name: string }[];
}

/** One rejected configuration name plus a human-facing reason. */
export interface ModuleConfigRejection {
  name: string;
  message: string;
}

/**
 * Where a plugin instance came from: the module, its export (a factory) and
 * the arguments the factory was called with. A compile that runs in the
 * `@jesscss/plugin-js` sandbox recreates the plugin from this; the instance
 * itself never crosses.
 */
export interface PluginModuleIdentity {
  module: string;
  exportName: string;
  args: readonly unknown[];
}

/**
 * Records on `plugin` the factory that made it ({@link PluginModuleIdentity}).
 * A plugin factory (a Jess plugin, or a Less plugin object passed in options)
 * calls this with its own `import.meta.url`, its export name and its arguments. Trailing `undefined` arguments are dropped, so the factory
 * sees its own defaults when it runs again.
 */
export const recordPluginModule = <P extends object>(
  plugin: P,
  module: string,
  exportName: string,
  args: readonly unknown[]
): P => {
  let end = args.length;
  while (end > 0 && args[end - 1] === undefined) {
    end--;
  }
  Object.defineProperty(plugin, 'pluginModule', {
    value: { module, exportName, args: args.slice(0, end) },
    configurable: true
  });
  return plugin;
};

/**
 * What a script plugin is told about the render that reaches a script: how to
 * move that render into the sandbox. Set by the compiler per render.
 */
export interface ScriptSandboxRoute {
  /**
   * Abandons this render where it is and runs it again, whole, in the sandbox.
   * The returned promise never settles.
   */
  reroute(): Promise<never>;
}

export { rerouteForPlacedPlugins } from './plugin-reroute.js';

/** Runs one JavaScript expression, with the CSS of each variable it reads as `this.name.toJS()`. */
export type InlineJavaScript = (code: string, variables: Readonly<Record<string, string>>) =>
  | { readonly number: number }
  | { readonly string: string }
  | { readonly text: string }
  | { readonly error: string };

export interface PluginInterface {
  /**
   * e.g. 'less-plugin'
   */
  name: string;

  /** The factory that made this instance; see {@link recordPluginModule}. */
  readonly pluginModule?: PluginModuleIdentity;

  /**
   * The mode settings this plugin was built with (`lessPlugin({ strict: true })`):
   * the lowest place a host resolves each of its sources' settings from
   * (DESIGN-DECISIONS C19(2)), so a `strict` here is decided with the rest.
   */
  readonly ownSettings?: Readonly<Record<string, unknown>>;

  /**
   * The extensions this plugin reads, with their dot (`['.scss']`). A file of one is
   * found by the name it is written with, and no plugin code runs to ask.
   */
  supportedExtensions?: string[];

  /**
   * The name to look for instead of the one a stylesheet writes, such as an alias's
   * target: `@/theme` -> `/Users/foo/src/theme`, `~pkg/theme` -> `pkg/theme`. Asked
   * once, before anything looks for the file, so the new name is found as if the
   * stylesheet had it: with its extension left out, or in a package. The first
   * plugin that answers is the one. Not asked about a URL.
   */
  renameImport?(specifier: string): string | undefined;

  /**
   * The names to try, best first, for a file that no other plugin supports by its
   * extension, or that is not there as written; nothing to not try. Only a stylesheet
   * is asked about: a script or a data file is named in full. The plugin of the importing document
   * ({@link ImportRequest.importer}) is asked first, then the others in their order,
   * until one of the names is a file. A plugin without this method writes every name
   * in full. Less answers `theme.txt`, `theme.txt.less` for
   * `@import "theme.txt"` in a Less document, and Sass its partials and indexes.
   *
   * The file is parsed by the plugin that supports its extension, and when none does,
   * by the plugin that named it.
   */
  tryImport?(request: ImportRequest): string[] | undefined;

  /**
   * e.g.
   *   `./foo` -> `/Users/foo/bar/foo`
   *   `one/two` -> `/Users/foo/node_modules/one/two`
   *
   * Does not attempt to check if the path exists.
   * Note: paths may already be absolute.
   *
   * If the plugin has nothing to change, return `null` or return the array as-is.
   *
   * @note - I suppose a plugin doesn't have to resolve to an absolute path, if it's
   *         using some other method to handle the resolved paths in `locate()`.
   *         To that end, `locate()` shouldn't presume that the paths are absolute.
   *
   * `request` is the import as written, for a plugin that finds files by that name.
   */
  resolve?(path: string | string[], currentDir: string, searchPaths: string[], request?: ImportRequest): null | string[] | Promise<null | string[]>;

  /**
   * Explicit opt-in for an external import identifier (a URL or
   * protocol-relative specifier). Context asks this before an `@import` (an
   * `(inline)` one included) enters the normal resolve → locate → source → parse
   * pipeline. A positive result does not
   * fetch: this plugin must still resolve and locate the source through those
   * ordinary capabilities. Unclaimed, an external import stays a CSS terminal.
   * An import written inside a remote document is rebased onto that document's
   * URL first, so it is asked here too. Throwing rejects the import as an error.
   *
   * `mustLoad` is true when the import can never stay a CSS `@import` —
   * `(inline)`, `(reference)`, `(less)`, `@-import`, `@compose`. Unclaimed, such
   * an import is an error; a plugin that will not load it may throw first to
   * give its own reason.
   */
  canResolveImport?(specifier: string, currentDir: string, searchPaths: string[], mustLoad: boolean): boolean | Promise<boolean>;

  /**
   * Pick the first one that exists. Return null to let another plugin handle the
   * path. A path no plugin answers for is looked up on disk ({@link locateFile}),
   * so a plugin implements this only for files it finds some other way.
   */
  locate?(pathCandidates: string[], currentDir: string): null | string | Promise<string | null>;

  /**
   * Get the source code for the file. Context asks only the plugin whose
   * `locate` returned the path; without one, the file is read from disk
   * ({@link readSourceFile}).
   */
  getSource?(absoluteFilePath: string): Promise<string>;

  /** No errors thrown; successful parser plugins return `document: Stylesheet`. */
  safeParse?(filePath: string, source: string, options?: SafeParseOptions): ISafeParseResult;

  /**
   * Loads what `safeParse` needs, for a plugin that defers loading its parser
   * until a document of its language is parsed. Context awaits it before every
   * `safeParse` call; once the parser is loaded it returns nothing.
   */
  loadParser?(): void | Promise<void>;

  /**
   * Optionally transform a rendered URL or direct quoted import target owned by
   * this plugin's active document. This is intentionally not import resolution:
   * Context already owns source identity and imports have been parsed before
   * rendering.
   */
  transformUrl?(request: UrlTransformRequest): string | undefined;

  /**
   * The URL option {@link transformUrl} would add to `request` that an escaped
   * `url()` body does not get, since no URL option changes an escaped string
   * (ledger V3), or `undefined`. Less names `urlArgs`: the author loses the
   * argument Less 4 added, so it is reported where the `url()` is written.
   */
  escapedUrlSkips?(request: UrlTransformRequest): string | undefined;

  /**
   * If this method exists, then the plugin can return a JS module / object.
   * `route` is the render's {@link ScriptSandboxRoute}, when it has one.
   */
  import?(absoluteFilePath: string, route?: ScriptSandboxRoute): Promise<Record<string, any>>;

  /**
   * The package module a `@use` specifier this plugin provides names
   * (`#less` → `@jesscss/fns/less`), for code that imports the same functions
   * outside the compile: the browser runtime module (ledger A4).
   */
  packageModule?(specifier: string): string | undefined;

  /**
   * Claim a resolved module path before extension-based executable-module
   * selection. This is for trusted package-owned modules whose file extension
   * is also used by sandboxed user scripts. A plugin that parses stylesheets
   * (`safeParse`) is asked to import only the files it claims here.
   */
  canImportModule?(absoluteFilePath: string): boolean;

  /**
   * Optional executable-plugin loader. Context selects this capability by file
   * extension just like ordinary module import; the dialect adapter owns the
   * returned module ABI. Kept distinct from `import()` because a legacy plugin
   * runtime may require a constrained execution environment.
   */
  importPlugin?(absoluteFilePath: string, options?: string | null, route?: ScriptSandboxRoute): Promise<unknown>;

  /**
   * True when `importPlugin` runs every script in the sandbox: given a render's
   * {@link ScriptSandboxRoute}, it moves the render there instead of loading
   * the script. A render reaching a `@plugin` this plugin serves can then move
   * as soon as the `@plugin` is planned, before evaluation reaches it.
   */
  readonly sandboxesScripts?: boolean;

  /** Loads what runs Less's inline JavaScript, where that code can read nothing of this machine. */
  inlineJavaScript?(route?: ScriptSandboxRoute): Promise<InlineJavaScript>;

  /** Called at the start of a compile, before its entry is parsed. */
  prewarm?(): void | Promise<void>;
  dispose?(): void | Promise<void>;

  /**
   * Validate a `@compose "m" with { … }` / `set { … }` configuration for a module
   * this plugin provides (spec R6 Part E §E.4). Return the rejected names (a name
   * that is not a knob / not declared / a typo), or nothing / an empty array to
   * accept. `plugin-less` is permissive (no implementation — every name is
   * accepted); `plugin-scss` rejects a name not declared `!default`, `plugin-jess`
   * a name not declared `?:`. Core applies the accepted bindings to the module's
   * outer scope and owns `with`/`set` propagation.
   */
  applyModuleConfig?(request: ModuleConfigRequest): readonly ModuleConfigRejection[] | void;

  /**
   * The value evaluator for the documents this plugin parses: its language's
   * built-in functions and value semantics. A document is evaluated with its
   * own plugin's evaluator, whichever document imported it (DESIGN-DECISIONS C19).
   */
  readonly valueEvaluator?: ValueEvaluator;

  /**
   * Whether a parentless root `&` combined with other selector content in this
   * plugin's documents is reported: a `selector/parentless-ampersand` warning
   * when a selector is left (`& .x` writes `.x`, ledger O9), an error when no
   * selector is (`& + &`, `&&`). A lone `&` is never reported. Less sets it; the
   * `.jess` form has no ruling yet.
   */
  readonly diagnosesParentlessAmpersand?: boolean;

  /**
   * Whether this plugin's documents have Sass's module members: a script
   * module's functions are called by their own names, and an assignment to a
   * variable of an `as *` module is one to the module's.
   */
  readonly sassModuleMembers?: boolean;

  /**
   * The module and export names a `.jess` file converted from this plugin's
   * documents imports their built-in functions from (`emitJess`'s `functions`).
   * A plugin without it parses no document a converter turns into `.jess`.
   */
  jessFunctions?(): NonNullable<EmitJessOptions['functions']>;

  /** Optional compiler hooks used by compatibility plugins. */
  setContext?(context: Context): void;
  setCurrentFilePath?(filePath: string): void;

  /**
   * Changes the finished CSS, as a minifier or Autoprefixer does. Plugins run in
   * order, each on what the last one returned.
   */
  postProcessCss?(output: FinishedCss): FinishedCss | Promise<FinishedCss>;

  /** Whether `postProcessCss` may not know CSS nesting: nested rules are then flattened unless `collapseNesting` is set. */
  readonly needsFlatCss?: boolean;
}

/** A compile's CSS, before the comment that names its source map is added. */
export type FinishedCss = {
  readonly css: string;

  /** The source map of `css`, as JSON, when the compile makes one. A plugin that moves text returns the map of the new CSS. */
  readonly map?: string;
};

/**
 * Each path made absolute from the importing folder, then from each search path.
 * A URL is not a path, so it passes through for the plugin that claims it.
 */
export function resolvePaths(filePath: string | readonly string[], currentDir: string, searchPaths: readonly string[]): string[] {
  const paths = typeof filePath === 'string' ? [filePath] : filePath;
  return [...new Set([currentDir, ...searchPaths].flatMap((base) => {
    const baseDir = isAbsolute(base) ? base : join(currentDir, base);
    return paths.map(path => EXTERNAL_IMPORT_SPECIFIER.test(path) ? path : resolve(baseDir, path));
  }))];
}

/** The first candidate that is a file on disk, not a folder. A URL is not a file, so it is left to the plugin that claims it. */
export function locateFile(pathCandidates: readonly string[], currentDir: string): string | null {
  for (const candidate of pathCandidates) {
    if (EXTERNAL_IMPORT_SPECIFIER.test(candidate)) {
      continue;
    }
    const absolutePath = isAbsolute(candidate) ? candidate : join(currentDir, candidate);
    try {
      if (fs.statSync(absolutePath, { throwIfNoEntry: false })?.isDirectory() === false) {
        return absolutePath;
      }
    } catch (error) {
      /* A path no file can have (too long, a NUL) is only missing; a host that refuses the read says so. */
      if (fs.existsSync(absolutePath)) {
        throw error;
      }
    }
  }
  return null;
}

/** A file's text from disk. `TextDecoder` drops a UTF-8 byte order mark, which is no part of the stylesheet. */
export async function readSourceFile(absoluteFilePath: string): Promise<string> {
  return new TextDecoder().decode(await readFile(absoluteFilePath));
}

export abstract class AbstractPlugin implements PluginInterface {
  abstract name: string;

  /** Path joining only ({@link resolvePaths}). Node resolution is in other plugins. */
  resolve(filePath: string | string[], currentDir: string, searchPaths: string[]) {
    return resolvePaths(filePath, currentDir, searchPaths);
  }

  /** Implement using the JS plugin w/ Deno */
  /*
   * import(absoluteFilePath: string): Promise<Record<string, any>> {
   * return import(absoluteFilePath);
   * }
   */
}

export type Plugin = <T extends Record<string, any>>(opts?: T) => PluginInterface;
