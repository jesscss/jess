/**
 * A parentless `&` at the document root (ledger O9, owner 2026-12-14).
 *
 * - A lone `& { … }` is the documented Less way to scope variables. It is kept as
 *   written and reports nothing (owner: "just plain & {} in .less is not an error
 *   nor diagnostic error").
 * - A `&` combined with other content is dropped (`& .x` writes `.x`, O9) and warns
 *   `selector/parentless-ampersand` at each `&` (owner: "parentless & + & or &
 *   plus anything seems weird and probably unintentional").
 * - When what is left is no selector (`&&`, `& &`) or has a combinator with
 *   nothing on one side (`& + &`, `& > .x`), the selector is an error, written as
 *   authored, never a root `+ { … }` or `> .x { … }` (owner: "make it a
 *   diagnostics error at least"; the `& > .x` and `&&` families are the
 *   orchestrator's rulings, 2026-12-14).
 * - A lone root `&` is a transparent scope: the rules in it are read exactly as
 *   root rules, with the same rewrite and diagnostics (orchestrator ruling,
 *   2026-12-14).
 * - The `&`s are found in the selector's structure, never its text: an escaped
 *   `\&` or a `&` in an attribute value is not one.
 *
 * Both writers behave the same. `.jess` has no ruling for its form yet, so its
 * diagnostics stay as they were; it shares the writer fixes (a lone `&` is never
 * an empty header, a dropped `&` leaves one space).
 */
import { describe, it, expect } from 'vitest';
import { Compiler } from '../../src/index.js';
import lessPlugin from '@jesscss/plugin-less';
import { lessCompatPlugin } from '@jesscss/plugin-less-compat';

const compile = (source: string, collapseNesting: boolean, extension = '.less') =>
  new Compiler({ output: { collapseNesting }, compile: { plugins: [lessPlugin(), lessCompatPlugin()] } })
    .renderToResult({ source, filePath: `/virtual/entry${extension}`, extension }, { suppressWarnings: true });

const diagnostics = (result: Awaited<ReturnType<typeof compile>>) => ({
  errors: result.errors.map(({ code, message, reason, fix, line, column }) => ({ code, message, reason, fix, line, column })),
  warnings: result.warnings.map(({ code, reason, line, column }) => ({ code, reason, line, column }))
});

const LEFT = {
  leading: ['a leading combinator', 'starts with a combinator'],
  empty: ['no selector', 'is empty'],
  trailing: ['a trailing combinator', 'ends with a combinator']
} as const;

const combinatorsOnly = (selector: string, line: number, column: number, left: keyof typeof LEFT = 'leading') => ({
  code: 'selector/parentless-ampersand-combinators',
  message: `Parentless ampersand leaves ${LEFT[left][0]}`,
  reason: `Selector "${selector}" uses "&" without an available parent selector, and without it the selector ${LEFT[left][1]}.`,
  fix: 'Move the selector under a real parent selector, or remove the stray "&".',
  line,
  column
});

const parentless = (selector: string, line: number, column: number) => ({
  code: 'selector/parentless-ampersand',
  reason: `Selector "${selector}" uses "&" without an available parent selector in this context.`,
  line,
  column
});

