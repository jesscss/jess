import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/**
 * A library is scoped by importing it in a rule: `.scope { @import "library"; }`. In
 * `& { … }` it is the library itself, so it is written as an import at the root is.
 * Every sheet here has the shape of one a real library ships: a list of imports whose
 * sheets call, read and extend each other's rules, in any order.
 */
const files = [
  /* Uses before what they name: the mixins and variables come from a later import. */
  ['late.less', '@import "late-uses"; @import "late-names";'],
  ['late-uses.less', '.nav { .left(); color: @brand; }'],
  ['late-names.less', '.left() { float: left; } @brand: red;'],
  ['deep.less', '@import "late"; .end { order: 9; }'],
  ['late-path.less', '@import "@{theme}"; @import "theme-name";'],
  ['theme-name.less', '@theme: "late-names"; .t { .left(); }'],

  /* Extends that all sit in sheets the library imports. */
  ['clearfix.less', '@import "cf-target"; @import "cf-uses";'],
  ['cf-target.less', '.cf { order: 1; &:after { clear: both; } }'],
  ['cf-uses.less', '.row { &:extend(.cf all); order: 2; }'],
  ['exact.less', '@import "exact-target"; @import "exact-uses";'],
  ['exact-target.less', '.btn { order: 1; .icon { order: 2; } }'],
  ['exact-uses.less', '.link:extend(.btn) {}'],
  ['exact-path.less', '@sheet: "exact-uses"; @import "exact-target"; @import "@{sheet}";'],

  /* Comments in rules, in mixins, and between them. */
  ['notes.less', '/* 1 */ .a { /* 2 */ order: 1; .b { /* 3 */ order: 2; } } .m() { /* 4 */ } .m(); .c { .m(); order: 3; } @media print { /* 5 */ .d { /* 6 */ order: 4; } }'],
  ['notes-use.less', '@import (reference) "notes"; .z:extend(.b all) {}'],

  /* Text and at-rules between rules. */
  ['text.less', '.a { order: 1; } @import (inline) "sub/plain.css"; @import "sub/inner"; .b { order: 2; }'],
  ['sub/plain.css', '.plain { order: 5; }'],
  ['sub/inner.less', '.in { .x { order: 3; } @import (inline) "own.css"; .y { order: 4; } }'],
  ['sub/own.css', '.own { order: 6; }'],
  ['hidden.less', '@import (reference) "hidden-rules"; .z:extend(.c all) {}'],
  ['hidden-rules.less', '@unknown a; .q { order: 1; } @media print { .c { order: 2; } @unknown b; }'],
  ['between.less', '.a { order: 1; } @import (reference) "cf-target"; .b { order: 2; &:extend(.cf all); }'],

  /* Hidden rules beside visible ones: a kit that takes its core by `(reference)`. */
  ['core.less', '.cf { &:after { clear: both; } } .btn { order: 9; }'],
  ['kit.less', '@import (reference) "core"; .btn { order: 1; } @import "cf-uses";'],
  ['kit-reversed.less', '.btn { order: 1; } @import (reference) "core"; @import "cf-uses";'],
  ['names.less', '@media print { .card { order: 9; &-title { order: 9; } } }'],
  ['kit-names.less', '@import (reference) "names"; .btn { order: 1; } @import "clearfix";'],
  ['tags.less', '@tag: html; @{tag} { order: 9; .in { order: 9; } } @{tag}, body { order: 9; } @list: ~".x, .y"; @{list} { order: 9; } .cf { order: 1; }'],
  ['button.less', '@tailwind utilities; .btn { order: 1; &:hover { order: 2; } } .btn.big { order: 3; } .other { order: 9; }'],
  ['broken.less', '.a { order: 1; } .b { color: ; ) }'],
  ['broken-inside.less', '@import "broken";']
] as const;

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'scoped-imports-'));
  await mkdir(path.join(dir, 'sub'));
  await Promise.all(files.map(([name, text]) => writeFile(path.join(dir, name), text)));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const render = async (source: string, collapseNesting: false | 'native'): Promise<string> => {
  const { css, errors } = await new Compiler({ output: { collapseNesting } })
    .renderToResult({ source, filePath: path.join(dir, 'entry.less'), language: 'less' }, { suppressWarnings: true });
  expect(errors).toEqual([]);
  return css.replace(/\s+/g, ' ').trim();
};

const libraries = ['late', 'deep', 'late-path', 'clearfix', 'exact', 'exact-path', 'notes', 'text', 'hidden', 'between'];

