import { isBuiltin } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ConfigOptions } from 'jess';
import type { Plugin } from 'rollup';
import { emitCssAssets, emitMaps, withoutMapComment } from './assets.js';
import { pageCode } from './page-code.js';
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

/** Whether a module only Node or Deno has is one a bundler option puts a browser module in place of. */
const isBundled = (resolved: { readonly id: string; readonly external: boolean | 'absolute' } | null): boolean =>
  resolved !== null && resolved.external === false && !isBuiltin(resolved.id) && !resolved.id.includes('browser-external');

/** Where the runtime's own imports (`@jesscss/patch-css`, `@jesscss/fns/…`) resolve from: this package, which depends on them. */
const ANCHOR = fileURLToPath(import.meta.url);

/**
 * `rollup-plugin-jess`: compiles `.jess` and `.less` imports with the `jess`
 * compiler. The module's default export is the CSS; the CSS is also emitted as
 * an asset (Rollup) or imported (Vite). A stylesheet that exposes variables
 * (`@expose brand;`) also exports `vars(values)` and `set(values,
 * target?)`: over `@jesscss/patch-css` when nothing is computed from an export,
 * else `vars` from `@jesscss/fns/runtime`, which recomputes what depends on them
 * (docs/architecture/core/spec/R8-browser-runtime.md).
 */
export default function jessRollupPlugin(options: JessRollupPluginOptions = {}): Plugin & { enforce: 'pre'; configResolved(config: ViteConfig): void; handleHotUpdate<M extends HotModule>(context: HotUpdate<M>): Promise<M[]> } {
  const styles = new Stylesheets(options.config);
  const vue = new VueStyles(styles);

  /** By file, the stylesheet a page runs a script's function for: each script, and what it imports. */
  const scripts = new Map<string, string>();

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

    handleHotUpdate(update) {
      return hotModules(update, async () => {
        const result = await styles.current(update.file);
        return result.errors.length === 0 && moduleOf(update.file, { ...result, css: '' }) !== served.get(update.file);
      });
    },

    async resolveId(source, importer, options) {
      const caller = importer === undefined ? undefined : scripts.get(importer);
      if (caller !== undefined) {
        const resolved = await this.resolve(source, importer, { skipSelf: true });
        const server = 'ssr' in options && options.ssr === true;
        if (!server && (isBuiltin(source) || /^(?:npm|jsr):/.test(source)) && !isBundled(resolved)) {
          this.error({ id: importer, message: `\`${importer}\` imports \`${source}\`, which a browser cannot run. \`${caller}\` calls a function of it with an exposed variable, so the page runs it too.` });
        }
        if (resolved !== null && !resolved.external) {
          scripts.set(resolved.id, caller);
        }
        return resolved;
      }
      const sheet = styles.requested(source);
      if (sheet !== undefined) {
        return sheet;
      }
      if (vue.requests(source)) {
        return vue.resolve(this, source, importer);
      }
      if (importer?.startsWith(MODULE)) {
        const from = importer.slice(MODULE.length, -'.js'.length);
        const resolved = (await this.resolve(source, from, { skipSelf: true })) ?? await this.resolve(source, ANCHOR, { skipSelf: true });
        if (resolved !== null && path.isAbsolute(source)) {
          scripts.set(resolved.id, from);
        }
        return resolved;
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
      return { code: moduleOf(file, result), map: { mappings: '' } };
    },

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

    /* The least check the exports need: none when no CSS form reads one. */
    const hold = runtime.ratios.length > 0 ? 'holdRatio' : Object.keys(runtime.units).length > 0 ? 'checkUnit' : undefined;
    if (derived.length === 0) {
      /* Two exports, so a page that imports only `vars` drops the writer. */
      const spec = hold === undefined ? { keys: runtime.keys } : hold === 'checkUnit' ? { keys: runtime.keys, units: runtime.units } : { keys: runtime.keys, units: runtime.units, ratios: runtime.ratios };
      const held = hold === undefined ? '' : `, ${hold}`;
      lines.push(
        `import { exposedVars${held}, writeVars } from '@jesscss/patch-css';`,
        `const spec = ${JSON.stringify(spec)};`,
        `export const vars = (values) => exposedVars(spec, values${held});`,
        `export const set = (values, target) => writeVars(exposedVars(spec, values${held}), target);`
      );
    } else {
      const held = hold === undefined ? '' : `, hold: ${local('@jesscss/patch-css', hold)}`;
      const spec = `{ keys: ${JSON.stringify(runtime.keys)}, defaults: ${JSON.stringify(runtime.defaults)}${hold === undefined ? '' : `, units: ${JSON.stringify(runtime.units)}`}${hold === 'holdRatio' ? `, ratios: ${JSON.stringify(runtime.ratios)}` : ''}${held}${rest}, derived: { ${derived.join(', ')} } }`;

      /* A value computed from several variables reads the others from the page (`heldVars`). */
      const reads = several.length === 0 ? '' : `, ${local('@jesscss/fns/runtime', 'heldVars')}(${several.flat().some(name => runtime.ratios.includes(name)) ? `{ ...spec, held: ${local('@jesscss/fns/runtime', 'percentHeld')}(spec.ratios) }` : 'spec'}, values, target)`;
      lines.push(`import { createVars } from '@jesscss/fns/runtime';`, `import { writeVars } from '@jesscss/patch-css';`);
      for (const [module, members] of imports) {
        lines.push(`import { ${members.join(', ')} } from ${JSON.stringify(module)};`);
      }

      lines.push(
        ...own,
        ...several.length === 0 ? [] : [`const spec = ${spec};`],
        `export const vars = createVars(${several.length === 0 ? spec : 'spec'});`,
        `export const set = (values, target) => writeVars(vars(values${reads}), target);`
      );
    }
  }
  if (!modules) {
    lines.push(`export default ${JSON.stringify(css)};`);
  }
  return `${lines.join('\n')}\n`;
}
