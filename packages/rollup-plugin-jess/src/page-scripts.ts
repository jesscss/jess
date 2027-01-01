import { isBuiltin } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PluginContext, ResolvedId } from 'rollup';
import { MODULE } from './stylesheets.js';

/** Where the runtime's own imports (`@jesscss/patch-css`, `@jesscss/fns/…`) resolve from: this package, which depends on them. */
const ANCHOR = fileURLToPath(import.meta.url);

/** Whether a module only Node or Deno has is one a bundler option puts a browser module in place of. */
const isBundled = (resolved: ResolvedId | null): boolean =>
  resolved !== null && resolved.external === false && !isBuiltin(resolved.id) && !resolved.id.includes('browser-external');

/** The whole engine, and its part a page runs: the constructors, `operate` and `compare`, which is what a function takes from it. */
const CORE = '@jesscss/core';
const PAGE_CORE = '@jesscss/core/script';

/** What a stylesheet's module and the author's scripts in it import: a browser has to be able to run the scripts. */
export class PageScripts {
  /** By file, the stylesheet the page runs the script for. */
  readonly #sheets = new Map<string, string>();

  requests(importer: string): boolean {
    return this.#sheets.has(importer) || importer.startsWith(MODULE);
  }

  async resolve(context: PluginContext, source: string, importer: string, ssr: boolean): Promise<ResolvedId | null> {
    const sheet = this.#sheets.get(importer);
    if (sheet === undefined) {
      const from = importer.slice(MODULE.length, -'.js'.length);

      /* Jess's own packages from beside this one: a copy another package brought may be another version. */
      const [first, second] = source.startsWith('@jesscss/') ? [ANCHOR, from] : [from, ANCHOR];
      const found = (await context.resolve(source, first, { skipSelf: true })) ?? await context.resolve(source, second, { skipSelf: true });

      /* The module names an author's script by its path. */
      if (found !== null && path.isAbsolute(source)) {
        this.#sheets.set(found.id, from);
      }
      return found;
    }
    const resolved = await context.resolve(source === CORE ? PAGE_CORE : source, source === CORE ? ANCHOR : importer, { skipSelf: true });
    if (!ssr && (isBuiltin(source) || /^(?:npm|jsr):/.test(source)) && !isBundled(resolved)) {
      context.error({ id: importer, message: `\`${importer}\` imports \`${source}\`, which a browser cannot run. \`${sheet}\` calls a function of it with an exposed variable, so the page runs it too.` });
    }
    if (resolved !== null && !resolved.external) {
      this.#sheets.set(resolved.id, sheet);
    }
    return resolved;
  }
}
