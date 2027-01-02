import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { PluginInterface } from '@jesscss/core';
import { Compiler, type ConfigOptions } from 'jess';
import type { PluginContext, RollupLog } from 'rollup';
import type { RenderResult } from './recipe.js';

export type Diagnostic = RenderResult['errors'][number] | RenderResult['warnings'][number];

/** A stylesheet's renders from one source: nested as authored, and flat (see {@link Stylesheets.compile}). */
type Rendered = { readonly source: string; nested?: RenderResult; flat?: RenderResult; reported: boolean };

export const LANGUAGES: ReadonlyMap<string, string> = new Map([['.jess', 'jess'], ['.less', 'less']]);

/** A stylesheet's JS module (`<prefix><file>.js`): an id no CSS plugin claims. */
export const MODULE = '\0jess:';

/** A CSS Modules stylesheet. */
export const MODULES = /\.module\.[^./]+$/;

/**
 * A stylesheet's CSS under Vite: a path beside the stylesheet, so `url()`,
 * `@import` and `composes` in it resolve from the stylesheet's directory, and
 * the `.module.css` ending sends a CSS Modules stylesheet through Vite's CSS
 * Modules. It keeps the stylesheet's whole name, so `a.module.less` and
 * `a.module.jess` stay two stylesheets. No such file exists; the plugin's `load` serves it.
 */
export const cssId = (file: string): string => `${file}${MODULES.test(file) ? '.module.css' : '.css'}`;

/** The stylesheets of one build or dev server, and each one's render. */
export class Stylesheets {
  /** Under Vite, the project root its dev server's URLs start from. */
  viteRoot: string | undefined;

  /** Whether Vite's dev server wants CSS source maps. */
  viteMaps = false;

  /** Under Vite, the plugin that follows its aliases. */
  viteAliases: PluginInterface | undefined;

  /** Under Vite, each stylesheet by the id of its CSS. */
  readonly #byCssId = new Map<string, string>();

  readonly #compiler = new Compiler();
  readonly #config: Partial<ConfigOptions> | undefined;
  readonly #renders = new Map<string, Rendered>();

  constructor(config: Partial<ConfigOptions> | undefined) {
    this.#config = config;
  }

  /**
   * Compiles a stylesheet; `flat` without nesting, for a step after this one that
   * reads one selector at a time. It is `'native'` whatever the config says:
   * `false` is what that step can't read, and `'compact'` folds
   * `:deep(.a), .b` into one `:is()`, where `.b` loses its scope.
   */
  compile(file: string, source: string, language: string, flat: boolean): Promise<RenderResult> {
    const config = { ...this.#config, suppressWarnings: true };
    if (this.viteRoot !== undefined) {
      /* Vite writes the map comment itself in dev, and has no CSS maps in a build. */
      const output = { sourceMap: this.viteMaps && { disableSourcemapAnnotation: true }, ...(flat ? { collapseNesting: 'native' as const } : {}) };
      config.output = Array.isArray(config.output) ? [...config.output, output] : { ...config.output, ...output };
    }
    if (this.viteAliases !== undefined) {
      config.compile = { ...config.compile, plugins: [...config.compile?.plugins ?? [], this.viteAliases] };
    }
    return this.#compiler.renderToResult({ filePath: file, source, language }, config);
  }

  /** A stylesheet's render from its current source, which its module and its CSS share. */
  async #rendered(file: string, flat: boolean): Promise<{ current: Rendered; result: RenderResult }> {
    const source = new TextDecoder().decode(await readFile(file)); // drops a byte order mark
    let current = this.#renders.get(file);
    if (current?.source !== source) {
      current = { source, reported: false };
      this.#renders.set(file, current);
    }

    /* Vite's CSS Modules step drops a nested `:global { … }`. */
    const level = flat || (this.viteRoot !== undefined && MODULES.test(file)) ? 'flat' : 'nested';
    const result = current[level] ??= await this.compile(file, source, LANGUAGES.get(path.extname(file))!, level === 'flat');
    return { current, result };
  }

