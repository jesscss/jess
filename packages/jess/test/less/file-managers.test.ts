/**
 * Less 4 file managers load a Less document's imports: `lessPlugin({ plugins })`
 * asks them before the disk (owner 2026-12-24: "the Less plugin for JESS needs to
 * support what the legacy Less plugin will do"). The managers here are shaped like
 * the ones of Vite, less-loader, less-plugin-npm-import and less-plugin-glob.
 */
/* eslint-disable @typescript-eslint/naming-convention -- keys are FILE NAMES, not identifiers. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import lessPlugin from '@jesscss/plugin-less';
import type { NativeLessFileManager, NativeLessPlugin } from '@jesscss/plugin-less-compat';
import { Compiler } from '../../src/index.js';

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-file-managers-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const at = (name: string) => path.join(root, name);
const write = (files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    fs.writeFileSync(at(name), text);
  }
};

const adding = (...managers: NativeLessFileManager[]): NativeLessPlugin => ({
  install: (_less, manager) => managers.forEach(added => manager.addFileManager(added))
});

/** Renders `source` as `src/main.<language>` and lists its errors and the `file:` value of each rule. */
async function render(source: string, plugins: NativeLessPlugin[], { language = 'less', compiler = new Compiler() } = {}) {
  const result = await compiler.renderToResult(
    { source, filePath: at(`src/main.${language}`), language },
    { compile: { plugins: [lessPlugin({ plugins })], searchPaths: [at('load')] }, suppressWarnings: true }
  );
  return {
    ...result,
    errors: result.errors.map(({ code, message, line, column }) => ({ code, message, line, column })),
    files: Array.from(result.css.matchAll(/file: (\w+)/g), match => match[1])
  };
}

/** Loads the names in `texts`; what `calls` holds is what it was asked. */
class Texts implements NativeLessFileManager {
  readonly calls: unknown[][] = [];
  constructor(private readonly texts: Record<string, { filename: string; contents: string }>) {}

  supports(...asked: unknown[]) {
    this.calls.push(asked);
    return Object.hasOwn(this.texts, String(asked[0]));
  }

  async loadFile(name: string) {
    return this.texts[name]!;
  }
}

