/**
 * An imported stylesheet is parsed in the dialect of its own extension, whatever
 * the importing file's dialect and whichever import spelling loads it, except a
 * Less import of a `.css` target: `(less)` on any target, or `@-import` of a
 * `.css` one, reads it as Less (ledger A21).
 */
import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { parse } from '@jesscss/less-parser';
import lessPlugin from '@jesscss/plugin-less';
import type { PluginInterface } from '@jesscss/core';
import { Compiler } from '../src/index.js';

const tempDirs: string[] = [];

afterEach(() => {
  for (const directory of tempDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

/** Renders `entry.<entryExt>`, whose source imports `./theme.<themeExt>` holding `theme`. */
async function render(entryExt: string, entry: string, themeExt: string, theme: string): Promise<string> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-import-dialect-'));
  tempDirs.push(directory);
  fs.writeFileSync(path.join(directory, `theme.${themeExt}`), theme, 'utf8');
  fs.writeFileSync(path.join(directory, `entry.${entryExt}`), entry, 'utf8');
  const compiler = new Compiler();
  try {
    return await compiler.render(path.join(directory, `entry.${entryExt}`));
  } finally {
    compiler.dispose();
  }
}

const THEME: Record<string, string> = {
  jess: '$brand: red;\n.button { color: $brand; }\n',
  less: '@brand: red;\n.button { color: @brand; }\n',

  /* Less evaluates `1px + 2px`; CSS keeps it as written, so the output names the parser. */
  css: '.button { color: red; margin: 1px + 2px; }\n'
};
const BUTTON = '.button {\n  color: red;\n}\n';
const BUTTON_CSS = '.button {\n  color: red;\n  margin: 1px + 2px;\n}\n';
const BUTTON_LESS = '.button {\n  color: red;\n  margin: 3px;\n}\n';

describe('an imported stylesheet is parsed by its own extension', () => {
  it.each([
    ['jess', '@-import', 'jess'],
    ['jess', '@-import', 'less'],
    ['less', '@import', 'jess'],
    ['less', '@-import', 'jess'],
    ['less', '@-import', 'less'],
    ['scss', '@import', 'jess'],
    ['scss', '@import', 'less'],
    ['jess', '@-compose', 'jess'],
    ['jess', '@-compose', 'less'],
    ['less', '@compose', 'jess'],
    ['less', '@-compose', 'jess']
  ])('.%s %s .%s', async (entryExt, name, themeExt) => {
    await expect(render(entryExt, `${name} "./theme.${themeExt}";\n`, themeExt, THEME[themeExt]!)).resolves.toBe(BUTTON);
  });

  /* `@-import` is a clear signal the import is not a CSS `@import`, so it reads a `.css` target as Less. */
  it.each(['jess', 'less'])('.%s @-import .css reads it as Less', async (entryExt) => {
    await expect(render(entryExt, '@-import "./theme.css";\n', 'css', THEME.css!)).resolves.toBe(BUTTON_LESS);
  });

  it.each([
    ['jess', '@-compose'],
    ['less', '@compose']
  ])('.%s %s .css reads it as CSS', async (entryExt, name) => {
    await expect(render(entryExt, `${name} "./theme.css";\n`, 'css', THEME.css!)).resolves.toBe(BUTTON_CSS);
  });

  /* css-syntax-3 §3.2: decoding a stylesheet drops its byte order mark. */
  it.each([
    ['.less', '@import "./theme.less";\n', 'less', BUTTON],
    ['(inline)', '@import (inline) "./theme.less";\n', 'less', `${THEME.less!}\n`],
    ['.jess', '@import "./theme.jess";\n', 'jess', BUTTON],
    ['.css', '@compose "./theme.css";\n', 'css', BUTTON_CSS]
  ])('drops the byte order mark of the entry and of an imported %s file', async (_label, entry, themeExt, css) => {
    await expect(render('less', `\uFEFF.first { a: b; }\n${entry}`, themeExt, `\uFEFF${THEME[themeExt]!}`))
      .resolves.toBe(`.first {\n  a: b;\n}\n${css}`);
  });

  it('reads an imported .jess binding from the importing .jess file', async () => {
    await expect(render(
      'jess',
      '@-import "./theme.jess";\n.card { color: $brand; padding: $(2 * $gap); }\n',
      'jess',
      '$brand: rebeccapurple;\n$gap: 4px;\n'
    )).resolves.toBe('.card {\n  color: rebeccapurple;\n  padding: 8px;\n}\n');
  });

  it.each(['@import', '@-import'])('still parses a %s (less) import as Less whatever its extension', async (name) => {
    await expect(render('less', `${name} (less) "./theme.css";\n`, 'css', THEME.less!)).resolves.toBe(BUTTON);
  });

  it.each([
    ['@import', 'txt'],
    ['@import', 'styl'],
    ['@compose', 'php']
  ])('.less %s reads a file no plugin supports (.%s) as Less', async (name, themeExt) => {
    await expect(render('less', `${name} "./theme.${themeExt}";\n`, themeExt, THEME.less!)).resolves.toBe(BUTTON);
  });

  /* Sass never tries `theme.txt` itself, only its own names, and `.jess` and `.css` add none. */
  it('.scss @use of one is only a Sass name', async () => {
    await expect(render('scss', '@use "./theme.txt";\n', 'txt', '.button { color: red; }\n')).rejects.toThrow('not found');
    await expect(render('scss', '@use "./theme.txt";\n', 'txt.scss', '.button { color: red; }\n')).resolves.toBe(BUTTON);
  });

  it('.jess @-import of one names the extension nothing supports', async () => {
    await expect(render('jess', '@-import "./theme.txt";\n', 'txt', THEME.jess!)).rejects.toThrow('No plugin found for extension ".txt"');
  });

  it('.scss @use of a .sass file says that syntax is not read', async () => {
    await expect(render('scss', '@use "./theme";\n', 'sass', '.button\n  color: red\n')).rejects.toThrow('indented syntax');
  });
});

describe('an import two plugins could take', () => {
  /** A compile of `source` in a folder of `files`, with `plugins` configured in that order. */
  async function compile(language: string, source: string, files: ReadonlyArray<readonly [string, string]>, plugins: PluginInterface[]): Promise<string> {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-import-dialect-'));
    tempDirs.push(directory);
    for (const [name, text] of files) {
      fs.writeFileSync(path.join(directory, name), text, 'utf8');
    }
    const compiler = new Compiler({ compile: { plugins } });
    try {
      return await compiler.renderString(source, { filePath: path.join(directory, `entry.${language}`), language });
    } finally {
      compiler.dispose();
    }
  }

  /** Reads `.txt` as a sheet of one rule named after the plugin. */
  const text = (name: string): PluginInterface => ({
    name,
    supportedExtensions: ['.txt'],
    safeParse: () => ({ document: parse(`.${name} { a: b; }`), errors: [], warnings: [] })
  });

  it('goes to the first listed one that supports it, wherever the importing language is listed', async () => {
    const files = [['theme.txt', '.less { a: b; }'], ['theme.txt.less', '.added { a: b; }']] as const;
    for (const plugins of [
      () => [text('one'), text('two')],
      () => [lessPlugin(), text('one'), text('two')],
      () => [text('one'), lessPlugin(), text('two')],
      () => [text('one'), text('two'), lessPlugin()]
    ]) {
      await expect(compile('less', '@import "./theme.txt";', files, plugins())).resolves.toBe('.one {\n  a: b;\n}\n');
    }
  });

  it('is tried by the importing language when the plugin that supports it has no such file', async () => {
    await expect(compile('less', '@import "./theme.txt";', [['theme.txt.less', '.added { a: b; }']], [text('one')])).resolves.toBe('.added {\n  a: b;\n}\n');
  });

  it('is tried by the importing language first, then by the others as listed', async () => {
    const asked: string[] = [];
    const tries = (name: string, names?: string[]): PluginInterface => ({
      name,
      tryImport: ({ specifier, importer }) => {
        asked.push(`${name}: ${importer} ${specifier}`);
        return names;
      },
      safeParse: () => ({ document: parse(`.${name} { a: b; }`), errors: [], warnings: [] })
    });
    const files = [['theme.txt', '.less { a: b; }'], ['own.jess', '.own { a: b; }'], ['theme.two', ''], ['theme.three', '']] as const;
    const plugins = () => [tries('one'), tries('two', ['theme.none', 'theme.two']), tries('three', ['theme.three'])];

    await expect(compile('less', '@import "./theme.txt";', files, plugins())).resolves.toBe('.less {\n  a: b;\n}\n');
    await expect(compile('jess', '@-import "./theme.txt";', files, [tries('any', ['theme.txt'])])).resolves.toBe('.any {\n  a: b;\n}\n');
    asked.length = 0;
    await expect(compile('jess', '@-compose "./own.jess";', files, plugins())).resolves.toBe('.own {\n  a: b;\n}\n');
    expect(asked).toEqual([]);
    await expect(compile('jess', '@-compose "./theme.v2";', files, plugins())).resolves.toBe('.two {\n  a: b;\n}\n');
    expect(asked).toEqual(['one: jess ./theme.v2', 'two: jess ./theme.v2']);
  });
});
