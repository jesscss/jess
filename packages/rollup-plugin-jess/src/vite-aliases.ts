import fs from 'node:fs';
import path from 'node:path';
import { AbstractPlugin, recordPluginModule } from '@jesscss/core';

/** An entry of Vite's resolved `resolve.alias`. */
export type ViteAlias = { readonly find: string | RegExp; readonly replacement: string };

/** An alias as data, which the script sandbox can take: a pattern is its source and flags. */
type AliasData = { readonly find: string | { readonly source: string; readonly flags: string }; readonly replacement: string };

/** Follows Vite's `resolve.alias` in the files a stylesheet names: `@import "@/theme.less"`. */
class ViteAliasesPlugin extends AbstractPlugin {
  name = 'vite-aliases';

  readonly #root: string;
  readonly #aliases: readonly ViteAlias[];

  constructor(root: string, aliases: readonly AliasData[]) {
    super();
    this.#root = root;
    this.#aliases = aliases.map(({ find, replacement }) => ({ find: typeof find === 'string' ? find : new RegExp(find.source, find.flags), replacement }));
  }

  /** As in Vite, the first alias that matches is the one, and `/src` is a folder of the project before it is one of the disk. */
  renameImport(name: string): string | undefined {
    const alias = this.#aliases.find(({ find }) => typeof find === 'string' ? name === find || name.startsWith(`${find}/`) : name.search(find) >= 0);
    if (alias === undefined) {
      return undefined;
    }
    const target = name.replace(alias.find, alias.replacement);
    if (!path.isAbsolute(target)) {
      return target;
    }
    const inProject = path.join(this.#root, target);
    return target.startsWith('/') && !target.startsWith(`${this.#root}/`) && fs.existsSync(path.dirname(inProject)) ? inProject : path.normalize(target);
  }
}

/**
 * Made again in the script sandbox from its arguments, which loads this module
 * there: it imports nothing but core. Its ES build is named, since the CommonJS
 * one keeps the code in a file of another name.
 */
export const viteAliasesPlugin = (root: string, aliases: readonly AliasData[]): ViteAliasesPlugin =>
  recordPluginModule(new ViteAliasesPlugin(root, aliases), new URL('./vite-aliases.js', import.meta.url).href, 'viteAliasesPlugin', [root, aliases]);

/** The two aliases Vite adds to every project, for its own client. */
const isOwn = ({ find }: ViteAlias): boolean => find instanceof RegExp && find.source.startsWith('^\\/?@vite\\/');

/** The plugin for a project's aliases, if it has any. */
export function viteAliases(root: string, aliases: readonly ViteAlias[]): ViteAliasesPlugin | undefined {
  const own = aliases.filter(alias => !isOwn(alias));
  return own.length === 0 ? undefined : viteAliasesPlugin(root, own.map(({ find, replacement }) => ({ find: typeof find === 'string' ? find : { source: find.source, flags: find.flags }, replacement })));
}
