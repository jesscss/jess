import { describe, expect, it } from 'vitest';
import { Compiler } from '../src/index.js';

async function render(source: string, extension = '.less', collapseNesting = false): Promise<string> {
  return String(await new Compiler({ output: { collapseNesting } }).renderString(source, { extension }));
}

describe('a `--name` is an identifier in an at-rule header (css-syntax-3 §4.3.11) in every dialect', () => {
  it.each(['.css', '.less', '.scss', '.jess'].flatMap(extension => [
    '@container --c (min-width: 1px)',
    '@container --c',
    '@keyframes --k',
    '@page :--x',
    '@page --p:--x',
    '@page --p'
  ].map(header => [extension, header] as const)))('%s: %s', async (extension, header) => {
    const body = header.startsWith('@page') ? 'a: b;' : 'from {\n    a: b;\n  }';
    const css = `${header} {\n  ${body}\n}\n`;
    expect(await render(css, extension)).toBe(css);
    expect(await render(css, extension, true)).toBe(css);
  });

  it.each(['.css', '.less', '.scss', '.jess'])('%s: calls a dashed function', async (extension) => {
    const css = 'a {\n  b: --c(1) --d;\n}\n';
    expect(await render(css, extension)).toBe(css);
  });

  it.each(['.css', '.less', '.scss', '.jess'])('%s: a `--name(` opens a query function, not a container name', async (extension) => {
    const css = '@container --c(a) {\n  from {\n    a: b;\n  }\n}\n';
    expect(await render(css, extension)).toBe(css);
  });
});

describe('`@custom-selector`', () => {
  it.each(['.css', '.less', '.scss', '.jess'])('%s: is kept', async (extension) => {
    const css = '@custom-selector :--foo h1 > .a, h2[a="b"];\n';
    expect(await render(css, extension)).toBe(css);
  });
});

describe('Less `@custom-selector`', () => {
  it.each([
    '@custom-selector :foo h1;',
    '@custom-selector :--foo h1, h2;',
    '@custom-selector :--foo h1 > .a, h2[a="b"];',
    '@CUSTOM-SELECTOR :--foo h1;'
  ])('is the at-rule when a gap precedes its colon: %s', async (source) => {
    expect(await render(source)).toBe(`${source}\n`);
    expect(await render(`.a { ${source} }`)).toBe(`.a {\n  ${source}\n}\n`);
    expect(await render(`.a { ${source} }`, '.less', true)).toContain(source);
  });

  it('interpolates, and rejects a bare `@name`, as any at-rule prelude does', async () => {
    expect(await render('@x: y; @custom-selector :--@{x} .@{x};')).toBe('@custom-selector :--y .y;\n');
    await expect(render('@x: y; @custom-selector :--a @x;')).rejects.toMatchObject({ code: 'parse/unsupported-bare-variable-interpolation' });
  });

  it('is kept with a block, and with no `;`', async () => {
    expect(await render('@custom-selector :--f h1 { a: b }')).toBe('@custom-selector :--f h1 {\n  a: b;\n}\n');
    expect(await render('.a { @custom-selector :--f h1 }')).toBe('.a {\n  @custom-selector :--f h1;\n}\n');
  });

  it('is a variable when the colon is glued to the name', async () => {
    expect(await render('@custom-selector: x; a { b: @custom-selector }')).toBe('a {\n  b: x;\n}\n');
  });

  it('leaves `@name :value;` a variable for every other name', async () => {
    expect(await render('@unknown-thing :foo h1; a { b: @unknown-thing }')).toBe('a {\n  b: foo h1;\n}\n');
  });
});

describe('Less `@{…}` glued to a media term', () => {
  it.each([
    ['@s: een;', 'scr@{s}', 'screen'],
    ['@s: creen;', 's@{s} and (min-width: 1px)', 'screen and (min-width: 1px)'],
    ['@s: een;', 'scr@{s}, print', 'screen, print'],
    ['@s: scr;', '@{s}een', 'screen'],
    ['@s: r; @t: ee;', 'sc@{s}@{t}n', 'screen'],
    ['@s: een;', 'not scr@{s}', 'not screen'],
    ['@s: screen;', 'a @{s}', 'a screen']
  ])('%s @media %s', async (vars, query, emitted) => {
    const rule = '{ .a { b: c } }';
    expect(await render(`${vars} @media ${query} ${rule}`)).toBe(`@media ${emitted} {\n  .a {\n    b: c;\n  }\n}\n`);
    expect(await render(`${vars} .q { @media ${query} ${rule} }`, '.less', true)).toBe(`@media ${emitted} {\n  .q .a {\n    b: c;\n  }\n}\n`);
    expect(await render(`${vars} @import "a.css" ${query};`)).toBe(`@import "a.css" ${emitted};\n`);
  });
});

describe('Less statements that once lost output or a location', () => {
  it('keeps any keyframe stop name, interpolated or not', async () => {
    expect(await render('@keyframes x { foo { a: b } }')).toBe('@keyframes x {\n  foo {\n    a: b;\n  }\n}\n');
    expect(await render('@s: from; @keyframes x { @{s} { a: b } }')).toBe('@keyframes x {\n  from {\n    a: b;\n  }\n}\n');
  });

  it.each([
    ['\n\n.x { v: @{nope}x; }', 3, 9],
    ['\n\n.@{nope} { a: b }', 3, 2],
    ['.a { v: "@{nope}"; }', 1, 10]
  ])('points at an undefined interpolation: %j', async (source, line, column) => {
    await expect(render(source)).rejects.toMatchObject({ code: 'resolve/name-not-found', line, column });
  });

  it.each([
    ['.a { b: 1; boolean(true) }', 12],
    ['@media screen { b: 1; boolean(true) }', 23]
  ])('reports a value that stands as a statement: %s', async (source, column) => {
    await expect(render(source)).rejects.toMatchObject({ code: 'eval/invalid-statement', line: 1, column });
  });

  it.each([
    '.x { a: selector(1px) { b: c; } }',
    '.x { a:hover selector(1px) { b: c; } }',
    '.x { a:b selector(1px), .c { d: e } }'
  ])('reports a rule whose prelude is not a selector: %s', async (source) => {
    await expect(render(source)).rejects.toMatchObject({
      code: 'parse/invalid-rule-prelude',
      message: expect.stringContaining('This rule\'s prelude is not a selector'),
      line: 1,
      column: 6
    });
  });
});
