import type {
  FunctionMode,
  UnresolvedBuiltinsMode,
  MathMode,
  ModuleMode,
  OutputOptions as CoreOutputOptions,
  SelectorPolicyKind as CoreSelectorPolicyKind,
  SourceMapOptions,
  UnitMode
} from '@jesscss/core';

export type { FunctionMode, MathMode, ModuleMode, UnitMode, UnresolvedBuiltinsMode };

/**
 * The selector kinds a `styles.config` may allow. Core's `'placeholder'` kind
 * is left out of the config surface until the owner decides whether it belongs.
 */
export type SelectorPolicyKind = Exclude<CoreSelectorPolicyKind, 'placeholder'>;
export type ExtendSelectorKind = SelectorPolicyKind;
export type ApplySelectorKind = SelectorPolicyKind;

/**
 * Less compiler options
 * Based on less.js default-options.js and bin/lessc
 */
export interface LessOptions {
  /**
   * Restrict which selector shapes are allowed in extend targets.
   * When set, any other selector kind is a parse error.
   *
   * `class` is narrower than `basic`: it accepts `.utility`, while `basic`
   * also accepts non-pseudo simple selectors such as `#id`, `button`, and `[attr]`.
   */
  allowExtendSelectors?: ExtendSelectorKind[];
  allowApplySelectors?: ApplySelectorKind[];

  /**
   * Inline Javascript - @plugin still allowed
   * @default false
   */
  javascriptEnabled?: boolean;

  /**
   * @deprecated Use `disableScriptModules` instead.
   */
  disablePluginRule?: boolean;

  /**
   * Outputs a makefile import dependency list to stdout.
   * @default false
   */
  depends?: boolean;

  /**
   * @deprecated Compress using less built-in compression.
   * This does an okay job but does not utilise all the tricks of
   * dedicated css compression.
   * @default false
   */
  compress?: boolean;

  /**
   * Runs the less parser and just reports errors without any output.
   * @default false
   */
  lint?: boolean;

  /**
   * Sets available include paths.
   * If the file in an @import rule does not exist at that exact location,
   * less will look for it at the location(s) passed to this option.
   * @default []
   */
  paths?: string[];

  /**
   * Controls whether Less imports are loaded and emitted.
   *
   * Less's `processImports: false` path skips import processing; imported
   * stylesheets are neither loaded nor preserved as CSS `@import` statements.
   *
   * @default true
   */
  processImports?: boolean;

  /**
   * Color output in the terminal
   * @default true
   */
  color?: boolean;

  /**
   * @deprecated Removed (owner ruling 2026-10-09): accepted, but it has no
   * effect. Every `@import` is processed where it is written, a selector block
   * included. Setting it reports a `deprecation/strict-imports-option` warning.
   *
   * @default false
   */
  strictImports?: boolean;

  /**
   * @deprecated Accepted for Less 4.x compatibility, but it has no effect:
   * remote imports are https-only and always verify the server certificate.
   * Setting it reports a `deprecation/insecure-option` warning.
   *
   * @default false
   */
  insecure?: boolean;

  /**
   * @deprecated Accepted for Less 4.x compatibility, but it has no effect:
   * `data-uri()` always inlines the file, where Less 4 fell back to `url()` for
   * a file too large for IE8. Setting it reports a
   * `deprecation/ie-compat-option` warning.
   *
   * @default false
   */
  ieCompat?: boolean;

  /**
   * Allows you to add a path to every generated import and url in your css.
   * This does not affect less import statements that are processed, just ones
   * that are left in the output css.
   * @default ''
   */
  rootpath?: string;

  /**
   * By default URLs are kept as-is, so if you import a file in a sub-directory
   * that references an image, exactly the same URL will be output in the css.
   * This option allows you to re-write URL's in imported files so that the
   * URL is always relative to the base imported file
   * @default false
   */
  rewriteUrls?: boolean | 'all' | 'local' | 'off';

  /**
   * @deprecated Use `rewriteUrls` instead. The Less 4.x boolean alias of
   * `rewriteUrls`: `true` means `rewriteUrls: 'all'`; `false` leaves the default.
   * An explicit `rewriteUrls` wins; otherwise it warns.
   * @default undefined
   */
  relativeUrls?: boolean;

  /**
   * How to process math operations
   * - 'always': eagerly try to solve all operations
   * - 'parens-division': require parens for division "/"
   * - 'parens' or 'strict': require parens for all operations
   * @default 'parens-division'
   */
  mathMode?: MathMode;

  /**
   * How to handle unit conversions in math operations
   * - 'loose': Less's default 1.x-4.x behavior
   * - 'preserve': Create calc() expressions for unit errors
   * - 'strict': strict unit mode
   * @default 'preserve'
   */
  unitMode?: UnitMode;

