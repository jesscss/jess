import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Compiler, type ConfigOptions } from 'jess';
import type { Plugin, PluginContext, RollupLog } from 'rollup';
import { callsIn, conditional, hasIf, pickedFrom, severalReads } from './conditional.js';
import type { ExportArg, ExportCall, ExportColor, ExportRecipe, ExportRuntimeData, RenderResult } from './recipe.js';

type Diagnostic = RenderResult['errors'][number] | RenderResult['warnings'][number];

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
   * Emit file name for the CSS asset. Defaults to `<basename>.css`.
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

/** The part of Vite's hot-update context this plugin reads. */
type HotUpdate<M> = {
  readonly file: string;
  readonly modules: readonly M[];
  readonly server: { readonly moduleGraph: { getModuleById(id: string): M | undefined } };
};

const LANGUAGES: ReadonlyMap<string, string> = new Map([['.jess', 'jess'], ['.less', 'less']]);

/** A stylesheet's JS module (`<prefix><file>.js`): an id no CSS plugin claims. */
const MODULE = '\0jess:';

/** A CSS Modules stylesheet. */
const MODULES = /\.module\.[^./]+$/;

/** What a stylesheet's import asks for when it wants the CSS as a string: Vite's CSS plugin reads it off the CSS id. */
const INLINE = '?inline';

/**
 * A stylesheet's CSS under Vite: a path beside the stylesheet, so `url()`,
 * `@import` and `composes` in it resolve from the stylesheet's directory, and
 * the `.module.css` ending sends a CSS Modules stylesheet through Vite's CSS
 * Modules. It keeps the stylesheet's whole name, so `a.module.less` and
 * `a.module.jess` stay two stylesheets. No such file exists; {@link load} serves it.
 */
const cssId = (file: string): string => `${file}${MODULES.test(file) ? '.module.css' : '.css'}`;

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
export default function jessRollupPlugin(options: JessRollupPluginOptions = {}): Plugin & { enforce: 'pre'; configResolved(config: { readonly root: string }): void; handleHotUpdate<M>(context: HotUpdate<M>): M[] } {
  const emitCss = options.emitCss ?? true;
  const cssFileName = options.cssFileName ?? ((id: string) => `${path.basename(id, path.extname(id))}.css`);
  const sheets = new Map<string, string>();

  /** Under Vite, the project root its dev server's URLs start from. */
  let viteRoot: string | undefined;

  const render = makeRender(options.config);

  return {
    name: 'jess',
    enforce: 'pre',

    /* Vite calls this; Rollup does not. */
    configResolved(config) {
      viteRoot = config.root;
    },

    /* A CSS id is no file, so Vite's watcher can't reach it: an edit to the stylesheet updates it too. */
    handleHotUpdate({ file, modules, server }) {
      const css = server.moduleGraph.getModuleById(cssId(file));
      return css === undefined ? [...modules] : [...modules, css];
    },

    async resolveId(source, importer) {
      const sheet = sheetOf(sheets, viteRoot, source);
      if (sheet !== undefined) {
        return sheet;
      }
      if (importer?.startsWith(MODULE)) {
        const file = importer.slice(MODULE.length, -'.js'.length);
        return (await this.resolve(source, file, { skipSelf: true })) ?? this.resolve(source, ANCHOR, { skipSelf: true });
      }
      const inline = viteRoot !== undefined && source.endsWith(INLINE);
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
        sheets.set(cssId(resolved.id), resolved.id);
        return `${cssId(resolved.id)}${INLINE}`;
      }
      return `${MODULE}${resolved.id}.js`;
    },

    async load(id) {
      const [css = id] = id.split('?', 1);
      const sheet = sheets.get(css);
      if (sheet !== undefined) {
        return (await render(this, sheet)).css;
      }
      if (!id.startsWith(MODULE)) {
        return null;
      }
      const file = id.slice(MODULE.length, -'.js'.length);
      const result = await render(this, file);
      let cssImport: string | undefined;
      if (viteRoot !== undefined) {
        cssImport = cssId(file);
        sheets.set(cssImport, file);
      } else if (emitCss) {
        this.emitFile({ type: 'asset', fileName: cssFileName(file), source: result.css });
      }
      return { code: moduleCode(result.css, result.runtime, cssImport, options.colorNames === true), map: { mappings: '' } };
    }
  };
}

/** The CSS id a request names (dev URLs are root-relative), carrying the request's query. */
function sheetOf(sheets: ReadonlyMap<string, string>, viteRoot: string | undefined, source: string): string | undefined {
  const [request = source] = source.split('?', 1);
  const id = sheets.has(request) ? request : `${viteRoot}${request}`;
  return sheets.has(id) ? `${id}${source.slice(request.length)}` : undefined;
}

