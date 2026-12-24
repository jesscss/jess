import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { Compiler, type ConfigOptions } from 'jess';
import type { PluginContext, RollupLog } from 'rollup';
import type { RenderResult } from './recipe.js';

export type Diagnostic = RenderResult['errors'][number] | RenderResult['warnings'][number];

type Rendered = { readonly source: string; readonly result: RenderResult; reported: boolean };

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

  /** Under Vite, each stylesheet by the id of its CSS. */
  readonly #byCssId = new Map<string, string>();

  readonly #compiler = new Compiler();
  readonly #config: Partial<ConfigOptions> | undefined;
  readonly #renders = new Map<string, Rendered>();

  constructor(config: Partial<ConfigOptions> | undefined) {
    this.#config = config;
  }

  compile(file: string, source: string, language: string): Promise<RenderResult> {
    const config = { ...this.#config, suppressWarnings: true };
    if (this.viteRoot !== undefined) {
      /* Vite writes the map comment itself in dev, and has no CSS maps in a build. */
      const maps = { sourceMap: this.viteMaps && { disableSourcemapAnnotation: true } };
      config.output = Array.isArray(config.output) ? [...config.output, maps] : { ...config.output, ...maps };
    }
    return this.#compiler.renderToResult({ filePath: file, source, language }, config);
  }

  /** A stylesheet's render from its current source, which its module and its CSS share. */
  async #rendered(file: string): Promise<Rendered> {
    const source = await readFile(file, 'utf8');
    let current = this.#renders.get(file);
    if (current?.source !== source) {
      current = { source, result: await this.compile(file, source, LANGUAGES.get(path.extname(file))!), reported: false };
      this.#renders.set(file, current);
    }
    return current;
  }

  /** A stylesheet's current render, its diagnostics not reported. */
  async current(file: string): Promise<RenderResult> {
    return (await this.#rendered(file)).result;
  }

  /** A stylesheet's current render, its diagnostics reported: a warning once. */
  async render(context: PluginContext, file: string): Promise<RenderResult> {
    context.addWatchFile(file);
    const current = await this.#rendered(file);
    report(context, file, current.reported ? { ...current.result, warnings: [] } : current.result);
    current.reported = true;
    return current.result;
  }

  /** The render a build made of `file`. */
  last(file: string): RenderResult | undefined {
    return this.#renders.get(file)?.result;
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

  /** The CSS id a request names (dev URLs are root-relative), carrying the request's query. */
  requested(source: string): string | undefined {
    const [request = source] = source.split('?', 1);
    const id = this.#byCssId.has(request) ? request : `${this.viteRoot}${request}`;
    return this.#byCssId.has(id) ? `${id}${source.slice(request.length)}` : undefined;
  }
}

export type SourceMap = { version: number; sources: string[]; names: string[]; mappings: string };

/** A render's source map, naming each source that is a file by its whole path. */
export function mapOf(result: RenderResult, file: string): SourceMap | null {
  if (result.map === undefined) {
    return null;
  }
  const map: SourceMap = JSON.parse(result.map);
  return { ...map, sources: map.sources.map((source) => {
    const whole = path.resolve(path.dirname(file), source);
    return existsSync(whole) ? whole : source;
  }) };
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
    message: diagnostic.message,
    id: file,
    ...(diagnostic.line > 0 ? { loc: { file: diagnostic.filePath ?? file, line: diagnostic.line, column: diagnostic.column } } : {})
  };
}
