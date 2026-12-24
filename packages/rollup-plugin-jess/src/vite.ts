import { cssId, MODULE, MODULES } from './stylesheets.js';

/** The part of Vite's resolved config this plugin reads. */
export type ViteConfig = {
  readonly root: string;
  readonly command: string;
  readonly css?: { readonly devSourcemap?: boolean };

  /** Vite 8 has the setting here, `css.devSourcemap` included. */
  readonly dev?: { readonly sourcemap?: boolean | { readonly css?: boolean } };
};

/** The parts of Vite's module node and hot-update context this plugin reads. */
export type HotModule = { readonly id: string | null; readonly importers: ReadonlySet<{ readonly id: string | null }> };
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
 * What an edit to a stylesheet updates. A CSS id is no file, so Vite's watcher
 * can't reach it: the edit updates it too. Vite swaps that CSS in place. The
 * stylesheet's JS module can't be swapped (its importers hold its `set`), so it
 * updates, through whatever imports it, only when more than its CSS changed.
 */
export async function hotModules<M extends HotModule>({ file, modules, server }: HotUpdate<M>, moduleChanged: () => Promise<boolean>): Promise<M[]> {
  const css = server.moduleGraph.getModuleById(cssId(file));
  if (css === undefined) {
    return [...modules];
  }
  if (MODULES.test(file) || await moduleChanged()) {
    return [...modules, css];
  }

  /* Vite's entry for the file itself is imported by whatever watches it: these two, or also a `?inline`. */
  const own = [css.id, `${MODULE}${file}.js`];
  return [css, ...modules.filter(({ id, importers }) => (id ?? file) !== file || [...importers].some(importer => !own.includes(importer.id)))];
}
