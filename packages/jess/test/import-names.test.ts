/**
 * Which files an import name finds, per language: the names each language tries,
 * the order of the folders, and installed packages. A name a language does not
 * try stays missing (owner 2026-12-24: "Less doesn't resolve names like that",
 * of partials and index files).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Compiler as BareCompiler } from '@jesscss/compiler';
import lessPlugin from '@jesscss/plugin-less';
import { Compiler } from '../src/index.js';

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-import-names-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const write = (name: string, text: string) => {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

/** Imports `name` from `src/main.<language>`, with `first` then `second` as load paths, and lists the files it placed. */
async function found(language: 'less' | 'scss', name: string, files: readonly string[], statement = '@import'): Promise<string[]> {
  for (const file of files) {
    /* Each file writes one rule naming itself. */
    write(file, file.endsWith('.json') ? '{ "main": "main.less" }' : `.hit { file: "${file}"; }\n`);
  }
  write(`src/main.${language}`, `${statement} "${name}";\n`);
  const compiler = new Compiler({ compile: { searchPaths: [path.join(root, 'first'), path.join(root, 'second')] } });
  try {
    const { css, errors } = await compiler.renderToResult(path.join(root, `src/main.${language}`), { suppressWarnings: true });
    return [...errors.map(error => String(error.code)), ...Array.from(css.matchAll(/file: "(.*?)"/g), match => match[1]!)];
  } finally {
    compiler.dispose();
  }
}

describe('Less import names', () => {
  it.each<[string, string, string[], string]>([
    ['foo as foo.less', 'foo', ['src/foo.less'], 'src/foo.less'],
    ['foo.less as written', 'foo.less', ['src/foo.less', 'src/foo.less.less'], 'src/foo.less'],
    ['another extension as written, before .less is added', 'foo.txt', ['src/foo.txt', 'src/foo.txt.less'], 'src/foo.txt'],
    ['another extension with .less added', 'foo.txt', ['src/foo.txt.less'], 'src/foo.txt.less'],
    ['a dotted name with .less added', 'foo.v2', ['src/foo.v2.less'], 'src/foo.v2.less'],
    ['a name in a folder', 'parts/foo', ['src/parts/foo.less'], 'src/parts/foo.less'],
    ['the importing folder before a load path', 'foo', ['src/foo.less', 'first/foo.less'], 'src/foo.less'],
    ['a load path past a folder of the same name', 'foo', ['src/foo/index.less', 'first/foo.less'], 'first/foo.less'],
    ['the load paths in order', 'foo', ['first/foo.less', 'second/foo.less'], 'first/foo.less'],
    ['the last load path', 'foo', ['second/foo.less'], 'second/foo.less'],
    ['a load path before a package', 'pkg/foo', ['second/pkg/foo.less', 'node_modules/pkg/foo.less'], 'second/pkg/foo.less'],
    ['a file in a package', 'pkg/foo', ['node_modules/pkg/foo.less'], 'node_modules/pkg/foo.less'],
    ['a dotted name in a package before a script Node would add', 'pkg/foo.v2', ['node_modules/pkg/foo.v2.js', 'node_modules/pkg/foo.v2.less'], 'node_modules/pkg/foo.v2.less'],
    ['the main file of a package', 'pkg', ['node_modules/pkg/package.json', 'node_modules/pkg/main.less'], 'node_modules/pkg/main.less']
  ])('finds %s', async (_what, name, files, expected) => {
    expect(await found('less', name, files)).toEqual([expected]);
  });

  it.each([
    ['a partial', 'src/_foo.less'],
    ['a folder index', 'src/foo/index.less'],
    ['a partial in a load path', 'first/_foo.less'],
    ['another language', 'src/foo.scss']
  ])('does not find %s', async (_what, file) => {
    expect(await found('less', 'foo', [file])).toEqual(['import/not-found']);
  });

  it('reads a CSS or Sass file as Less when no other language is installed', async () => {
    write('src/a.css', '.a { b: c; }');
    write('src/b.scss', '.b { c: d; }');
    write('src/main.less', '@compose "a.css";\n@import "b.scss";');
    const { css, errors } = await new BareCompiler({}).renderToResult(path.join(root, 'src/main.less'), { compile: { plugins: [lessPlugin()] }, suppressWarnings: true });
    expect(errors).toEqual([]);
    expect(css.replace(/\s+/g, ' ')).toBe('.a { b: c; } .b { c: d; } ');
  });

  it('says that a package whose main file is a script is not a stylesheet', async () => {
    write('node_modules/pkg/package.json', '{ "main": "main.js" }');
    write('node_modules/pkg/main.js', 'module.exports = {};');
    write('src/main.less', '@import "pkg";');
    const { errors } = await new Compiler().renderToResult(path.join(root, 'src/main.less'), { suppressWarnings: true });
    expect(errors.map(error => error.reason)).toEqual([expect.stringContaining('No plugin found for extension ".js"')]);
  });
});

