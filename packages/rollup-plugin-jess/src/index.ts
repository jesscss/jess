import path from 'node:path';
import { pageModule } from '@jesscss/compiler/page-module';
import type { ConfigOptions } from 'jess';
import type { Plugin, PluginContext } from 'rollup';
import { emitCssAssets, emitMaps, withoutMapComment } from './assets.js';
import { PageScripts } from './page-scripts.js';
import type { ExportRuntimeData, RenderResult } from './recipe.js';
import { cssId, LANGUAGES, MODULE, Stylesheets } from './stylesheets.js';
import { viteAliases } from './vite-aliases.js';
import { hotModules, wantsMaps, type HotModule, type HotUpdate, type ViteConfig } from './vite.js';
import { REWRITTEN, VueStyles } from './vue.js';

export type JessRollupPluginOptions = {
  /**
   * Options passed into the Jess compiler for each file.
   * (Use this to set output options, plugins, etc.)
   */
  config?: Partial<ConfigOptions>;

  /**
   * Emit a CSS asset alongside the JS module (Rollup). Under Vite the module
   * imports its CSS instead, so Vite injects and bundles it.
   * Default: true
   */
  emitCss?: boolean;

  /**
   * Emit file name for the CSS asset. Defaults to `<basename>.css`, or, for
   * stylesheets that share a base name, their path below the folder that holds
   * them all (`a/index.css` and `b/index.css`).
   */
  cssFileName?: (id: string) => string;

  /**
   * Accept a colour name (`red`) from `vars()` for an export that a computed
   * value reads as a colour. Without it the name table ships only when the
   * stylesheet itself writes a name the runtime reads (such an export's own
   * value, or an argument of a computed call); otherwise `vars()`
   * takes a hex colour there and throws a `TypeError` on a name
   * (docs/architecture/core/spec/R8-browser-runtime.md, colour names).
   * Default: false
   */
  colorNames?: boolean;
};

/** What a stylesheet's import asks for when it wants the CSS as a string: Vite's CSS plugin reads it off the CSS id. */
const INLINE = '?inline';

/**
 * `import.meta` property a stylesheet's module asks whether it is the only one
 * of the build that exposes its variables. A bundle writes the answer, so a
 * minifier drops what only stylesheets that share one need (`share`). It is
 * undefined, so no, where nothing answers: in Vite's dev server, or a bundler
 * without this hook.
 */
const ALONE = 'jessAlone';

/** The answer, from the keys `load` gave each stylesheet's module; `null` leaves any other property to its reader. */
function answerAlone(this: PluginContext, property: string | null, { moduleId }: { readonly moduleId: string }): string | null {
  const keysOf = (id: string): readonly string[] => this.getModuleInfo(id)?.meta[ALONE] ?? [];
  const keys = keysOf(moduleId);
  return property === ALONE ? String(![...this.getModuleIds()].some(id => id !== moduleId && keysOf(id).some(key => keys.includes(key)))) : null;
}

/**
 * `rollup-plugin-jess`: compiles `.jess` and `.less` imports with the `jess`
 * compiler. The module's default export is the CSS; the CSS is also emitted as
 * an asset (Rollup) or imported (Vite). A stylesheet that exposes variables
 * (`@expose brand;`) also exports `vars(values)` and `set(values,
 * target?)`: over `@jesscss/patch-css` when nothing is computed from an export,
 * else `vars` from `@jesscss/fns/runtime`, which recomputes what depends on them
 * (docs/architecture/core/spec/R8-browser-runtime.md).
 */
