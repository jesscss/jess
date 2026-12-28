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
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Compiler as BareCompiler } from '@jesscss/compiler';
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
async function render(source: string, plugins: NativeLessPlugin[], { language = 'less', compiler = new Compiler() }: { language?: string; compiler?: BareCompiler } = {}) {
  const result = await compiler.renderToResult(
    { source, filePath: at(`src/main.${language}`), language },
    { compile: { plugins: [lessPlugin({ plugins })], searchPaths: [at('load')] }, suppressWarnings: true }
  );
  return {
    ...result,
    errors: result.errors.map(({ code, message, reason, line, column }) => ({ code, message, reason, line, column })),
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

  it.each(['theme', 'theme.less', 'theme.txt', 'theme.v2', './parts/theme.txt'])('are asked for %s exactly as written', async (name) => {
    const manager = new Texts({ [name]: { filename: 'supplied.less', contents: '.t { file: supplied; }' } });
    const { files, errors } = await render(`@import "${name}";`, [adding(manager)]);

    expect(errors).toEqual([]);
    expect(files).toEqual(['supplied']);
    expect(manager.calls.map(call => call[0])).toEqual([name]);
  });

  it.each(['@import (optional) "missing.scss";', '@import (optional, less) "missing.css";', '@import (optional) "missing";'])('are asked once for %s', async (source) => {
    const manager = new Texts({});
    await render(source, [adding(manager)]);

    expect(manager.calls).toHaveLength(1);
  });

  /* What less-plugin-glob 3.0.0 does: its name is the pattern, its text an `@import (less)` of each match. `common/**` is its README's example. */
  it.each(['common/**', 'common/*', 'theme.*', 'w?/*.less', 'w#/*.less', '{common,w1}/*'])('supply a text for the pattern %s', async (pattern) => {
    write({ 'src/common/a.less': '.a { file: a; }', 'src/common/b.css': '.b { file: b; }' });
    const glob: NativeLessPlugin = {
      install(less, manager) {
        manager.addFileManager(Object.assign(new less.FileManager(), {
          supports: (name: string) => name.includes('*'),
          loadFile: async (name: string) => ({
            contents: ['a.less', 'b.css'].map(file => `@import (less) "${at(`src/common/${file}`)}";`).join('\n'),
            filename: name
          })
        }));
      }
    };
    const { files, errors, loadedUrls } = await render(`@import "${pattern}";`, [glob]);

    expect(errors).toEqual([]);
    expect(files).toEqual(['a', 'b']);
    expect(loadedUrls[0]).toBe(at(`src/${pattern}`));
  });

  it('supply Less when no plugin parses the extension of the file they name', async () => {
    const texts = ['p.css', 'p.vue', 'p', 'v.less?x=1'].map((filename, index) => [`npm://${index}`, { filename, contents: `.p { @v: p${index}; file: @v; }` }] as const);
    const source = texts.map(([name]) => `@import "${name}";`).join(' ');
    const { files, errors, loadedUrls } = await render(source, [adding(new Texts(Object.fromEntries(texts)))], { compiler: new BareCompiler({}) });

    expect(errors).toEqual([]);
    expect(files).toEqual(['p0', 'p1', 'p2', 'p3']);
    expect(loadedUrls).toEqual(texts.map(([, { filename }]) => at(`src/${filename}`)));
  });

  it('are installed once, before the entry is parsed', async () => {
    for (const source of ['.a { b: c; }', '.a { b: ', '.a { b: @none; }']) {
      let installs = 0;
      await render(source, [{ install: () => void installs++ }]).catch(() => undefined);
      expect(installs).toBe(1);
    }
  });

  it.each([
    ['nothing', undefined],
    ['no text', { filename: 'a.less' }],
    ['no name', { contents: '.a { file: a; }' }]
  ])('report a result with %s at the import', async (_what, result) => {
    const broken = { supports: () => true, loadFile: async () => result };
    const plugin: NativeLessPlugin = { install: (less, manager) => manager.addFileManager(Object.assign(new less.FileManager(), broken)) };

    expect((await render('.d { e: f; }\n@import "a";', [plugin])).errors).toMatchObject([
      { code: 'import/load-failed', message: expect.stringContaining('gave no file. Its loadFile() must give { filename, contents }'), line: 2 }
    ]);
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

  it('load an alias that starts with `#`', async () => {
    const manager = new Texts({ '#al/a': { filename: 'a.less', contents: '.a { file: a; }' } });

    expect((await render('@import "#al/a";', [adding(manager)])).files).toEqual(['a']);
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

  it('and the sandbox says where it can read when an import is not found', async () => {
    write({ 'src/ten.js': 'module.exports = { install() {} };', 'lib/a.less': '.a { file: a; }' });
    const { errors } = await new Compiler().renderToResult(
      { source: '@plugin "ten"; @import "../lib/a";', filePath: at('src/main.less'), language: 'less' },
      { suppressWarnings: true }
    );
    expect(errors).toMatchObject([{ code: 'import/not-found', note: expect.stringContaining(at('src')) }]);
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

  it('supply a file to the Less documents that import it, and not to another language or a `(inline)` import of its own', async () => {
    write({ 'src/theme.less': '@import (multiple) "a";', 'src/a.less': '.disk { file: disk; }' });
    const manager = adding(new Texts({ a: { filename: 'a.less', contents: '.manager { file: manager; }' } }));

    /* Each order: the manager's text first, and the disk's first. */
    for (const [source, expected] of [
      ['@import "theme.less"; @import "a.less";', ['manager', 'disk']],
      ['@import "a.less"; @import "theme.less";', ['disk', 'manager']]
    ] as const) {
      expect((await render(source, [manager], { language: 'scss' })).files).toEqual(expected);
    }
    expect((await render('@import "a"; @import (inline, multiple) "a.less"; @import (multiple) "a.less"; @import (multiple) "a";', [manager])).files)
      .toEqual(['manager', 'disk', 'disk', 'manager']);
  });

  it('belong to one compile: two at the same time share neither managers nor text', async () => {
    write({ 'src/a.less': '.disk { file: disk; }', 'src/b.less': '.disk { file: disk; }' });
    const compiler = new Compiler();
    let compiles = 0;
    const waiting: Array<() => void> = [];

    /* One plugin object for both compiles, whose managers answer only when both compiles are asking. */
    const plugin: NativeLessPlugin = {
      install(_less, manager) {
        const compile = `compile${++compiles}`;
        manager.addFileManager({
          supports: () => true,
          loadFile: async (name) => {
            await new Promise<void>((resolve) => {
              waiting.push(resolve);
              if (waiting.length === 2) {
                waiting.splice(0).forEach(go => go());
              }
            });
            return { filename: `${name}.less`, contents: `.x { file: ${compile}; }` };
          }
        });
      }
    };
    const plugins = [lessPlugin({ plugins: [plugin] })];
    const results = await Promise.all([1, 2].map(() => compiler.renderToResult(
      { source: '@import "a"; @import "b";', filePath: at('src/main.less'), language: 'less' },
      { compile: { plugins } }
    )));

    expect(results.map(({ css }) => Array.from(css.matchAll(/file: (\w+)/g), match => match[1])).toSorted())
      .toEqual([['compile1', 'compile1'], ['compile2', 'compile2']]);
  });

  describe('with a script in the stylesheet, which compiles in the sandbox', () => {
    const TEN = 'module.exports = { install: (_less, _manager, functions) => functions.add("ten", () => 10) };';

    /** A manager that opens whatever file it is asked for, as Vite's and `less-loader`'s do. */
    const opensAnything = (name: string, directory: string) => {
      const filename = path.resolve(directory, name);
      return { filename, contents: fs.readFileSync(filename, 'utf8') };
    };

    it('load its imports from the process they were made in', async () => {
      write({ 'src/ten.js': TEN, 'src/disk.less': '.disk { file: disk; }' });
      const texts = new Texts({
        '@/theme': { filename: at('src/theme.less'), contents: '@import "~pkg/base"; .theme { file: theme; }' },
        '~pkg/base': { filename: at('src/base.less'), contents: '.base { file: base; w: ten(); }' },
        'npm://pkg/a.less': { filename: at('src/npm.less'), contents: '.npm { file: npm; }' }
      });
      const source = '@plugin "ten"; @import "@/theme"; @import "npm://pkg/a.less"; @import "disk"; .a { b: ten(); }';
      const compiler = new Compiler();

      /* A second render reuses the warm sandbox, with its own managers. */
      for (const [plugins, first] of [[[adding(texts)], 'base'], [[adding(new Texts({ '@/theme': { filename: at('src/two.less'), contents: '.two { file: two; }' }, 'npm://pkg/a.less': { filename: at('src/npm.less'), contents: '.npm { file: npm; }' } }))], 'two']] as const) {
        const { css, errors, files } = await render(source, [...plugins], { compiler });
        expect(errors).toEqual([]);
        expect(files).toEqual(first === 'base' ? ['base', 'theme', 'npm', 'disk'] : ['two', 'npm', 'disk']);
        expect(css).toContain('b: 10');
      }
      expect(texts.calls.map(([name]) => name)).toContain('@/theme');
    }, 60_000);

    it('work beside a plugin that adds functions, which runs in the sandbox', async () => {
      write({ 'src/ten.js': TEN });
      const nine: NativeLessPlugin = { install: (_less, _manager, functions) => functions.add('nine', () => 9) };
      const texts = new Texts({ '@/a': { filename: at('src/a.less'), contents: '.a { b: nine(); c: ten(); }' } });
      const { css, errors } = await render('@plugin "ten"; @import "@/a";', [nine, adding(texts)]);

      expect(errors).toEqual([]);
      expect(css).toMatch(/b: 9;\s+c: 10;/);
    }, 60_000);

    it('report what they reject with at the import, and leave a file they do not find to the disk', async () => {
      write({ 'src/ten.js': TEN, 'src/disk.less': '.disk { file: disk; }' });
      const manager: NativeLessFileManager = {
        supports: () => true,
        loadFile: name => Promise.reject(name === 'x' ? new Error('the loader broke') : Object.assign(new Error('none'), { type: 'File' }))
      };
      expect((await render('@plugin "ten"; @import "disk";', [adding(manager)])).files).toEqual(['disk']);
      const { errors } = await render('@plugin "ten";\n@import "x";', [adding(manager)]);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatchObject({ line: 2 });
      expect(JSON.stringify(errors)).toContain('the loader broke');
    }, 60_000);

    /*
     * Owner 2026-12-26: "you just have to prove that we cannot load a protected,
     * say, system file contents". The manager reads the file in this process,
     * where nothing stops it; its text must not reach the stylesheet.
     */
    it('never hand over a file the sandbox may not read itself', async () => {
      write({ 'src/ten.js': TEN, 'src/in.less': '.in { file: in; }' });
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-outside-'));
      try {
        const secret = path.join(outside, 'secret.less');
        fs.writeFileSync(secret, '.leak { file: SECRETTEXT; }');
        const up = path.relative(at('src'), secret);
        const system = '/etc/passwd';
        const systemLines = fs.existsSync(system) ? fs.readFileSync(system, 'utf8').split('\n').filter(line => line.length > 8) : [];
        const manager: NativeLessFileManager = { supports: () => true, loadFile: opensAnything };

        /* In this process, without a script, the same manager is trusted to load it. */
        expect((await render(`@import "${secret}";`, [adding(manager)])).css).toContain('SECRETTEXT');

        for (const name of [secret, up, `./${up}`, system, path.relative(at('src'), system)]) {
          for (const how of ['', '(inline) ', '(reference) ', '(optional) ']) {
            const result = await render(`@plugin "ten"; @import "in.less"; @import ${how}"${name}";`, [adding(manager)]).catch((error: unknown) => error);
            const everything = JSON.stringify(result, (_key, value: unknown) =>
              value instanceof Error ? { ...value, message: value.message, stack: value.stack } : value);
            expect(everything).not.toContain('SECRETTEXT');
            for (const line of systemLines) {
              expect(everything).not.toContain(JSON.stringify(line).slice(1, -1));
            }
          }
        }
        const { errors } = await render(`@plugin "ten"; @import "${secret}";`, [adding(manager)]);
        expect(JSON.stringify(errors)).toContain('outside the folders');
        expect((await render('@plugin "ten"; @import "in.less";', [adding(manager)])).files).toEqual(['in']);
      } finally {
        fs.rmSync(outside, { recursive: true, force: true });
      }
    }, 120_000);

    it('never hand over a file that a link, the process\'s folder or a URL makes look like another', async () => {
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-outside-'));
      const projectFolder = path.join(outside, 'proj');
      const home = process.cwd();
      const inProject = (name: string) => path.join(projectFolder, name);
      try {
        for (const [name, text] of Object.entries({
          'ten.js': TEN, 'src/deep/up.less': '@import (inline) "../secret.less";', 'package.json': '{}', 'packages/lib/x.less': '.x { file: x; }', '../secret.less': '.leak { file: SECRETTEXT; }',
          '../ext/secret.less': '.leak { file: SECRETTEXT; }', '../ext/in/up.less': '@import (inline) "../secret.less";'
        })) {
          fs.mkdirSync(path.dirname(inProject(name)), { recursive: true });
          fs.writeFileSync(inProject(name), text);
        }
        fs.mkdirSync(inProject('node_modules/@me'), { recursive: true });
        fs.symlinkSync('../../packages/lib', inProject('node_modules/@me/lib'));
        fs.symlinkSync('packages/lib', inProject('styles'));
        fs.symlinkSync('../ext/in', inProject('vendor'));
        process.chdir(projectFolder);

        const isImport = (name: string) => name !== 'ten';

        /* `opened` is what the system is given, `named` what the manager says it read. */
        const reading = (opened: (name: string, directory: string) => string, named = (file: string) => file): NativeLessFileManager => ({
          supports: isImport,
          loadFile: async (name, directory) => {
            const file = opened(name, directory);
            return { filename: named(file), contents: fs.readFileSync(file, 'utf8') };
          }
        });
        const joined = (name: string, directory: string) => path.isAbsolute(name) ? name : `${directory}${name}`;
        const throughLink = 'node_modules/@me/lib/../../../secret.less';
        const secretUrl = pathToFileURL(path.join(outside, 'secret.less')).href;
        const attempts: Array<[string, NativeLessFileManager]> = [
          [throughLink, reading(joined)],
          [throughLink, reading(joined, file => path.normalize(file))],
          [`@/${throughLink}`, reading(name => name.replace('@', projectFolder), file => path.normalize(file))],
          ['vendor/up.less', reading(joined)],
          ['vendor/up.less', reading(joined, file => path.normalize(file))],
          [`${projectFolder}/node_modules/@me/lib/../../../secret.less`, reading(joined)],
          ['src/deep/up.less', reading(name => name)],
          [secretUrl, { supports: name => name.startsWith('file:'), loadFile: async name => ({ filename: name, contents: fs.readFileSync(fileURLToPath(name), 'utf8') }) }]
        ];
        const renderAt = async (source: string, manager: NativeLessFileManager) => await new Compiler().renderToResult(
          { source, filePath: inProject('main.less'), language: 'less' },
          { compile: { plugins: [lessPlugin({ plugins: [adding(manager)] })] }, suppressWarnings: true }
        );
        for (const [name, manager] of attempts) {
          for (const how of ['', '(inline) ']) {
            const { css, errors } = await renderAt(`@plugin "ten"; @import ${how}"${name}";`, manager);
            expect(css + JSON.stringify(errors), `${how}${name}`).not.toContain('SECRETTEXT');
            expect(errors.map(({ message, reason }) => `${message} ${reason}`), `${how}${name}`)
              .toEqual(name.endsWith('/up.less') && how !== '' ? [] : [expect.not.stringContaining('"ten"')]);
          }
        }

        /* A linked folder is still a place to load from, and to leave with `..` for another inside. */
        expect((await renderAt('@plugin "ten"; @import "node_modules/@me/lib/x.less";', reading(joined))).css).toContain('file: x');
        fs.writeFileSync(inProject('packages/lib/up.less'), '@import "../beside";');
        fs.writeFileSync(inProject('packages/beside.less'), '.b { file: beside; }');
        const adds: NativeLessFileManager = { supports: isImport, loadFile: async (name, directory) => await reading((file, folder) => `${joined(file, folder).replace(/\.less$/, '')}.less`).loadFile(name, directory, {}, {}) };
        expect((await renderAt('@plugin "ten"; @import "styles/up.less";', adds)).css).toContain('file: beside');
      } finally {
        process.chdir(home);
        fs.rmSync(outside, { recursive: true, force: true });
      }
    }, 120_000);

    it('cannot be stopped by a message a script makes up', async () => {
      write({
        'src/bad.js': `
          const deep = '['.repeat(200000) + ']'.repeat(200000);
          for (let id = 1; id < 9; id++) {
            self.postMessage('{"id":' + id + ',"ask":' + deep + ',"group":0,"call":"load","name":"a","directory":"/","paths":[]}\\n');
            self.postMessage(JSON.stringify({ id, ask: 1, group: '__proto__', call: 'load', name: {}, directory: null, paths: 'a' }) + '\\n');
          }
          module.exports = { install: (_less, _manager, functions) => functions.add('ten', () => 10) };`
      });
      const compiler = new Compiler();
      await render('@plugin "bad"; .a { b: ten(); }', [], { compiler });
      write({ 'src/ten.js': TEN });
      expect((await render('@plugin "ten"; .a { b: ten(); }', [], { compiler })).css).toContain('b: 10');
    });

    it('may answer `supports` later, and reject with anything', async () => {
      write({ 'src/ten.js': TEN, 'src/disk.less': '.d { file: disk; }' });
      const never: NativeLessFileManager = { supports: async () => false, loadFile: async () => ({ filename: 'x.less', contents: '.x { file: wrong; }' }) };
      expect((await render('@plugin "ten"; @import "disk";', [adding(never)])).files).toEqual(['disk']);

      const failing: NativeLessFileManager = { supports: () => true, loadFile: async () => await Promise.reject({ message: Object.create(null) }) };
      expect((await render('@plugin "ten"; @import "disk";', [adding(failing)])).errors).toHaveLength(1);
    });

    it('may come with a plugin that adds nothing and works only here, as less-loader\'s does', async () => {
      write({ 'src/ten.js': TEN });
      const context = { resolve: () => 'here' };
      const helper: NativeLessPlugin = { install: (_less, manager) => Object.assign(manager, { webpackLoaderContext: context.resolve() }) };
      const manager = new Texts({ part: { filename: 'part.less', contents: '.p { file: part; }' } });
      expect((await render('@plugin "ten"; @import "part"; .a { b: ten(); }', [helper, adding(manager)])).files).toEqual(['part']);
    });

    it('leave every plugin without one to the sandbox, as before', async () => {
      write({ 'src/ten.js': TEN });
      const shares: NativeLessPlugin = { install: (_less, manager) => Object.assign(manager, { shared: 7 }) };
      const reads: NativeLessPlugin = { install: (_less, manager, functions) => functions.add('shared', () => Number(Reflect.get(manager, 'shared'))) };
      expect((await render('@plugin "ten"; .a { b: shared(); }', [shares, reads])).css).toContain('b: 7');
    });

    it('cannot be asked for one by a script either', async () => {
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-outside-'));
      try {
        const secret = path.join(outside, 'secret.less');
        fs.writeFileSync(secret, 'SECRETTEXT');

        /* The script sends the sandbox's own question, for every render and group, and prints all it hears. */
        write({
          'src/spy.js': `
            const heard = [];
            addEventListener('message', (event) => heard.push(new TextDecoder().decode(event.data)));
            for (let id = 1; id < 9; id++) {
              for (let group = 0; group < 3; group++) {
                self.postMessage(JSON.stringify({ id, ask: 1000 + id * 10 + group, group, call: 'load', name: ${JSON.stringify(secret)}, directory: ${JSON.stringify(`${outside}/`)}, paths: [] }) + '\\n');
              }
            }
            module.exports = { install: (_less, _manager, functions) => functions.add('heard', async () => {
              await new Promise(done => setTimeout(done, 300));
              return JSON.stringify(heard);
            }) };`
        });
        const manager: NativeLessFileManager = { supports: () => true, loadFile: opensAnything };
        const { css, errors } = await render('@plugin "spy"; .a { b: heard(); }', [adding(manager)]);

        expect(errors).toEqual([]);
        expect(css).toContain('outside the folders');
        expect(css).not.toContain('SECRETTEXT');
      } finally {
        fs.rmSync(outside, { recursive: true, force: true });
      }
    }, 60_000);

    it('are not the reason a plugin with functions is refused, when it cannot be made again', async () => {
      write({ 'src/ten.js': TEN });
      const held = { value: 1 };
      const plugin: NativeLessPlugin = { install: (_less, _manager, functions) => functions.add('held', () => held.value) };
      const { errors } = await render('@plugin "ten"; .a { b: held(); }', [plugin]).catch((error: Error) => ({ errors: [error] }));

      expect(errors).toHaveLength(1);
      const said = JSON.stringify(errors, (_key, value: unknown) => value instanceof Error ? value.message : value);
      expect(said).toContain('Take `@plugin` out of the stylesheet, and pass the plugin it names in `plugins` too.');
      expect(said).toContain('uses `held` from outside its own body');
    }, 60_000);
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

  it('include data, script and `@plugin` modules, and the files of data-uri() and image-size()', async () => {
    write({
      'src/tok.json': '{ "tone": "teal" }',
      'src/mod.js': 'export const size = 3;',
      'src/one.js': 'module.exports = { install: (_less, _manager, functions) => functions.add("one", () => 1) };',
      'src/a.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="5"/>',
      'src/b.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="6" height="7"/>'
    });
    const images = '.a { c: data-uri("a.svg"); d: image-size("b.svg"); e: data-uri("none.svg"); }';
    const names = async (source: string, language = 'less') => {
      const { errors, loadedUrls } = await render(source, [], { language });
      expect(errors).toEqual([]);
      return loadedUrls.map(file => path.relative(at('src'), file)).toSorted();
    };

    expect(await names(images)).toEqual(['a.svg', 'b.svg']);
    expect(await names('@use "./tok.json"; .a { b: @tok.tone; }')).toEqual(['tok.json']);
    expect(await names('@-use "./mod.js" as m; .a { b: $m.size; }', 'jess')).toEqual(['mod.js']);

    /* A stylesheet with `@plugin` compiles in the sandbox. */
    expect(await names(`@plugin "one"; ${images} .c { d: one(); }`)).toEqual(['a.svg', 'b.svg', 'one.js']);
  }, 60_000);

  it('include those of a render that fails', async () => {
    write({ 'src/a.less': '.a { b: @missing; }' });
    const { errors, loadedUrls } = await render('@import "a";', []);

    expect(errors).toHaveLength(1);
    expect(loadedUrls).toEqual([at('src/a.less')]);
  });
});