describe.each([false, 'native'] as const)('a library imported in a rule, collapseNesting: %s', (mode) => {
  it.each(libraries)('& { @import "%s"; } is written as at the root', async (name) => {
    const root = await render(`@import "${name}";`, mode);
    expect(root).not.toBe('');
    expect(await render(`& { @import "${name}"; }`, mode)).toBe(root);
    expect(await render(`@media all { & { @import "${name}"; } }`, mode)).toBe(await render(`@media all { @import "${name}"; }`, mode));
  });

  it.each([
    ['clearfix', '.my:extend(.cf all) {}'],
    ['exact', '.my:extend(.btn) {}'],
    ['notes', '.my:extend(.c) {}'],
    ['text', '.my:extend(.b) {}'],
    ['deep', '.my:extend(.nav) {}']
  ])('& { @import (reference) "%s"; } shows what %s reaches', async (name, extender) => {
    const root = await render(`@import (reference) "${name}"; ${extender}`, mode);
    expect(root).toContain('.my');
    expect(await render(`& { @import (reference) "${name}"; } ${extender}`, mode)).toBe(root);
  });

  it('a comment is hidden and shown with the rule it is in', async () => {
    const shown = await render('.scope { @import "notes-use"; }', mode);
    expect(shown.match(/\/\*.*?\*\//g)).toEqual(['/* 3 */']);
  });

  it('text imported by (inline, reference) is not written', async () => {
    expect(await render('.scope { a: 1; @import (inline, reference) "sub/plain.css"; b: 2; }', mode)).toBe('.scope { a: 1; b: 2; }');
  });

  it('a mixin no one calls may hold an import that is not there', async () => {
    expect(await render('.never() { @import "missing"; } .a { order: 1; }', mode)).toBe('.a { order: 1; }');
  });

  it('a mixin no one calls may import a sheet that does not parse', async () => {
    expect(await render('.never() { @import "broken-inside"; } .a { order: 1; } .b:extend(.a) {}', mode)).toBe('.a, .b { order: 1; }');
  });

  it.each(['broken', 'broken-inside'])('an error in "%s" is reported once', async (name) => {
    const { errors } = await new Compiler({ output: { collapseNesting: mode } })
      .renderToResult({ source: `.scope { @import "${name}"; } .a:extend(.b) {}`, filePath: path.join(dir, 'entry.less'), language: 'less' }, { suppressWarnings: true });
    expect(errors.map(error => path.basename(error.filePath!))).toEqual(['broken.less']);
  });

  it.each(['&', '.scope'])('%s { … } shows a hidden rule its own extender names', async (scope) => {
    const css = await render(`${scope} { @import (reference) "button"; .btn:extend(.btn all) {} }`, mode);
    const root = await render('@import (reference) "button"; .btn:extend(.btn all) {}', mode);
    expect(root).toBe('.btn { order: 1; } .btn:hover { order: 2; } .btn.big { order: 3; }');
    expect(css).toBe(scope === '&'
      ? root
      : mode
        ? '.scope .btn { order: 1; } .scope .btn:hover { order: 2; } .scope .btn.big { order: 3; }'
        : '.scope { .btn { order: 1; &:hover { order: 2; } } .btn.big { order: 3; } }');
    expect(await render('& { @import (reference) "button"; .btn:extend(.btn) {} }', mode)).toBe('.btn { order: 1; }');
  });

  it('a variable the scope sets after the import wins', async () => {
    expect(await render('.scope { @import "late"; @brand: blue; }', mode))
      .toBe(mode ? '.scope .nav { float: left; color: blue; }' : '.scope { .nav { float: left; color: blue; } }');
  });
});

describe('a library scoped to a class', () => {
  it.each([
    ['late', '.scope { .nav { float: left; color: red; } }', '.scope .nav { float: left; color: red; }'],
    [
      'clearfix',
      '.scope { .cf, .row { order: 1; &:after { clear: both; } } .row { order: 2; } }',
      '.scope :is(.cf, .row) { order: 1; } .scope :is(.cf, .row):after { clear: both; } .scope .row { order: 2; }'
    ],
    [
      'between',
      '.scope { .a { order: 1; } .b { order: 1; &:after { clear: both; } } .b { order: 2; } }',
      '.scope .a { order: 1; } .scope .b { order: 1; } .scope .b:after { clear: both; } .scope .b { order: 2; }'
    ],
    [
      'text',
      '.scope { .a { order: 1; } .plain { order: 5; } .in { .x { order: 3; } .own { order: 6; } .y { order: 4; } } .b { order: 2; } }',
      '.scope .a { order: 1; } .scope { .plain { order: 5; } } .scope .in .x { order: 3; } .scope .in { .own { order: 6; } } .scope .in .y { order: 4; } .scope .b { order: 2; }'
    ],
    [
      'kit',
      '.scope { .row { &:after { clear: both; } } .btn { order: 1; } .row { order: 2; } }',
      '.scope .row:after { clear: both; } .scope .btn { order: 1; } .scope .row { order: 2; }'
    ],
    [
      'kit-reversed',
      '.scope { .btn { order: 1; } .row { &:after { clear: both; } } .row { order: 2; } }',
      '.scope .btn { order: 1; } .scope .row:after { clear: both; } .scope .row { order: 2; }'
    ],
    [
      'kit-names',
      '.scope { .btn { order: 1; } .cf, .row { order: 1; &:after { clear: both; } } .row { order: 2; } }',
      '.scope .btn { order: 1; } .scope :is(.cf, .row) { order: 1; } .scope :is(.cf, .row):after { clear: both; } .scope .row { order: 2; }'
    ]
  ])('%s', async (name, nested, native) => {
    expect(await render(`.scope { @import "${name}"; }`, false)).toBe(nested);
    expect(await render(`.scope { @import "${name}"; }`, 'native')).toBe(native);
  });

  it('a hidden rule named by a variable stays hidden', async () => {
    const source = '.scope { @import (reference) "tags"; .my { &:extend(.cf all); } }';
    expect(await render(source, false)).toBe('.scope { .my { order: 1; } }');
    expect(await render(source, 'native')).toBe('.scope .my { order: 1; }');
  });

  it('an unknown at-rule beside the hidden rule an extender shows stays hidden', async () => {
    expect(await render('.scope { @import (reference) "button"; .my { &:extend(.other all); } }', false)).toBe('.scope { .my { order: 9; } }');
  });
});
