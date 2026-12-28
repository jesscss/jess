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
    ['the partial of a .css name', '@use', 'foo.css', ['src/_foo.css'], 'src/_foo.css'],
    ['an import-only file for @import', '@import', 'foo', ['src/foo.scss', 'src/foo.import.scss'], 'src/foo.import.scss'],
    ['an import-only partial for @import', '@import', 'foo', ['src/_foo.scss', 'src/_foo.import.scss'], 'src/_foo.import.scss'],
    ['an import-only index for @import', '@import', 'foo', ['src/foo/_index.scss', 'src/foo/_index.import.scss'], 'src/foo/_index.import.scss'],
    ['an import-only file for a name with its extension', '@import', 'foo.scss', ['src/foo.scss', 'src/foo.import.scss'], 'src/foo.import.scss'],
    ['no import-only file for @use', '@use', 'foo', ['src/foo.scss', 'src/foo.import.scss'], 'src/foo.scss'],
    ['no import-only file alone for @use', '@use', 'foo', ['src/foo.import.scss'], 'import/not-found']
  ])('finds %s', async (_what, statement, name, files, expected) => {
    expect(await found('scss', name, files, statement)).toEqual([expected]);
  });

  it('does not find a Less file', async () => {
    expect(await found('scss', 'foo', ['src/foo.less'])).toEqual(['import/not-found']);
  });
});