  /** Drops each render that read `file`, or may be reading it now, and each that failed, which a new file may fix. */
  changed(file: string): void {
    for (const [sheet, { nested, flat }] of this.#renders) {
      if ((nested ?? flat) === undefined || [nested, flat].some(result => result !== undefined && (result.errors.length > 0 || result.loadedUrls.some(url => path.resolve(url) === path.resolve(file))))) {
        this.#renders.delete(sheet);
      }
    }
  }

  /** A stylesheet's current render, its diagnostics not reported. */
  async current(file: string): Promise<RenderResult> {
    return (await this.#rendered(file, false)).result;
  }

  /** A stylesheet's current render, its diagnostics reported: a warning once. */
  async render(context: PluginContext, file: string, flat = false): Promise<RenderResult> {
    context.addWatchFile(file);
    const { current, result } = await this.#rendered(file, flat);
    watchImports(context, result);
    report(context, file, current.reported ? { ...result, warnings: [] } : result);
    current.reported = true;
    return result;
  }

  /** The render a build made of `file`. */
  last(file: string): RenderResult | undefined {
    return this.#renders.get(file)?.nested;
  }

  /** A render's CSS as Vite takes it, with its source map when Vite wants one. */
  cssOf(result: RenderResult, file: string): { code: string; map: SourceMap | null } {
    return { code: result.css, map: this.viteMaps ? mapOf(result, file) : null };
  }

  /** Has a stylesheet's CSS served under Vite, under the id returned. */
  serveCss(file: string): string {
    const id = cssId(file);
    this.#byCssId.set(id, file);
    return id;
  }

  /** The stylesheet whose CSS has the id `id`. */
  servedCss(id: string): string | undefined {
    return this.#byCssId.get(id);
  }

  /** The stylesheet that a module of this plugin, its CSS or its JS, is made from. */
  sheetOf(id: string): string | undefined {
    return id.startsWith(MODULE) ? id.slice(MODULE.length, -'.js'.length) : this.#byCssId.get(id);
  }

  /** The CSS id a request names (dev URLs are root-relative), carrying the request's query. */
  requested(source: string): string | undefined {
    const [request = source] = source.split('?', 1);
    const id = this.#byCssId.has(request) ? request : `${this.viteRoot}${request}`;
    return this.#byCssId.has(id) ? `${id}${source.slice(request.length)}` : undefined;
  }
}

export type SourceMap = { version: number; sources: string[]; names: string[]; mappings: string };

/** A render's source map, naming each source that is a file by its whole path, or by its path from the folder `from`. */
export function mapOf(result: RenderResult, file: string, from?: string): SourceMap | null {
  if (result.map === undefined) {
    return null;
  }
  const map: SourceMap = JSON.parse(result.map);
  return { ...map, sources: map.sources.map((source) => {
    const whole = path.resolve(path.dirname(file), source);
    if (!existsSync(whole)) {
      return source;
    }
    return from === undefined ? whole : path.relative(from, whole).replaceAll(path.sep, '/');
  }) };
}

/** Has Rollup or Vite watch the files a render read. */
export function watchImports(context: PluginContext, { loadedUrls }: RenderResult): void {
  for (const url of loadedUrls) {
    if (path.isAbsolute(url)) {
      context.addWatchFile(url);
    }
  }
}

/** Hands a render's diagnostics to Rollup or Vite; an error ends the build. */
export function report(context: PluginContext, file: string, { errors: [error], warnings }: RenderResult, toLog = (diagnostic: Diagnostic): RollupLog => log(diagnostic, file)): void {
  for (const warning of warnings) {
    context.warn(toLog(warning));
  }
  if (error !== undefined) {
    context.error(toLog(error));
  }
}

export function log(diagnostic: Diagnostic, file: string): RollupLog {
  return {
    message: diagnostic.reason && !diagnostic.message.includes(diagnostic.reason) ? `${diagnostic.message.replace(/\.$/, '')}. ${diagnostic.reason}` : diagnostic.message,
    id: file,
    ...(diagnostic.line > 0 ? { loc: { file: diagnostic.filePath ?? file, line: diagnostic.line, column: diagnostic.column } } : {})
  };
}