describe.each([false, true])('a parentless root `&` (collapseNesting: %s)', (collapseNesting) => {
  it.each([
    ['& + &', '.a { color: red; }\n& + & { color: blue; }', 2, 1],
    ['& > &', '& > & { color: blue; }', 1, 1],
    ['& ~ &', '.a { color: red; }\n  & ~ & { color: blue; }', 2, 3],
    ['& > .x', '& > .x { color: blue; }', 1, 1],
    ['& + .x', '& + .x { color: blue; }', 1, 1],
    ['& ~ .x', '.a { color: red; }\n& ~ .x { color: blue; }', 2, 1]
  ])('reports `%s`, which leaves a leading combinator, as an error at its first `&`', async (selector, source, line, column) => {
    const result = await compile(source, collapseNesting);
    expect(diagnostics(result)).toEqual({ errors: [combinatorsOnly(selector, line, column)], warnings: [] });
  });

  it.each([
    ['&&', 'empty', 1],
    ['& &', 'empty', 1],
    ['.x > &', 'trailing', 6]
  ] as const)('reports `%s`, which leaves %s, as an error at its first `&`', async (selector, left, column) => {
    const result = await compile(`${selector} { color: blue; }`, collapseNesting);
    expect(diagnostics(result)).toEqual({ errors: [combinatorsOnly(selector, 1, column, left)], warnings: [] });
  });

  it.each([
    ['.a\\& & { c: 1; }', '.a\\& {\n  c: 1;\n}\n', '.a\\& &', 6],
    ['[data-x="a&b"] & { c: 1; }', '[data-x="a&b"] {\n  c: 1;\n}\n', '[data-x="a&b"] &', 16],
    ['.x /* & */ & { c: 1; }', '.x {\n  c: 1;\n}\n', '.x /* & */ &', 12]
  ])('drops only the parent `&` of `%s`', async (source, css, selector, column) => {
    const result = await compile(source, collapseNesting);
    expect(result.css).toBe(css);
    expect(diagnostics(result)).toEqual({ errors: [], warnings: [parentless(selector, 1, column)] });
  });

  describe('inside a lone root `&`, rules are read as root rules', () => {
    it('reports `& { & + & { … } }` as the error', async () => {
      const result = await compile('& { & + & { c: 1; } }', collapseNesting);
      expect(diagnostics(result)).toEqual({ errors: [combinatorsOnly('& + &', 1, 5)], warnings: [] });
    });

    it('drops the `&` of `& { & .x { … } }` and warns at it', async () => {
      const result = await compile('& { & .x { c: 1; } }', collapseNesting);
      expect(result.css).toBe(collapseNesting ? '.x {\n  c: 1;\n}\n' : '& {\n  .x {\n    c: 1;\n  }\n}\n');
      expect(diagnostics(result)).toEqual({ errors: [], warnings: [parentless('& .x', 1, 5)] });
    });

    it('drops the `&` of a mixin rule called in `& { … }` and warns at it', async () => {
      const result = await compile('.m() { & .x { c: 1; } }\n& { .m(); }', collapseNesting);
      expect(result.css).toBe(collapseNesting ? '.x {\n  c: 1;\n}\n' : '& {\n  .x {\n    c: 1;\n  }\n}\n');
      expect(diagnostics(result)).toEqual({ errors: [], warnings: [parentless('& .x', 1, 8)] });
    });
  });

  it('keeps a `&` an interpolation wrote as a selector for the rules in it', async () => {
    const result = await compile('@sel: ~"&";\n@{sel} { c: 1; .a { d: 2; } }', collapseNesting);
    expect(result.css).toBe(collapseNesting
      ? '& {\n  c: 1;\n}\n& .a {\n  d: 2;\n}\n'
      : '& {\n  c: 1;\n  .a {\n    d: 2;\n  }\n}\n');
    expect(diagnostics(result)).toEqual({ errors: [], warnings: [] });
  });

  it('writes the `&` branch of `&, .y` as `&`', async () => {
    const result = await compile('&, .y { c: 1; }', collapseNesting);
    expect(result.css).toBe('&,\n.y {\n  c: 1;\n}\n');
  });

  it('drops the `&` of `& .x` and warns at it', async () => {
    const result = await compile('.a { color: red; }\n& .x { color: blue; }', collapseNesting);
    expect(result.css).toBe('.a {\n  color: red;\n}\n.x {\n  color: blue;\n}\n');
    expect(diagnostics(result)).toEqual({ errors: [], warnings: [parentless('& .x', 2, 1)] });
  });

  it('warns at each `&` a selector drops', async () => {
    const result = await compile('.x &-y & { color: blue; }', collapseNesting);
    expect(diagnostics(result)).toEqual({
      errors: [],
      warnings: [parentless('.x &-y &', 1, 4), parentless('.x &-y &', 1, 8)]
    });
  });

  it('leaves one space where a dropped `&` stood', async () => {
    const result = await compile('.x & .z & { color: blue; }', collapseNesting);
    expect(result.css).toBe('.x .z {\n  color: blue;\n}\n');
    expect(diagnostics(result).warnings).toEqual([parentless('.x & .z &', 1, 4), parentless('.x & .z &', 1, 9)]);
  });

  it('writes a lone `&` as `&` for its own declarations, its nested rules composing at the root', async () => {
    const result = await compile('& { color: red; .a { c: 1; } }', collapseNesting);
    expect(result.css).toBe(collapseNesting
      ? '& {\n  color: red;\n}\n.a {\n  c: 1;\n}\n'
      : '& {\n  color: red;\n  .a {\n    c: 1;\n  }\n}\n');
    expect(diagnostics(result)).toEqual({ errors: [], warnings: [] });
  });

  it('keeps the private-scope idiom `& { @x: 1; … }` silently, without leaking `@x`', async () => {
    const scoped = await compile('& { @x: 1; .a { c: @x; } }', collapseNesting);
    expect(scoped.css).toBe(collapseNesting ? '.a {\n  c: 1;\n}\n' : '& {\n  .a {\n    c: 1;\n  }\n}\n');
    expect(diagnostics(scoped)).toEqual({ errors: [], warnings: [] });

    const leaked = await compile('& { @x: 1; .a { c: @x; } } .b { c: @x; }', collapseNesting);
    expect(leaked.errors).toEqual([expect.objectContaining({ code: 'resolve/name-not-found', line: 1, column: 36 })]);
    expect(leaked.warnings).toEqual([]);
  });
});

describe.each(['.less', '.jess'])('a lone root `&` in %s', (extension) => {
  it.each([false, true])('is kept as written (collapseNesting: %s), never an empty header, with no diagnostic', async (collapseNesting) => {
    const result = await compile('& { color: red; }', collapseNesting, extension);
    expect(result.css).toBe('& {\n  color: red;\n}\n');
    expect(diagnostics(result)).toEqual({ errors: [], warnings: [] });
  });
});

describe('a parentless root `&` in .jess (no ruling yet)', () => {
  it.each([
    ['& { color: red; }', false, '& {\n  color: red;\n}\n'],
    ['& .x { color: red; }', false, '.x {\n  color: red;\n}\n'],
    ['& .x { color: red; }', true, '.x {\n  color: red;\n}\n'],
    ['.x & .z & { color: red; }', true, '.x .z {\n  color: red;\n}\n']
  ])('writes `%s` (collapseNesting: %s) with no diagnostic', async (source, collapseNesting, css) => {
    const result = await compile(source, collapseNesting, '.jess');
    expect(result.css).toBe(css);
    expect(diagnostics(result)).toEqual({ errors: [], warnings: [] });
  });

  /* The `.jess` form of a `&` that leaves no selector (`& + &`, `& > .x`) is OPEN (owner: "&() or something"), so no output is pinned for it. */
  it.todo('writes `& + &` and `& > .x` in the form the owner rules for .jess');
});
