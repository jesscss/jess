import { AbstractPlugin } from '@jesscss/core';

/** What a file manager is told about an import: the load paths, and the extension of the importing language. */
export interface LessLoadFileOptions {
  readonly paths?: readonly string[];
  readonly ext?: string;
}

/** The text a file manager supplies, and its name: the import's identity, and where its own imports start. */
export interface LessLoadedFile {
  readonly filename: string;
  readonly contents: unknown;
}

/**
 * A Less 4 file manager, as a plugin adds it with `pluginManager.addFileManager()`.
 * `filename` is the import as written and `currentDirectory` the importing folder,
 * with its trailing slash.
 */
export interface NativeLessFileManager {
  supports(filename: string, currentDirectory: string, options: LessLoadFileOptions, environment: object): unknown;
  loadFile(
    filename: string,
    currentDirectory: string,
    options: LessLoadFileOptions,
    environment: object
  ): LessLoadedFile | PromiseLike<LessLoadedFile>;
}

class DiskFiles extends AbstractPlugin {
  name = 'less-files';
}

const disk = new DiskFiles();

/**
 * `less.FileManager`, which Less 4 file managers extend: it reads a file from the
 * importing folder, then the load paths. It has the members Vite, `less-loader`,
 * `less-plugin-npm-import` and `less-plugin-glob` call and no more. Packages are
 * not looked up here: the Less plugin does that when a file manager finds nothing.
 */
export class LessFileManager implements NativeLessFileManager {
  supports(..._import: Parameters<NativeLessFileManager['supports']>): boolean {
    return true;
  }

  isPathAbsolute(filename: string): boolean {
    return /^(?:[a-z-]+:|[/\\#])/i.test(filename);
  }

  /** `path` with `ext`, unless it already ends in an extension or has a query. */
  tryAppendExtension(path: string, ext: string): string {
    return /\.[a-z]*$|[?;]/.test(path) ? path : path + ext;
  }

  /** A file that does not exist rejects with `type: 'File'`, which `less-loader` reads. */
  async loadFile(filename: string, currentDirectory: string, options: LessLoadFileOptions = {}, _environment?: object): Promise<LessLoadedFile> {
    const names = [options.ext ? this.tryAppendExtension(filename, options.ext) : filename, filename];
    const found = disk.locate(disk.resolve(names, currentDirectory, [...options.paths ?? []]), currentDirectory);
    if (found === null) {
      throw Object.assign(new Error(`'${filename}' wasn't found`), { type: 'File' });
    }
    return { filename: found, contents: await disk.getSource(found) };
  }
}