export default function jessRollupPlugin(options: JessRollupPluginOptions = {}): Plugin & { enforce: 'pre'; config(): object; configResolved(config: ViteConfig): void; handleHotUpdate<M extends HotModule<M>>(context: HotUpdate<M>): Promise<M[]> } {
  const styles = new Stylesheets(options.config);
  const vue = new VueStyles(styles);
  const scripts = new PageScripts();

  /** Each stylesheet's module under Vite as last served, without its CSS. */
  const served = new Map<string, string>();
  const moduleOf = (file: string, result: RenderResult): string => moduleCode(withoutMapComment(result), result.runtime, styles.viteRoot === undefined ? undefined : cssId(file), options.colorNames === true);

  return {
    name: 'jess',
    enforce: 'pre',

    /* Vite calls these two; Rollup does not. Left out of a server build, what a page script imports would come from the project's own copy. */
    config: () => ({ ssr: { noExternal: [/^@jesscss\/(?:core|fns|patch-css)(?:\/|$)/] } }),
    configResolved(config) {
      styles.viteRoot = config.root;
      styles.viteMaps = wantsMaps(config);
      styles.viteAliases = viteAliases(config.root, config.resolve.alias);
      const ignored = Object.keys(config.css?.preprocessorOptions?.less ?? {});
      if (ignored.length > 0) {
        config.logger.warn(`The jess plugin compiles .less files in place of Vite, so \`css.preprocessorOptions.less\` has no effect (${ignored.join(', ')}). Put the options in \`styles.config.js\` or the plugin's \`config\`, or remove the plugin to use Vite's own Less support.`);
      }
    },

    watchChange(file) {
      styles.changed(file);
    },

    handleHotUpdate(update) {
      return hotModules(update, id => styles.sheetOf(id), async (sheet) => {
        const result = await styles.current(sheet);
        return result.errors.length === 0 && moduleOf(sheet, { ...result, css: '' }) !== served.get(sheet);
      });
    },

    async resolveId(source, importer, options) {
      const asked = styles.requested(source) ?? (vue.requests(source) ? vue.resolve(this, source, importer) : undefined);
      if (asked !== undefined) {
        return asked;
      }
      if (importer !== undefined && scripts.requests(importer)) {
        return scripts.resolve(this, source, importer, 'ssr' in options && options.ssr === true);
      }
      const inline = styles.viteRoot !== undefined && source.endsWith(INLINE);
      const request = inline ? source.slice(0, -INLINE.length) : source;
      if (!LANGUAGES.has(path.extname(request))) {
        return null;
      }
      const resolved = await this.resolve(request, importer, { skipSelf: true });

      // `@rollup/plugin-node-resolve` resolves the path it found again, through this plugin: that id is already the module's.
      if (resolved === null || resolved.external || resolved.id.startsWith(MODULE)) {
        return resolved;
      }
      if (inline) {
        return `${styles.serveCss(resolved.id)}${INLINE}`;
      }
      return `${MODULE}${resolved.id}.js`;
    },

    async load(id) {
      const [css = id] = id.split('?', 1);
      const sheet = styles.servedCss(css);
      if (sheet !== undefined) {
        return styles.cssOf(await styles.render(this, sheet, REWRITTEN.test(id)), sheet);
      }
      if (!id.startsWith(MODULE)) {
        return null;
      }
      const file = id.slice(MODULE.length, -'.js'.length);
      served.delete(file);
      const result = await styles.render(this, file);
      if (styles.viteRoot !== undefined) {
        styles.serveCss(file);
        served.set(file, moduleOf(file, { ...result, css: '' }));
      }
      return { code: moduleOf(file, result), map: { mappings: '' }, meta: { [ALONE]: Object.keys(result.runtime?.keys ?? {}) } };
    },

    resolveImportMeta: answerAlone,

    transform(code, id) {
      return vue.transform(this, code, id);
    },

    buildEnd(error) {
      if (error === undefined && styles.viteRoot === undefined && options.emitCss !== false) {
        emitCssAssets(this, styles, options.cssFileName);
      }
    },

    generateBundle({ dir, file }) {
      if (styles.viteRoot === undefined && options.emitCss !== false) {
        emitMaps(this, styles, options.cssFileName, dir ?? path.dirname(file ?? ''));
      }
    }
  };
}

/** The stylesheet's JS module: its CSS, and the runtime when it exposes variables. */
export function moduleCode(css: string, runtime: ExportRuntimeData | undefined, cssImport?: string, colorNames = false): string {
  const modules = cssImport?.endsWith('.module.css') === true;
  const lines = cssImport === undefined ? [] : modules ? [`export * from ${JSON.stringify(cssImport)};`, `export { default } from ${JSON.stringify(cssImport)};`] : [`import ${JSON.stringify(cssImport)};`];
  if (runtime !== undefined) {
    lines.push(pageModule(runtime, { colorNames, alone: `import.meta.${ALONE}` }));
  }
  if (!modules) {
    lines.push(`export default ${JSON.stringify(css)};`);
  }
  return `${lines.join('\n')}\n`;
}

/* By name too, for a CommonJS build that requires this one: it reads `default` as the whole module. */
export { jessRollupPlugin };
