import path from 'node:path';
import type { PluginContext } from 'rollup';
import type { RenderResult } from './recipe.js';
import { mapOf, MODULE, type Stylesheets } from './stylesheets.js';

type CssFileName = ((id: string) => string) | undefined;

/** Emits each stylesheet's CSS, once every stylesheet is known: which share a base name decides their file names. */
export function emitCssAssets(context: PluginContext, styles: Stylesheets, cssFileName: CssFileName): void {
  for (const { fileName, css } of assets(context.getModuleIds(), styles, cssFileName)) {
    context.emitFile({ type: 'asset', fileName, source: css });
  }
}

/** Emits each map a stylesheet's CSS names, its sources relative to it in the folder `output`. */
export function emitMaps(context: PluginContext, styles: Stylesheets, cssFileName: CssFileName, output: string): void {
  for (const { file, fileName, result, mapName } of assets(context.getModuleIds(), styles, cssFileName)) {
    const map = mapName === undefined ? null : mapOf(result, file, path.dirname(path.resolve(output, mapName)));
    if (mapName !== undefined && map !== null) {
      context.emitFile({ type: 'asset', fileName: mapName, source: JSON.stringify({ ...map, file: path.posix.relative(path.posix.dirname(mapName), fileName) }) });
    }
  }
}

const mapComment = (url: string | undefined): string => `/*# sourceMappingURL=${url} */`;

/** A render's CSS without the comment that names its map file; a map in the comment itself stays. */
export function withoutMapComment({ css, sourceMapURL }: RenderResult): string {
  const comment = mapComment(sourceMapURL);
  return css.endsWith(comment) ? css.slice(0, -comment.length) : css;
}

type Asset = { readonly file: string; readonly fileName: string; readonly result: RenderResult; readonly css: string; readonly mapName?: string };

/** What Rollup emits for each stylesheet among `ids`: its CSS, and the name of its map unless the CSS holds the map. */
function assets(ids: Iterable<string>, styles: Stylesheets, cssFileName: CssFileName): Asset[] {
  const files = [...ids].filter(id => id.startsWith(MODULE)).map(id => id.slice(MODULE.length, -'.js'.length));
  const names = assetNames(files);
  return files.flatMap((file): Asset[] => {
    const result = styles.last(file);
    if (result === undefined) {
      return [];
    }
    const fileName = cssFileName?.(file) ?? names.get(file)!;
    const { css, map, sourceMapURL: url } = result;
    if (map === undefined || url === undefined || css.includes('sourceMappingURL=data:')) {
      return [{ file, fileName, result, css }];
    }

    /* The compile names the map after the stylesheet, where the asset may have another name; a URL that is no path below the CSS stays the author's. */
    const outside = /^(?:[a-z][a-z\d+.-]*:|\/|\.\.)/i.test(url);
    const name = outside || url === `${stem(file)}.css.map` ? `${path.posix.basename(fileName)}.map` : url;
    const bare = withoutMapComment(result);
    return [{ file, fileName, result, css: outside || bare === css ? css : `${bare}${mapComment(name)}`, mapName: path.posix.join(path.posix.dirname(fileName), name) }];
  });
}

const stem = (file: string): string => path.basename(file, path.extname(file));

/** `values` by what `key` gives each. */
function grouped(values: readonly string[], key: (value: string) => string): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const value of values) {
    const group = groups.get(key(value)) ?? [];
    group.push(value);
    groups.set(key(value), group);
  }
  return groups;
}

/** Each stylesheet's asset: `<name>.css`, or its path below the folder that holds every stylesheet of that name. */
function assetNames(files: readonly string[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const same of grouped(files, file => stem(file).toLowerCase()).values()) {
    let shared = path.dirname(same[0]!);
    while (shared !== path.dirname(shared) && !same.every(file => file.startsWith(shared + path.sep))) {
      shared = path.dirname(shared);
    }
    for (const [directory, twins] of grouped(same, path.dirname)) {
      for (const file of twins) {
        names.set(file, path.posix.join(path.relative(shared, directory).replaceAll(path.sep, '/'), `${twins.length > 1 ? path.basename(file) : stem(file)}.css`));
      }
    }
  }
  return names;
}
