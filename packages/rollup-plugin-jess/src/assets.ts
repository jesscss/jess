import path from 'node:path';
import type { PluginContext } from 'rollup';
import { mapOf, MODULE, type SourceMap, type Stylesheets } from './stylesheets.js';

type CssFileName = ((id: string) => string) | undefined;

/** Emits each stylesheet's CSS, once every stylesheet is known: which share a base name decides their file names. */
export function emitCssAssets(context: PluginContext, styles: Stylesheets, cssFileName: CssFileName): void {
  for (const { fileName, css } of assets(context.getModuleIds(), styles, cssFileName)) {
    context.emitFile({ type: 'asset', fileName, source: css });
  }
}

/** Emits each map a stylesheet's CSS names, its sources relative to it in the folder `output`. */
export function emitMaps(context: PluginContext, styles: Stylesheets, cssFileName: CssFileName, output: string): void {
  for (const { fileName, map } of assets(context.getModuleIds(), styles, cssFileName)) {
    if (map !== undefined) {
      const from = path.dirname(path.resolve(output, fileName));
      const sources = map.sources.map(source => path.isAbsolute(source) ? path.relative(from, source).replaceAll(path.sep, '/') : source);
      context.emitFile({ type: 'asset', fileName: `${fileName}.map`, source: JSON.stringify({ ...map, file: path.basename(fileName), sources }) });
    }
  }
}

/** What Rollup emits for each stylesheet among `ids`: its CSS, and the map a `sourceMappingURL` comment of its own names. */
function assets(ids: Iterable<string>, styles: Stylesheets, cssFileName: CssFileName): { fileName: string; css: string; map?: SourceMap }[] {
  const files = [...ids].filter(id => id.startsWith(MODULE)).map(id => id.slice(MODULE.length, -'.js'.length));
  return files.flatMap((file) => {
    const result = styles.last(file);
    if (result === undefined) {
      return [];
    }
    const fileName = cssFileName?.(file) ?? assetName(file, files);
    const map = result.map === undefined || result.css.includes('sourceMappingURL=data:') ? null : mapOf(result, file);
    if (map === null) {
      return [{ fileName, css: result.css }];
    }

    /* The compile names the map after the stylesheet; the comment names the file emitted. */
    const comment = (name: string): string => `/*# sourceMappingURL=${name}.map */`;
    const own = comment(`${stem(file)}.css`);
    return [{ fileName, css: result.css.endsWith(own) ? `${result.css.slice(0, -own.length)}${comment(path.basename(fileName))}` : result.css, map }];
  });
}

const stem = (file: string): string => path.basename(file, path.extname(file));

/** A stylesheet's asset: `<name>.css`, or its path below the folder that holds every stylesheet of that name. */
function assetName(file: string, files: readonly string[]): string {
  const same = files.filter(other => stem(other).toLowerCase() === stem(file).toLowerCase());
  let shared = path.dirname(file);
  while (shared !== path.dirname(shared) && !same.every(other => other.startsWith(shared + path.sep))) {
    shared = path.dirname(shared);
  }
  const directory = path.relative(shared, path.dirname(file)).replaceAll(path.sep, '/');
  const twin = same.some(other => other !== file && path.dirname(other) === path.dirname(file));
  return path.posix.join(directory, `${twin ? path.basename(file) : stem(file)}.css`);
}
