/**
 * Less 4 file managers for a render in the Deno sandbox. A file manager like the
 * ones of Vite and `less-loader` works only in the process it was made in, so it
 * stays there: the sandbox asks for each import, and gets the text of a file only
 * when it may read that file itself.
 */
import * as path from 'node:path';
import { LessApiBridge, type LessLoadedFile, type NativeLessPlugin } from '@jesscss/plugin-less-compat';
import { mayRead } from './engine.js';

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
    return value === undefined ? [] : [[field, String(value)]];
  }));
};

/** The file managers one render left in this process, a group per `lessPlugin({ plugins })`. */
export class HostFileManagers {
  readonly #groups: Array<{ plugins: readonly NativeLessPlugin[]; bridge: LessApiBridge }> = [];

  /**
   * Installs `plugins` here. Those that add a function run in the sandbox, which
   * is the only thing it needs of them; `group` names the file managers of all.
   */
  keep(plugins: readonly NativeLessPlugin[]): { sent: ReadonlySet<NativeLessPlugin>; group: number | undefined } {
    let group = this.#groups.findIndex(known => known.plugins === plugins);
    if (group < 0) {
      group = this.#groups.push({ plugins, bridge: new LessApiBridge(plugins) }) - 1;
    }
    const { bridge } = this.#groups[group]!;
    return { sent: bridge.functionPlugins, group: bridge.fileManagers.length > 0 ? group : undefined };
  }

  /**
   * Answers one question, with a file's text only when it is inside `readSet`, the
   * folders the sandbox may read. An error names `roots`, those that are not the compiler's own.
   */
  async answer({ group, call, name, directory, paths }: HostQuestion, readSet: readonly string[], roots: readonly string[]): Promise<HostAnswer> {
    try {
      const options = { paths, ext: '.less' };
      const manager = WEB_ADDRESS.test(name)
        ? undefined
        : this.#groups[group]?.bridge.fileManagers.findLast(added => added.supports(name, directory, options, {}));
      if (call === 'supports') {
        return { value: manager !== undefined };
      }
      const loaded: LessLoadedFile | undefined = await manager?.loadFile(name, directory, options, {});
      if (typeof loaded?.filename !== 'string' || loaded.contents == null) {
        return { value: null };
      }
      const filename = path.resolve(directory, loaded.filename);
      if (!mayRead(filename, readSet)) {
        throw new Error(`"${name}" is ${filename}, outside the folders a stylesheet with \`@plugin\` can read: ${roots.join(', ')}.`);
      }
      return { value: { filename, contents: String(loaded.contents) } };
    } catch (error) {
      return { error: errorFields(error) };
    }
  }
}