/** A stylesheet's render from its current source; its module and its CSS share one. */
function makeRender(config: Partial<ConfigOptions> | undefined): (context: PluginContext, file: string) => Promise<RenderResult> {
  const compiler = new Compiler();
  const renders = new Map<string, { source: string; result: RenderResult }>();
  return async (context, file) => {
    context.addWatchFile(file);
    const source = new TextDecoder().decode(await readFile(file)); // drops a byte order mark
    let rendered = renders.get(file);
    if (rendered?.source !== source) {
      const result = await compiler.renderToResult(
        { filePath: file, source, language: LANGUAGES.get(path.extname(file))! },
        { ...config, suppressWarnings: true }
      );
      rendered = { source, result };
      renders.set(file, rendered);
      for (const warning of result.warnings) {
        context.warn(log(warning, file));
      }
    }
    const [error] = rendered.result.errors;
    if (error !== undefined) {
      context.error(log(error, file));
    }
    return rendered.result;
  };
}

function log(diagnostic: Diagnostic, file: string): RollupLog {
  return {
    message: diagnostic.message,
    id: file,
    ...(diagnostic.line > 0 ? { loc: { file: diagnostic.filePath ?? file, line: diagnostic.line, column: diagnostic.column } } : {})
  };
}

/**
 * The derived properties' recipes as the module writes them, and what they need
 * of `createVars`: the reader (one `@jesscss/fns/runtime` exports, or a function
 * of its own on a page with an `if()`), the hex check's keys and the value writer.
 */
function recipeCode(runtime: ExportRuntimeData, colorNames: boolean, local: (module: string, name: string) => string): { derived: string[]; reader: string; hex: string; emit: string } {
  /* What the calls take, which the page's reader reads: each export, and a recipe's own argument as text, which only a text reader reads. */
  const recipes = Object.values(runtime.derived);
  const taken = recipes.flatMap(callsIn).flatMap(call => call.args).flatMap(pickedFrom);
  const text = taken.some(arg => typeof arg === 'string');
  const read = Object.entries(runtime.defaults).filter(([name]) => taken.some(arg => typeof arg !== 'string' && 'export' in arg && arg.export === name));

  /* Names are read when asked for, or when the stylesheet itself writes one the runtime reads: a colour export's value, or a recipe's own argument. */
  const names = colorNames || runtime.names;

  /*
   * The reader is the least the page needs: hex only when no recipe holds
   * text and every export a recipe reads goes straight to a colour
   * parameter, so it is one colour, and its compile-time CSS, which the
   * reader also reads, is a hex. An export passed through another function
   * may be a list (`luma(extract(@list, 1))`).
   */
  const hexOnly = !names && !text && runtime.direct && read.every(([, css]) => /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(css));

  /*
   * A call whose arguments the page proves one colour each, on a page that
   * reads each export as a colour, calls the function's body directly, so the
   * page bundles no definer or binder: the reader's parse is the check (DESIGN-DECISIONS-NOTES.md, "Direct body calls").
   * So does a call of a function whose parameters take any value, on any page.
   * Any other call runs the defined function, which checks its arguments.
   * A derived property whose recipe is such a call, of a body whose declared
   * result is one node that is not `Any`, is written as that node's text, so
   * a page whose properties all are bundles no value writer.
   */
  const bodyOf = (recipe: ExportRecipe) => 'fn' in recipe && (hexOnly || recipe.body?.any === true) ? recipe.body : undefined;
  const asText = (recipe: ExportRecipe): boolean => bodyOf(recipe)?.bytes === true;
  const defined = (recipe: ExportCall): string => `${local('@jesscss/fns/runtime', 'call')}(${local(recipe.fn.module, recipe.fn.name)})`;
  const color = (recipe: ExportColor): string => `${local('@jesscss/fns/runtime', 'color')}(${JSON.stringify(recipe.color)}, ${JSON.stringify(recipe.rgb)}, ${recipe.alpha})`;
  const call = (recipe: ExportCall, top: boolean): string => {
    const body = bodyOf(recipe);
    return body === undefined
      ? defined(recipe)
      : `(a) => ${local(body.module, body.name)}(...a)${top && body.bytes === true ? '.bytes' : ''}`;
  };
  const write = (recipe: ExportArg, top = false): string =>
    typeof recipe === 'string'
      ? JSON.stringify(recipe)
      : 'export' in recipe
        ? JSON.stringify(recipe)
        : 'color' in recipe
          ? `[${color(recipe)}, []]`
          : 'fn' in recipe
            ? `[${call(recipe, top)}, [${recipe.args.map(arg => write(arg)).join(', ')}]]`
            : ''; // an `if()`: `conditional` writes the page's recipes

  /* The hex check stays the ruling's: off only when asked, or when a colour export's own value is a name. */
  const hex = colorNames || runtime.ownNames || runtime.colors.length === 0
    ? ''
    : `, hex: ${JSON.stringify(Object.fromEntries(Object.entries(runtime.keys).filter(([, name]) => runtime.colors.includes(name)).map(([key, name]) => [name, key])))}`;

  /* With an `if()` each recipe is JavaScript over the exports' texts, read where a call takes one, for the hex check with the key a given value came by. */
  const conditions = recipes.some(hasIf);
  const keyed = hex !== '' && read.length > 0;
  const reader = hexOnly ? 'readHex' : names ? 'readNamed' : conditions && !keyed ? 'readGiven' : 'readUnnamed';
  const derived = Object.entries(runtime.derived).map(([name, recipe]) => {
    const property = JSON.stringify(name);
    if (!conditions) {
      return `${property}: ${write(recipe, true)}`;
    }
    const exports: string[] = [];
    const given = (name: string): string => `a[${exports.includes(name) ? exports.indexOf(name) : exports.push(name) - 1}]`;
    const js = conditional(recipe, {
      local,
      text: name => `${given(name)}${keyed ? '.text' : ''}`,
      read: name => `${local('@jesscss/fns/runtime', reader)}(${keyed ? `${given(name)}.text, ${given(name)}.key` : given(name)})`,
      literal: text => `${local('@jesscss/fns/runtime', reader)}(${JSON.stringify(text)})`,
      color: recipe => `${color(recipe)}()`,
      call: (recipe, args, top) => {
        const body = bodyOf(recipe);
        return body === undefined
          ? `${defined(recipe)}([${args.join(', ')}])`
          : `${local(body.module, body.name)}(${args.join(', ')})${top && body.bytes === true ? '.bytes' : ''}`;
      },
      bytes: asText
    });
    return `${property}: [(a) => ${js}, ${JSON.stringify(exports.map(name => ({ export: name })))}]`;
  });
  return {
    derived,
    reader: !conditions ? reader : keyed ? '(text, key) => ({ text, key })' : 'text => text',
    hex: conditions && !keyed ? '' : hex,
    emit: conditions || recipes.every(asText) ? '' : `, emit: ${local('@jesscss/fns/runtime', 'emitValue')}`
  };
}

