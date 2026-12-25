import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { PluginContext, ResolvedId, RollupLog } from 'rollup';
import { LANGUAGES, log, report, watchImports, type Diagnostic, type SourceMap, type Stylesheets } from './stylesheets.js';

/**
 * A `<style>` of a Vue component as `@vitejs/plugin-vue` requests it, and the
 * language its last part names: `App.vue?vue&type=style&index=0&lang.less`, or
 * `theme.less?vue&type=style&index=0&src=true&lang.less` for a `src`. Nuxt
 * asks again for the id this plugin gave it, with `&inline&used`
 * or `?inline&used`.
 */
const VUE_STYLE = /\?vue&type=style&.*\.(\w+)([?&]inline\b.*)?$/;

/**
 * A `<style scoped>` or `<style module>`, whose CSS has to be flat: Vue scopes
 * each rule by its own selector, so it can't put the scope a nested `:deep()`
 * needs on the rule around it, and CSS Modules drops a nested `:global { … }`.
 */
export const REWRITTEN = /\?vue&type=style&.*(?:&scoped=|&lang\.module\.)/;

/** The `<style>` blocks of Vue components, under Vite. */
export class VueStyles {
  readonly #styles: Stylesheets;

  /** Each block's id, by the part of it that Vite's client asks for when the block changes: up to a second `?`. */
  readonly #asked = new Map<string, string>();

  constructor(styles: Stylesheets) {
    this.#styles = styles;
  }

  requests(source: string): boolean {
    return this.#styles.viteRoot !== undefined && VUE_STYLE.test(source);
  }

  async resolve(context: PluginContext, source: string, importer: string | undefined): Promise<ResolvedId | null> {
    const block = await context.resolve(source, importer, { skipSelf: true });
    if (block === null) {
      return null;
    }
    const id = vueStyleId(this.#styles, block.id);
    const asked = id.replace(/\?\.\w+$/, '');
    if (asked !== id) {
      this.#asked.set(asked, id);
    } else if (importer?.split('?', 1)[0] === id.split('?', 1)[0]) {
      /* The component itself imports a CSS block now. */
      this.#asked.delete(id);
    }
    return { ...block, id: this.#asked.get(id) ?? id };
  }

  /** Compiles a block, which Vue loads. What it exposes has no module to be set from. */
  async transform(context: PluginContext, code: string, id: string): Promise<{ code: string; map: SourceMap | null } | null> {
    const [file = id] = id.split('?', 1);
    const language = LANGUAGES.get(`.${VUE_STYLE.exec(id)?.[1]}`);
    if (this.#styles.viteRoot === undefined || language === undefined || this.#styles.servedCss(file) !== undefined) {
      return null;
    }
    const result = await this.#styles.compile(file, code, language, REWRITTEN.test(id));
    watchImports(context, result);
    if (result.errors.length > 0 || result.warnings.length > 0) {
      const text = await readFile(file, 'utf8');
      report(context, file, result, diagnostic => inComponent(diagnostic, file, text, code));
    }
    return this.#styles.cssOf(result, file);
  }
}

/** A diagnostic of the style block `code`, placed in its component's `text`. */
function inComponent(diagnostic: Diagnostic, file: string, text: string, code: string): RollupLog {
  const at = log(diagnostic, file);
  if (at.loc?.file === undefined || path.resolve(at.loc.file) !== path.resolve(file)) {
    return { ...at, pluginCode: text };
  }
  const before = text.slice(0, Math.max(0, text.indexOf(code))).split('\n');
  const line = at.loc.line + before.length - 1;
  const column = at.loc.line === 1 ? at.loc.column + before.at(-1)!.length : at.loc.column;
  const gutter = `${line}  |  `;
  return {
    ...at,
    loc: { file, line, column },
    frame: `${gutter}${text.split('\n')[line - 1] ?? ''}\n${gutter.replace(/\d/g, ' ')}${' '.repeat(column - 1)}^`,

    /* Vite leaves a diagnostic that carries its code where it says it is; it would move any other by the block's source map. */
    pluginCode: text
  };
}

/**
 * The id a component's style loads under. Vite compiles a style in the first
 * language its id names, so `.css` comes first, and Jess does the compiling.
 * The block's own language stays last, where Vue looks for it when the
 * component is edited. A `src` is that stylesheet's CSS: a file Vue does not
 * know, so it takes the file's first style, with the scope `id` names.
 */
function vueStyleId(styles: Stylesheets, id: string): string {
  const [file = id] = id.split('?', 1);
  if (LANGUAGES.has(path.extname(file))) {
    return `${styles.serveCss(file)}${id.slice(file.length).replace(/&index=\d+/, '&index=0').replace(/&scoped=(\w+)/, '$&&id=$1')}`;
  }
  const [, language, inline = ''] = VUE_STYLE.exec(id) ?? [];
  const block = id.slice(0, id.length - inline.length);
  return LANGUAGES.has(`.${language}`) && !block.endsWith(`?.${language}`) ? `${block.slice(0, -`.${language}`.length)}.css?.${language}${inline}` : id;
}
