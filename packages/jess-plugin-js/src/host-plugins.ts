/**
 * Less 4 file managers and post-processors for a render in the Deno sandbox. They
 * can work only in the process they were made in, as the ones of Vite and
 * `less-loader` do, or Autoprefixer, which reads the browsers a project supports.
 * So they stay there. The sandbox asks for each import, and gets the text of a file
 * only when it may read that file itself; and it sends its finished CSS to be changed.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LessApiBridge, type LessLoadedFile, type NativeLessFileManager, type NativeLessPlugin } from '@jesscss/plugin-less-compat';
import type { FinishedCss } from '@jesscss/core';
import { mayRead, realpath } from './engine.js';

/** What the sandbox asks while a render runs: `id` is the render's request, `ask` the question's own number. */
export type HostQuestion = { id: number; ask: number; group: number } & (ImportQuestion | ({ call: 'process' } & FinishedCss));

type ImportQuestion = { call: 'supports' | 'load'; name: string; directory: string; paths: string[] };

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
 * The file the system opens for `file` read from `folder`. It follows a link before
 * the `..` after it, which joining paths does not. A last part that is a link stays one.
 */
const systemFile = (folder: string, file: string): string => {
  let at = path.isAbsolute(file) ? path.parse(file).root : folder;
  for (const part of file.split(path.sep)) {
    if (part === '..') {
      at = path.dirname(realpath(at) ?? at);
    } else if (part !== '' && part !== '.') {
      at = path.join(at, part);
    }
  }
  return at;
};

/** The file outside the sandbox's folders that `..` after a link makes of `file`, if it does. */
const detourOutside = (folder: string, file: string, readSet: readonly string[]): string | undefined => {
  if (!folder.includes('..') && !file.includes('..')) {
    return undefined;
  }
  const opened = systemFile(systemFile('', folder), file);
  const isDetour = realpath(path.dirname(opened)) !== realpath(path.dirname(path.resolve(folder, file)));
  return isDetour && !mayRead(opened, readSet) ? opened : undefined;
};

/** Whether a file exists that `file` names, or names the start of: a file manager can add an extension. */
const isStartOfFile = (file: string): boolean => {
  try {
    return fs.readdirSync(path.dirname(file)).some(entry => entry.startsWith(path.basename(file)));
  } catch {
    return false;
  }
};

/**
 * `name` with each `folder/..` inside it dropped, so no file manager can go through a
 * link and back out. The first part stays, since it can be an alias (`@/../theme`).
 */
const withoutDetours = (name: string): string => {
  if (!name.includes('..') || /^[a-z][\w+.-]+:/i.test(name)) {
    return name;
  }
  if (path.isAbsolute(name)) {
    return path.normalize(name);
  }
  const first = name.split('/', 1)[0]!;
  return first === '.' || first === '..' ? path.normalize(name) : `${first}/${path.normalize(name.slice(first.length + 1))}`;
};

/** A question as the sandbox may have sent it: a script there can write any message. */
export const isHostQuestion = (value: object): value is HostQuestion => {
  const paths: unknown = Reflect.get(value, 'paths');
  const areText = (...fields: string[]): boolean => fields.every(field => typeof Reflect.get(value, field) === 'string');
  return ['id', 'ask', 'group'].every(field => typeof Reflect.get(value, field) === 'number')
    && (Reflect.get(value, 'call') === 'process'
      ? areText('css') && (Reflect.get(value, 'map') === undefined || areText('map'))
      : areText('call', 'name', 'directory') && Array.isArray(paths) && paths.every(item => typeof item === 'string'));
};

/** What the stand-in for a group's plugins does in the sandbox. */
export type HostPluginGroup = { group: number; imports: boolean; css: boolean };

/** The Less plugins one render left in this process, a group per `lessPlugin({ plugins })`. */
export class HostPlugins {
  readonly #groups: Array<{ plugins: readonly NativeLessPlugin[]; bridge: LessApiBridge }> = [];

  /**
   * Installs `plugins` here. Those that add functions are made again in the sandbox,
   * with those that add nothing, whose state a function may read. The rest stay:
   * `kept` names the file managers and post-processors of all.
   */
  keep(plugins: readonly NativeLessPlugin[]): { sent: ReadonlySet<NativeLessPlugin>; kept: HostPluginGroup | undefined } {
    let group = this.#groups.findIndex(known => known.plugins === plugins);
    if (group < 0) {
      group = this.#groups.push({ plugins, bridge: new LessApiBridge(plugins) }) - 1;
    }
    const { bridge } = this.#groups[group]!;
    const { functionPlugins, fileManagerPlugins, fileManagers, postProcessorPlugins, postProcessors } = bridge;
    const sent = functionPlugins.size === 0
      ? []
      : plugins.filter(plugin => functionPlugins.has(plugin) || !(fileManagerPlugins.has(plugin) || postProcessorPlugins.has(plugin)));
    const imports = fileManagers.length > 0;
    const css = postProcessors.length > 0;
    return { sent: new Set(sent), kept: imports || css ? { group, imports, css } : undefined };
  }

  /**
   * Answers one question, with a file's text only when it is inside `readSet`, the
   * folders the sandbox may read. An error names `roots`, those that are not the compiler's own.
   */
  async answer(question: HostQuestion, readSet: readonly string[], roots: readonly string[]): Promise<HostAnswer> {
    const { group } = question;
    try {
      if (question.call === 'process') {
        const { css, map } = question;
        return { value: await this.#groups[group]?.bridge.postProcess({ css, map }) };
      }
      const { call, name: asked, directory, paths } = question;
      const name = withoutDetours(asked);
      const options = { paths, ext: '.less' };
      const manager = WEB_ADDRESS.test(name) ? undefined : await this.#managerFor(group, name, directory, options);
      if (call === 'supports') {
        return { value: manager !== undefined };
      }
      const outside = (file: string): Error =>
        new Error(`"${asked}" is ${file}, outside the folders a stylesheet with \`@plugin\` can read: ${roots.join(', ')}.`);

      /* Where `..` leaves a linked folder, what a file manager gives back can be the shortened name, so this is checked first. */
      for (const folder of [directory, ...paths]) {
        const file = detourOutside(folder, name, readSet);
        if (file !== undefined && isStartOfFile(file)) {
          throw outside(file);
        }
      }
      const loaded: LessLoadedFile | undefined = await manager?.loadFile(name, directory, options, {});
      if (typeof loaded?.filename !== 'string' || loaded.contents == null) {
        return { value: null };
      }
      const given = /^\s*file:/i.test(loaded.filename) ? fileURLToPath(loaded.filename.trim()) : loaded.filename;

      /* Less 4's own file manager can give a name relative to the process's folder. */
      const filename = path.resolve(directory, given);
      const readings = fs.existsSync(path.resolve(given)) ? [directory, process.cwd()] : [directory];
      for (const folder of readings) {
        const file = path.resolve(folder, given);
        const refused = mayRead(file, readSet) ? detourOutside(folder, given, readSet) : file;
        if (refused !== undefined) {
          throw outside(refused);
        }
      }
      return { value: { filename, contents: String(loaded.contents) } };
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