describe('Less 4 file managers', () => {
  it('supply the text of an import no file holds, by the name as written', async () => {
    const manager = new Texts({ 'parts/*.less': { filename: 'parts/*.less', contents: '\uFEFF@import "a"; .all { file: all; }' } });
    write({ 'src/parts/a.less': '.a { file: a; }' });
    const { files, errors, loadedUrls } = await render('@import "parts/*.less";', [adding(manager)]);

    expect(errors).toEqual([]);
    expect(files).toEqual(['a', 'all']);
    expect(manager.calls[0]).toEqual(['parts/*.less', `${at('src')}/`, { paths: [at('load')], ext: '.less' }, {}]);
    expect(loadedUrls).toEqual([at('src/parts/*.less'), at('src/parts/a.less')]);
  });

  it('supply the text of a file that is also on disk, once per file', async () => {
    write({ 'src/a.less': '.disk { file: disk; }' });
    const loaded = { filename: 'a.less', contents: '.manager { file: manager; }' };
    const { files } = await render('@import "a"; @import "alias";', [adding(new Texts({ a: loaded, alias: { ...loaded, filename: at('src/a.less') } }))]);

    expect(files).toEqual(['manager']);
  });

  it('load a name that looks like a URL, whatever form the import takes', async () => {
    const npm = adding(new Texts({
      'npm://pkg/a.less': { filename: at('pkg/a.less'), contents: '@import "b"; .a { file: a; }' }
    }));
    write({ 'pkg/b.less': '.b { file: b; }' });

    for (const form of ['', '(less) ', '(reference, multiple) ', '(optional) ']) {
      const { files, errors } = await render(`@import ${form}"npm://pkg/a.less";`, [npm]);
      expect(errors).toEqual([]);
      expect(files).toEqual(form.startsWith('(reference') ? [] : ['b', 'a']);
    }
    expect((await render('@import (inline) "npm://pkg/a.less";', [npm])).css).toContain('@import "b"; .a { file: a; }');
  });

  it('are asked last added first, and the one that supports a name loads it', async () => {
    const named = (file: string) => ({ a: { filename: 'a.less', contents: `.x { file: ${file}; }` } });
    const other = new Texts({ b: { filename: 'b.less', contents: '.x { file: other; }' } });
    const { files } = await render('@import "a";', [adding(new Texts(named('first')), new Texts(named('second'))), adding(other)]);

    expect(files).toEqual(['second']);
    expect(other.calls).toHaveLength(1);
  });

  it('are never asked about a web address or a module a plugin provides', async () => {
    const manager: NativeLessFileManager = {
      supports: () => true,
      loadFile: async (name) => {
        throw new Error(`asked for ${name}`);
      }
    };
    const { css, errors } = await render(
      '@use "#less"; @import "https://h.example/a"; @import "http:a"; @import "//h.example/b"; .a { b: @less.lightness(red); }',
      [adding(manager)]
    );

    expect(errors).toEqual([]);
    expect(css).toContain('@import "https://h.example/a";');
    expect(css).toContain('@import "//h.example/b";');
    expect(css).toContain('b: 50%');
  });

  it('leave an import they do not find to the disk, the load paths and packages', async () => {
    write({
      'src/a.less': '.a { file: a; }',
      'load/b.less': '.b { file: b; }',
      'node_modules/pkg/c.less': '.c { file: c; }'
    });
    const reasons = [
      { type: 'File', message: 'gone' },
      Object.assign(new Error('gone'), { code: 'MODULE_NOT_FOUND' }),

      /* What is left of a Node error from another thread, and what less-plugin-npm-import's `resolve` throws. */
      new Error('ENOENT: no such file or directory, open \'a\''),
      new Error('Cannot find module \'a\' from \'src\'')
    ];
    for (const reason of reasons) {
      const manager = adding({ supports: () => true, loadFile: () => Promise.reject(reason) });

      expect((await render('@import "a"; @import "b"; @import "pkg/c";', [manager])).files).toEqual(['a', 'b', 'c']);
      expect((await render('@import (optional) "none"; .d { file: d; }', [manager])).files).toEqual(['d']);
      expect((await render('.d { e: f; }\n@import "none";', [manager])).errors).toMatchObject([{ code: 'import/not-found', line: 2, column: 1 }]);
    }
  });

  it.each([
    ['an error', new Error('the alias "@" has no folder')],
    ['a plain object', { message: 'the alias "@" has no folder' }]
  ])('report any other reason, as %s, at the import', async (_kind, reason) => {
    write({ 'src/a.less': '.a { file: a; }' });
    const { errors } = await render('.d { e: f; }\n@import (optional) "a";', [adding({ supports: () => true, loadFile: () => Promise.reject(reason) })]);

    expect(errors).toMatchObject([{ code: 'import/load-failed', message: expect.stringContaining('the alias "@" has no folder'), line: 2 }]);
  });

  it('extend less.FileManager, which reads the importing folder and the load paths', async () => {
    write({ 'src/a.less': '.a { file: a; }', 'src/a/index.less': '', 'load/b.less': '.b { file: b; }', 'alias/c.less': '@import "d";', 'alias/d.less': '.d { file: d; }' });
    const seen: string[] = [];
    const plugin: NativeLessPlugin = {
      install(less, manager) {
        manager.addFileManager(new class extends less.FileManager {
          override async loadFile(...[name, directory, options]: Parameters<NativeLessFileManager['loadFile']>) {
            const loaded = await super.loadFile(name.replace('@/', at('alias/')), directory, options);
            seen.push(path.relative(root, loaded.filename));
            return loaded;
          }
        }());
      }
    };
    const { files, loadedUrls } = await render('@import "a"; @import "b"; @import "@/c";', [plugin]);

    expect(files).toEqual(['a', 'b', 'd']);
    expect(seen.toSorted()).toEqual(['alias/c.less', 'alias/d.less', 'load/b.less', 'src/a.less']);
    expect(loadedUrls.map(file => path.relative(root, file)).toSorted()).toEqual(seen.toSorted());
  });

  it('resolve data-uri() and a data module', async () => {
    write({ 'alias/note.txt': 'hello', 'alias/data.json': '{ "tone": "teal" }' });
    const alias = adding({
      supports: name => name.startsWith('@/'),
      loadFile: async name => ({ filename: at(name.replace('@/', 'alias/')), contents: '' })
    });
    expect((await render('.a { b: data-uri("@/note.txt"); }', [alias])).css).toContain('data:text/plain,hello');
    expect((await render('@use "@/data.json"; .a { b: @data.tone; }', [alias])).css).toContain('b: teal');
  });

  it('load for a Less file an entry of another language imports, and for no other language', async () => {
    write({ 'src/theme.less': '@import "npm://a";', 'src/part.scss': '.part { file: part; }' });
    for (const [language, source] of [['jess', '@-import "theme.less";'], ['scss', '@import "theme.less"; @import "part";']] as const) {
      const manager = new Texts({ 'npm://a': { filename: at('a.less'), contents: '.a { file: a; }' } });
      const { files, errors } = await render(source, [adding(manager)], { language });

      expect(errors).toEqual([]);
      expect(files).toEqual(language === 'jess' ? ['a'] : ['a', 'part']);
      expect(new Set(manager.calls.map(call => call[0]))).toEqual(new Set(['npm://a']));
    }
  });

  it('supply nothing in a later compile that they supplied only before', async () => {
    write({ 'src/a.less': '.disk { file: disk; }' });
    const texts = { a: { filename: 'a.less', contents: '.manager { file: manager; }' } };
    const manager = new Texts(texts);
    const plugins = [adding(manager)];
    const compiler = new Compiler();

    expect((await render('@import "a";', plugins, { compiler })).files).toEqual(['manager']);
    texts.a.contents = '.manager { file: changed; }';
    expect((await render('@import "a";', plugins, { compiler })).files).toEqual(['changed']);
    manager.supports = () => false;
    expect((await render('@import "a";', plugins, { compiler })).files).toEqual(['disk']);
  });
});

describe('the files a render lists', () => {
  it('are the ones its imports read, each once, without the entry', async () => {
    write({ 'src/a.less': '@import "b"; @import "main";', 'src/b.less': '@import (inline) "c.txt";', 'src/c.txt': '.c { file: c; }' });
    const source = '@import "a"; @import "b"; @import (css) "d.css";';
    write({ 'src/main.less': source });
    const expected = ['a.less', 'b.less', 'c.txt'].map(name => at(`src/${name}`));

    expect((await render(source, [])).loadedUrls.toSorted()).toEqual(expected);
    expect((await new Compiler().renderToResult(at('src/main.less'))).loadedUrls.toSorted()).toEqual(expected);
  });

  it('include those of a render that fails', async () => {
    write({ 'src/a.less': '.a { b: @missing; }' });
    const { errors, loadedUrls } = await render('@import "a";', []);

    expect(errors).toHaveLength(1);
    expect(loadedUrls).toEqual([at('src/a.less')]);
  });
});