  /**
   * How to handle an optional/global function call that matched a registered
   * function but couldn't be evaluated (no matching signature, or it threw) —
   * e.g. `unit(red)`, `color("x")`. Mirrors {@link unitMode}.
   * - 'preserve': render the call as-is (like an unknown CSS function) + warn
   * - 'error': throw the underlying function error (Less 4.x behavior)
   * Unknown function names always render as-is regardless.
   * @default 'preserve'
   */
  functionMode?: FunctionMode;

  /**
   * Whether to report a namespaced built-in (`@less.fade(…)`, `color.adjust(…)`)
   * that did not compute at compile time, so its output depends on the browser
   * supporting the form it printed.
   * @default 'off'
   */
  unresolvedBuiltins?: UnresolvedBuiltinsMode;

  /**
   * Whether the Less built-in functions are ambient in a `.less` file
   * - 'auto': decided per file. A file that uses `@use` or `@compose` is in
   *   modern mode (`@export` will join them when Less implements it); any other
   *   file is legacy, and the built-ins compute as written
   * - 'modern': every `.less` file is in modern mode
   * In modern mode a Less built-in must be imported; a call to one that is not
   * imported is treated like an unknown CSS function: its name and call shape
   * stay, and its arguments are evaluated.
   * @default 'auto'
   */
  moduleMode?: ModuleMode;

  /**
   * @deprecated Use `mathMode` instead. This option maps to `mathMode` as follows:
   * - 0 or 'always' → 'always'
   * - 1 or 'parens-division' → 'parens-division'
   * - 2 or 'parens' or 'strict' → 'parens'
   * - 3 or 'strict-legacy' → 'parens' (removed, will default to 'strict)
   * @default undefined (uses mathMode if provided, otherwise 'parens-division')
   */
  math?: 0 | 1 | 2 | 3 | MathMode | 'strict-legacy';

  /**
   * @deprecated Use `mathMode` instead. The Less 4.x boolean alias of `math`:
   * `true` sets `mathMode` to 'parens'; `false` leaves the default
   * ('parens-division'). An explicit `mathMode` or `math` wins; otherwise it warns.
   * @default undefined
   */
  strictMath?: boolean;

  /**
   * @deprecated Use `unitMode` instead. If `true`, sets `unitMode` to 'strict';
   * `false` leaves the default ('preserve'), never the Less 4.x 'loose' fold.
   * An explicit `unitMode` wins; otherwise it warns.
   * @default undefined
   */
  strictUnits?: boolean;

  /**
   * Effectively the declaration is put at the top of your base Less file,
   * meaning it can be used but it also can be overridden if this variable
   * is defined in the file.
   * @default null
   */
  globalVars?: Record<string, string> | null;

  /**
   * As opposed to the global variable option, this puts the declaration at the
   * end of your base file, meaning it will override anything defined in your Less file.
   * @default null
   */
  modifyVars?: Record<string, string> | null;

  /**
   * This option allows you to specify a argument to go on to every URL.
   * @default ''
   */
  urlArgs?: string;

  /**
   * @deprecated Accepted for Less 4.x compatibility, but it has no effect: no
   * line-number comments or `-sass-debug-info` media queries are emitted. Setting
   * it reports a `deprecation/dump-line-numbers-option` warning. Use source maps instead.
   *
   * @default undefined
   */
  dumpLineNumbers?: string;

  /**
   * Source map options
   * @default undefined
   */
  sourceMap?: boolean | SourceMapOptions;

  /**
   * Verbose output
   * @default false
   */
  verbose?: boolean;

  /**
   * Silent mode (suppress errors)
   * @default false
   */
  silent?: boolean;

  /**
   * Quiet mode (suppress warnings)
   * @default false
   */
  quiet?: boolean;

  /**
   * Convenience preset. When `true`, sets the strict bundle for any of the
   * following left `undefined` (individual options always win):
   * - `unitMode: 'strict'`
   * - `allowLeakyScope: false`
   * - `allowCallerScope: false` (an explicit `false`, so a legacy `.less` file
   *   no longer reads from the caller)
   * - `allowOverloadedImport: false`
   *
   * Modeled after `tsconfig` `strict`: it only *sets* semantic options, it is not
   * itself a mode.
   * @default false
   */
  strict?: boolean;

  /**
   * Whether re-importing a file/namespace may contribute *overloaded* (duplicated,
   * additively-merged) definitions rather than being de-duplicated like Less's
   * `@import (once)`. `strict` sets this to `false`.
   * @default true
   */
  allowOverloadedImport?: boolean;

