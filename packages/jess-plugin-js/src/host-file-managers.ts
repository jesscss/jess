/**
 * Less 4 file managers for a render in the Deno sandbox. A file manager like the
 * ones of Vite and `less-loader` works only in the process it was made in, so it
 * stays there: the sandbox asks for each import, and gets the text of a file only
 * when it may read that file itself.
 */
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LessApiBridge, type LessLoadedFile, type NativeLessFileManager, type NativeLessPlugin } from '@jesscss/plugin-less-compat';
import { mayRead, realpath } from './engine.js';

/** What the sandbox asks while a render runs: `id` is the render's request, `ask` the question's own number. */
export type HostQuestion = {
  id: number;
  ask: number;
  group: number;
  call: 'supports' | 'load';
  name: string;
  directory: string;
  paths: string[];
};

export type HostAnswer = { value?: unknown; error?: Record<string, unknown> };

/** An address a file manager is never asked for; a script in the sandbox can send any name. */
const WEB_ADDRESS = /^(?:https?:|\/\/)/i;

/** What a file manager rejected with, which can be a plain `{ message }`; the Less plugin reads `type` and `code`. */
const errorFields = (error: unknown): Record<string, unknown> => {
  if (typeof error !== 'object' || error === null) {
    return { message: String(error) };
  }
  return Object.fromEntries(['message', 'type', 'code'].flatMap((field) => {
    const value: unknown = Reflect.get(error, field);
    return typeof value === 'string' || typeof value === 'number' ? [[field, String(value)]] : [];
  }));
};

/**
 * Whether `file` goes through a link and back out with `..`. The system follows the
 * link first and `path.resolve` does not, so it names two files, and either could be opened.
 */
const detours = (file: string): boolean => {
  const folder = file.includes('..') ? realpath(path.dirname(file)) : undefined;
  return folder !== undefined && folder !== realpath(path.dirname(path.resolve(file)));
};

const readingFrom = (folder: string, name: string): string => path.isAbsolute(name) ? name : `${folder}/${name}`;

/** A question as the sandbox may have sent it: a script there can write any message. */
export const isHostQuestion = (value: object): value is HostQuestion => {
  const paths: unknown = Reflect.get(value, 'paths');
  return ['id', 'ask', 'group'].every(field => typeof Reflect.get(value, field) === 'number')
    && ['call', 'name', 'directory'].every(field => typeof Reflect.get(value, field) === 'string')
    && Array.isArray(paths) && paths.every(item => typeof item === 'string');
};

/** The file managers one render left in this process, a group per `lessPlugin({ plugins })`. */
export class HostFileManagers {
  readonly #groups: Array<{ plugins: readonly NativeLessPlugin[]; bridge: LessApiBridge }> = [];

  /**
   * Installs `plugins` here. One that adds file managers and no function stays;
   * the sandbox makes the others itself. `group` names the file managers of all.
   */
  keep(plugins: readonly NativeLessPlugin[]): { sent: ReadonlySet<NativeLessPlugin>; group: number | undefined } {
    let group = this.#groups.findIndex(known => known.plugins === plugins);
    if (group < 0) {
      group = this.#groups.push({ plugins, bridge: new LessApiBridge(plugins) }) - 1;
    }
    const { bridge } = this.#groups[group]!;
    return { sent: new Set(plugins.filter(plugin => bridge.functionPlugins.has(plugin) || !bridge.fileManagerPlugins.has(plugin))), group: bridge.fileManagers.length > 0 ? group : undefined };
  }

  /**
   * Answers one question, with a file's text only when it is inside `readSet`, the
   * folders the sandbox may read. An error names `roots`, those that are not the compiler's own.
   */
  async answer({ group, call, name, directory, paths }: HostQuestion, readSet: readonly string[], roots: readonly string[]): Promise<HostAnswer> {
    try {
      const options = { paths, ext: '.less' };
      const manager = WEB_ADDRESS.test(name) ? undefined : await this.#managerFor(group, name, directory, options);
      if (call === 'supports') {
        return { value: manager !== undefined };
      }

      /* Asked before the file is opened too: what a file manager gives back can be the shortened name. */
      const refuseDetours = (files: string[]): void => {
        if (files.some(detours)) {
          throw new Error(`"${name}" goes through a linked folder and back out of it with "..", so it can name two files. Write the path without the link.`);
        }
      };
      refuseDetours([directory, ...paths, process.cwd()].map(folder => readingFrom(folder, name)));
      const loaded: LessLoadedFile | undefined = await manager?.loadFile(name, directory, options, {});
      if (typeof loaded?.filename !== 'string' || loaded.contents == null) {
        return { value: null };
      }
      const given = /^file:/i.test(loaded.filename) ? fileURLToPath(loaded.filename) : loaded.filename;

      /* Less 4's own file manager can give a name relative to the process's folder. */
      const fromProcess = readingFrom(process.cwd(), given);
      const files = [readingFrom(directory, given), ...(realpath(fromProcess) === undefined ? [] : [fromProcess])];
      refuseDetours(files);
      const outside = files.find(file => !mayRead(path.resolve(file), readSet));
      if (outside !== undefined) {
        throw new Error(`"${name}" is ${path.resolve(outside)}, outside the folders a stylesheet with \`@plugin\` can read: ${roots.join(', ')}.`);
      }
      return { value: { filename: path.resolve(directory, given), contents: String(loaded.contents) } };
    } catch (error) {
      return { error: errorFields(error) };
    }
  }

  /** The last added file manager that supports `name`; `supports` may answer later. */
  async #managerFor(group: number, name: string, directory: string, options: { paths: string[]; ext: string }): Promise<NativeLessFileManager | undefined> {
    for (const manager of this.#groups[group]?.bridge.fileManagers.toReversed() ?? []) {
      if (await manager.supports(name, directory, options, {})) {
        return manager;
      }
    }
    return undefined;
  }
}