describe('SCSS import names', () => {
  const NAMES = ['foo.scss', '_foo.scss', 'foo.css', '_foo.css', 'foo/index.scss', 'foo/_index.scss', 'foo/index.css', 'foo/_index.css'];

  it.each(['src', 'first', 'second'].flatMap(folder => NAMES.map((name, index): [string, string[]] =>
    [`${folder}/${name}`, NAMES.slice(index).map(rest => `${folder}/${rest}`)])))('finds %s before the names after it', async (expected, files) => {
    expect(await found('scss', 'foo', files)).toEqual([expected]);
  });

  it('finds the partial of a name written with its extension', async () => {
    expect(await found('scss', 'foo.scss', ['src/_foo.scss'])).toEqual(['src/_foo.scss']);
  });

  it('tries every name in the importing folder before a load path', async () => {
    expect(await found('scss', 'foo', ['src/foo/_index.scss', 'first/foo.scss'])).toEqual(['src/foo/_index.scss']);
    expect(await found('scss', 'bar', ['first/bar/_index.scss', 'second/bar.scss'])).toEqual(['first/bar/_index.scss']);
  });

  /* What dart-sass 1.101.7 finds for each. */
  it.each<[string, string, string, string[], string]>([
    ['a dotted name with .scss added', '@use', 'foo.v2', ['src/foo.v2', 'src/foo.v2.scss'], 'src/foo.v2.scss'],
    ['the partial of a dotted name', '@forward', 'foo.v2', ['src/_foo.v2.scss'], 'src/_foo.v2.scss'],
    ['the index of a dotted folder', '@use', 'foo.v2', ['src/foo.v2/_index.scss'], 'src/foo.v2/_index.scss'],
    ['the partial of a .css name', '@use', 'foo.css', ['src/_foo.css'], 'src/_foo.css']
  ])('finds %s', async (_what, statement, name, files, expected) => {
    expect(await found('scss', name, files, statement)).toEqual([expected]);
  });

  /* Owner 2026-12-27, on import-only files: "let's not put it in Sass+". */
  it('does not prefer an import-only file', async () => {
    expect(await found('scss', 'foo', ['src/foo.scss', 'src/foo.import.scss'])).toEqual(['src/foo.scss']);
  });

  it('configures a variable of a file the module imports', async () => {
    write('src/_variables.scss', '$primary: blue !default;');
    write('src/_theme.scss', '@import "variables"; .btn { color: $primary; }');
    write('src/main.scss', '@use "theme" with ($primary: red); .a { color: theme.$primary; }');
    const { css, errors } = await new Compiler().renderToResult(path.join(root, 'src/main.scss'), { suppressWarnings: true });
    expect(errors).toEqual([]);
    expect(css.replace(/\s+/g, ' ')).toBe('.btn { color: red; } .a { color: red; } ');
  });

  it('refuses to configure a variable the module does not have', async () => {
    write('src/_theme.scss', '$primary: blue !default;');
    write('src/main.scss', '@use "theme" with ($other: red);');
    const { errors } = await new Compiler().renderToResult(path.join(root, 'src/main.scss'), { suppressWarnings: true });
    expect(errors.map(error => error.code)).toEqual(['eval/module-config-rejected']);
  });

  it('does not find a Less file', async () => {
    expect(await found('scss', 'foo', ['src/foo.less'])).toEqual(['import/not-found']);
  });
});