  /**
   * Legacy Less behavior. Controls whether mixins and detached rulesets "leak"
   * their inner rules OUT into the caller (R9).
   * When true:
   * - Mixins: Mixin and VarDeclaration nodes are 'public' and 'optional' respectively
   * - Detached rulesets: Mixin and VarDeclaration nodes are 'public' and 'private' respectively
   * When false:
   * - Both mixins and detached rulesets: Mixin and VarDeclaration nodes are 'private'
   * @default true
   */
  allowLeakyScope?: boolean;

  /**
   * @deprecated Use `allowLeakyScope` instead. Retained as an alias: when
   * `leakyScope` is set and `allowLeakyScope` is not, `leakyScope` is used.
   */
  leakyScope?: boolean;

  /**
   * Whether a mixin-call / detached-ruleset / value-lambda BODY may read a
   * variable, or call a mixin, from the place it is called, when its own
   * definition chain cannot answer: no binding of that variable, or no mixin
   * that can be called with those arguments (the legacy Less caller read).
   *
   * Unset, a `.less` file decides for itself: a legacy file (no `@use`,
   * `@compose` or `@expose`) reads from the caller, and a file with any of them,
   * or any file under `moduleMode: 'modern'`, does not. The file that defines the
   * body decides. An explicit `true` or `false` wins, and `strict` counts as an
   * explicit `false`. Unset, `.scss` and `.jess` bodies never read from the
   * caller; an explicit `true` that reaches them turns it on there too.
   * @default undefined
   */
  allowCallerScope?: boolean;

  /**
   * @deprecated This is legacy Less behavior.
   *
   * Whether to bubble root-only at-rules (@font-face, @keyframes, etc.) to the root
   * when they are nested inside rulesets. Modern CSS supports nesting these at-rules.
   * @default true
   */
  bubbleRootAtRules?: boolean;
}

export interface ScssOptions {
  allowExtendSelectors?: ExtendSelectorKind[];
  allowApplySelectors?: ApplySelectorKind[];
  unitMode?: UnitMode;

  [key: string]: any;
}

/**
 * Base interface for file-matching options
 */
export interface FileMatchOptions {
  /**
   * File path, relative path, or glob pattern for matching.
   * If omitted, the options serve as defaults.
   */
  file?: string;
}

/**
 * Input file options - can override compile and language settings per input file
 */
export interface InputOptions extends FileMatchOptions {
  // Compile-level options that can be overridden per-input
  mathMode?: MathMode;
  unitMode?: UnitMode;
  functionMode?: FunctionMode;
  unresolvedBuiltins?: UnresolvedBuiltinsMode;
  strict?: boolean;
  allowOverloadedImport?: boolean;
  processImports?: boolean;
  allowExtendSelectors?: ExtendSelectorKind[];
  disableScriptModules?: boolean;

  /**
   * @deprecated Use `disableScriptModules` instead.
   */
  disablePluginRule?: boolean;
  searchPaths?: string[];

  // Less-specific options that can be overridden per-input
  javascriptEnabled?: boolean;
  paths?: string[];
  globalVars?: Record<string, string> | null;
  modifyVars?: Record<string, string> | null;
  rewriteUrls?: boolean | 'all' | 'local' | 'off';
  rootpath?: string;
  allowLeakyScope?: boolean;

  /** @deprecated Use `allowLeakyScope`. Alias: used when `allowLeakyScope` is unset. */
  leakyScope?: boolean;
  allowCallerScope?: boolean;
  bubbleRootAtRules?: boolean;

  /** Allow additional language-specific options */
  [key: string]: any;
}

/**
 * Output file options - can override output settings per output file
 */
export interface OutputOptions extends FileMatchOptions, CoreOutputOptions {
  /** Allow additional options */
  [key: string]: any;
}

export type LintSeverity = 'off' | 'warn' | 'error';
export interface LintRuleOptions {
  /**
   * Stylelint-compatible ignore switches for rules that support secondary
   * options.
   */
  ignore?: readonly string[];

  /**
   * Opt-in subfamilies for rules whose default policy intentionally stays
   * narrower than their shared detector.
   */
  include?: readonly string[];

  /**
   * Regular expression for opt-in naming rules such as selector-class-pattern,
   * custom-property-pattern, and keyframes-name-pattern.
   */
  pattern?: string | RegExp;

  /**
   * Preferred notation for opt-in convention rules such as
   * color-function-notation, alpha-value-notation, and hue-degree-notation.
   */
  notation?: string;

  /** Allow rule-specific options without forcing every rule into a shared shape. */
  [key: string]: unknown;
}

export type LintRuleSetting = LintSeverity | null | readonly [LintSeverity | null, LintRuleOptions?];

