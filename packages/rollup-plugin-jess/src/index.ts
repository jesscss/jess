import path from 'node:path';
import type { ConfigOptions } from 'jess';
import type { Plugin, PluginContext } from 'rollup';
import { emitCssAssets, emitMaps, withoutMapComment } from './assets.js';
import { pageCode } from './page-code.js';
import { PageScripts } from './page-scripts.js';
import type { ExportRuntimeData, RenderResult } from './recipe.js';
import { cssId, LANGUAGES, MODULE, Stylesheets } from './stylesheets.js';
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
export default function jessRollupPlugin(options: JessRollupPluginOptions = {}): Plugin & { enforce: 'pre'; configResolved(config: ViteConfig): void; handleHotUpdate<M extends HotModule<M>>(context: HotUpdate<M>): Promise<M[]> } {
  const styles = new Stylesheets(options.config);
  const vue = new VueStyles(styles);
  const scripts = new PageScripts();

  /** Each stylesheet's module under Vite as last served, without its CSS. */
  const served = new Map<string, string>();
  const moduleOf = (file: string, result: RenderResult): string => moduleCode(withoutMapComment(result), result.runtime, styles.viteRoot === undefined ? undefined : cssId(file), options.colorNames === true);

  return {
    name: 'jess',
    enforce: 'pre',

    /* Vite calls this; Rollup does not. */
    configResolved(config) {
      styles.viteRoot = config.root;
      styles.viteMaps = wantsMaps(config);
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
    const locals = new Map<string, string>();
    const imports = new Map<string, string[]>();
    const local = (module: string, name: string): string => {
      const key = `${module}\n${name}`;
      let id = locals.get(key);
      if (id === undefined) {
        id = `f${locals.size}`;
        locals.set(key, id);
        imports.set(module, [...imports.get(module) ?? [], `${name} as ${id}`]);
      }
      return id;
    };

    const { own, derived, several, spec: rest } = pageCode(runtime, colorNames, local);

    /* The least check the exports need: none when no export has a unit. */
    const byName = new Map(Object.entries(runtime.keys).map(([key, name]) => [name, key]));
    const keyed = (values: Readonly<Record<string, string>>): Record<string, string> => Object.fromEntries(Object.entries(values).map(([name, value]) => [byName.get(name) ?? name, value]));
    const ratios = runtime.ratios.map(name => byName.get(name) ?? name);
    const loose = Object.keys(keyed(runtime.zeros));
    const hold = ratios.length > 0 ? 'holdRatio' : Object.keys(runtime.units).length > 0 ? 'checkUnit' : loose.length > 0 ? 'unitZero' : undefined;
    const spec = {
      keys: runtime.keys,
      ...hold === undefined ? {} : { units: keyed({ ...runtime.zeros, ...runtime.units }) },
      ...hold === undefined || hold === 'unitZero' || loose.length === 0 ? {} : { loose },
      ...ratios.length === 0 ? {} : { ratios }
    };

    /* `vars` and `set` apart, so a page that imports only `vars` drops the writer. */
    const set = 'export const set = (values, target) => writeVars(vars, values, target);';
    if (derived.length === 0) {
      const held = hold === undefined ? '' : `, ${hold}`;
      lines.push(
        `import { everySheet, exposedVars${held}, writeVars } from '@jesscss/patch-css';`,
        `const spec = ${JSON.stringify(spec)};`,
        `const own = (values) => exposedVars(spec, values${held});`,
        'export const vars = (values, target) => everySheet(own, values, target);',
        set
      );
    } else {
      const more = [
        ...hold === undefined ? [] : [`hold: ${local('@jesscss/patch-css', hold)}`, `asHeld: ${local('@jesscss/fns/runtime', 'givenAsHeld')}`],

        /* A value computed from several variables reads the others from the page. */
        ...several ? [`held: ${local('@jesscss/fns/runtime', 'heldOn')}`] : [],
        ...ratios.length === 0 ? [] : [`stands: ${local('@jesscss/fns/runtime', 'percentHeld')}(${JSON.stringify(ratios)})`]
      ].map(each => `, ${each}`).join('');
      lines.push(`import { createVars } from '@jesscss/fns/runtime';`, `import { share, writeVars } from '@jesscss/patch-css';`);
      for (const [module, members] of imports) {
        lines.push(`import { ${members.join(', ')} } from ${JSON.stringify(module)};`);
      }
      lines.push(
        ...own,
        `const spec = ${JSON.stringify({ defaults: keyed(runtime.defaults), ...spec }).slice(0, -1)}${more}${rest}, derived: { ${derived.join(', ')} } };`,
        `export const vars = import.meta.${ALONE} ? createVars(spec) : share(createVars, spec, ${JSON.stringify(runtime.sheet)});`,
        set
      );
    }
  }
  if (!modules) {
    lines.push(`export default ${JSON.stringify(css)};`);
  }
  return `${lines.join('\n')}\n`;
}