/** What `set` writes: `vars` of the values given, unless a derived value reads several exports, which reads the others from the page and names the keys twice. */
function setterCode(runtime: ExportRuntimeData, local: (module: string, name: string) => string): { keys: readonly string[]; written: string } {
  const reads = severalReads(runtime);
  const read = Object.values(reads).flat();
  if (read.length === 0) {
    return { keys: [], written: 'vars(values)' };
  }
  const held = read.some(key => runtime.ratios.includes(runtime.keys[key]!)) ? `, held: ${local('@jesscss/fns/runtime', 'percentHeld')}(${JSON.stringify(runtime.ratios)})` : '';
  return {
    keys: [`const keys = ${JSON.stringify(runtime.keys)};`],
    written: `${local('@jesscss/fns/runtime', 'currentVars')}({ vars, keys, reads: ${JSON.stringify(reads)}${held} }, values, target)`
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

    const { derived, reader, hex, emit } = recipeCode(runtime, colorNames, local);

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
      const own = reader.includes('=>');
      const { keys, written } = setterCode(runtime, local);
      lines.push(`import { createVars${own ? '' : `, ${reader} as read`} } from '@jesscss/fns/runtime';`, `import { writeVars } from '@jesscss/patch-css';`);
      for (const [module, members] of imports) {
        lines.push(`import { ${members.join(', ')} } from ${JSON.stringify(module)};`);
      }

      lines.push(
        ...keys,
        `export const vars = createVars({ keys${keys.length > 0 ? '' : `: ${JSON.stringify(runtime.keys)}`}, defaults: ${JSON.stringify(runtime.defaults)}${hold === undefined ? '' : `, units: ${JSON.stringify(runtime.units)}`}${hold === 'holdRatio' ? `, ratios: ${JSON.stringify(runtime.ratios)}` : ''}${held}${hex}, read${own ? `: ${reader}` : ''}${emit}, derived: { ${derived.join(', ')} } });`,
        `export const set = (values, target) => writeVars(${written}, target);`
      );
    }
  }
  if (!modules) {
    lines.push(`export default ${JSON.stringify(css)};`);
  }
  return `${lines.join('\n')}\n`;
}