export interface LintConfig {
  /**
   * File paths or glob patterns to lint when the CLI is run without positional
   * patterns.
   */
  files?: string | string[];

  /**
   * File paths or glob patterns excluded from linting.
   */
  ignoreFiles?: string | string[];

  /**
   * Whether parser syntax diagnostics are surfaced by lint.
   *
   * @default true
   */
  reportSyntax?: boolean;

  /**
   * Additional CSS property names accepted by unknown-property diagnostics.
   * Mirrors VSCode's `validProperties` stylesheet setting.
   */
  validProperties?: readonly string[];

  /**
   * Per-rule policy. Jess uses Stylelint-familiar rule names where the rule
   * intent matches, and names Jess-only diagnostics under Jess-owned namespaces.
   * `null` and `off` suppress a rule; `warn` and `error` set its severity.
   * Tuple settings accept secondary rule options in a Stylelint-like shape,
   * for example `['warn', { ignore: ['consecutive-duplicates'] }]`.
   */
  rules?: Record<string, LintRuleSetting>;

  /**
   * Diagnostic-code policy for parser/compiler-style diagnostics and a
   * compatibility alias for lint rules. When a code maps to a lint rule,
   * `rules` is preferred; codes without lint rule names stay here.
   */
  diagnostics?: Record<string, LintSeverity>;
}

export interface StylesConfig {
  compile?: {
    /**
     * Plugins can be specified as:
     * - Plugin instances (PluginInterface from @jesscss/core)
     * - String keys (plugin names that get resolved elsewhere)
     *
     * @note - Using `any` here to avoid circular dependency with @jesscss/core.
     *         The actual type is PluginInterface from @jesscss/core.
     */
    plugins?: Array<any | string>;
    searchPaths?: string[];
    mathMode?: MathMode;
    unitMode?: UnitMode;
    functionMode?: FunctionMode;
    unresolvedBuiltins?: UnresolvedBuiltinsMode;

    /** See {@link LessOptions.strict}. Expanded onto the other compile modes. */
    strict?: boolean;

    /** See {@link LessOptions.allowOverloadedImport}. */
    allowOverloadedImport?: boolean;

    /** See {@link LessOptions.allowLeakyScope}. */
    allowLeakyScope?: boolean;

    /** @deprecated See {@link LessOptions.leakyScope}. */
    leakyScope?: boolean;

    /** See {@link LessOptions.allowCallerScope}. */
    allowCallerScope?: boolean;

    /** See {@link LessOptions.processImports}. */
    processImports?: boolean;
    allowExtendSelectors?: ExtendSelectorKind[];
    allowApplySelectors?: ApplySelectorKind[];
    disableScriptModules?: boolean;

    /**
     * @deprecated Use `disableScriptModules` instead.
     */
    disablePluginRule?: boolean;

    /**
     * Filesystem root that Less `@plugin` / script-module scripts are allowed to
     * be read from. When set, it overrides the default (the entry file's
     * directory). Paths outside this root are rejected by @jesscss/plugin-js.
     */
    jsReadRoot?: string;
  };

  /**
   * Input file options. Can be a single object for defaults, or an array
   * where entries can have a `file` property (path or glob) to match specific inputs.
   * Entries without a `file` property serve as defaults.
   */
  input?: InputOptions | InputOptions[];

  /**
   * Output file options. Can be a single object for defaults, or an array
   * where entries can have a `file` property (path or glob) to match specific outputs.
   * Entries without a `file` property serve as defaults.
   */
  output?: OutputOptions | OutputOptions[];
  lint?: LintConfig;
  language?: {
    less?: LessOptions;
    scss?: ScssOptions;
    css?: SourceDialectOptions;
    jess?: SourceDialectOptions;
    [key: string]: LessOptions | ScssOptions | SourceDialectOptions | Record<string, unknown> | undefined;
  };
}

/**
 * What a `.css` or `.jess` file's compile reads from its `language.<lang>`
 * block: the per-file modes and selector policies core resolves for every
 * source (its `SourceOptions`). Neither dialect plugin reads anything else.
 */
export interface SourceDialectOptions {
  mathMode?: MathMode;
  unitMode?: UnitMode;
  functionMode?: FunctionMode;
  unresolvedBuiltins?: UnresolvedBuiltinsMode;
  allowLeakyScope?: boolean;

  /** @deprecated See {@link LessOptions.leakyScope}. */
  leakyScope?: boolean;
  allowCallerScope?: boolean;
  bubbleRootAtRules?: boolean;
  processImports?: boolean;
  allowExtendSelectors?: ExtendSelectorKind[];
  allowApplySelectors?: ApplySelectorKind[];
}
