import { cssId, MODULE, MODULES } from './stylesheets.js';
import type { ViteAlias } from './vite-aliases.js';

/** The part of Vite's resolved config this plugin reads. */
export type ViteConfig = {
  readonly root: string;
  readonly command: string;
  readonly resolve: { readonly alias: readonly ViteAlias[] };
  readonly css?: { readonly devSourcemap?: boolean; readonly preprocessorOptions?: { readonly less?: object } };
  readonly logger: { warn(message: string): void };

  /** Vite 8 has the setting here, `css.devSourcemap` included. */
  readonly dev?: { readonly sourcemap?: boolean | { readonly css?: boolean } };
};

/** The parts of Vite's module node and hot-update context this plugin reads. */
export type HotModule<M> = { readonly id: string | null; readonly importers: ReadonlySet<M> };
export type HotUpdate<M> = {
  readonly file: string;
  readonly modules: readonly M[];
  readonly server: { readonly moduleGraph: { getModuleById(id: string): M | undefined } };
};

/** Whether Vite's dev server wants CSS source maps. */
export function wantsMaps({ command, css, dev }: ViteConfig): boolean {
  const maps = dev?.sourcemap;
  return command === 'serve' && (css?.devSourcemap === true || (typeof maps === 'object' ? maps.css : maps) === true);
}

/**
 * What an edit to `file` updates: each stylesheet it is, or that read it when it
 * compiled. A CSS id is no file, so Vite's watcher can't reach it: the edit updates
 * it too. Vite swaps that CSS in place. The stylesheet's JS module can't be swapped
 * (its importers hold its `set`), so it updates, through whatever imports it, only
 * when more than its CSS changed.
 */
export async function hotModules<M extends HotModule<M>>({ file, modules, server }: HotUpdate<M>, sheetOf: (id: string) => string | undefined, moduleChanged: (sheet: string) => Promise<boolean>): Promise<M[]> {
  const readers = modules.flatMap(({ importers }) => [...importers]).flatMap(({ id }) => sheetOf(id ?? '') ?? []);
  const own = new Set<string | null>();
  const updated: M[] = [];
  for (const sheet of new Set([file, ...readers])) {
    const css = server.moduleGraph.getModuleById(cssId(sheet));
    if (css !== undefined) {
      const js = server.moduleGraph.getModuleById(`${MODULE}${sheet}.js`);
      own.add(css.id).add(js?.id ?? null);
      updated.push(css, ...js !== undefined && (MODULES.test(sheet) || await moduleChanged(sheet)) ? [js] : []);
    }
  }

  /*
   * Vite's entry for the file itself is imported by whatever watches it: these
   * stylesheets, and maybe a Vue style block. Where nothing else does, the blocks
   * update in its place: on Vite 5 and 6 an update of the entry climbs through
   * these to a page reload.
   */
  return [...updated, ...modules.flatMap((module) => {
    const others = [...module.importers].filter(({ id }) => !own.has(id));
    return own.size > 0 && (module.id ?? file) === file && others.every(({ id }) => /[?&]type=style\b/.test(id ?? '')) ? others : [module];
  })];
}
