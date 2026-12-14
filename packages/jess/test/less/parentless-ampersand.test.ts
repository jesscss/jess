/**
 * A parentless `&` at the document root (ledger O9, owner 2026-12-14).
 *
 * - A lone `& { … }` is the documented Less way to scope variables. It is kept as
 *   written and reports nothing (owner: "just plain & {} in .less is not an error
 *   nor diagnostic error").
 * - A `&` combined with other content is dropped (`& .x` writes `.x`, O9) and warns
 *   `selector/parentless-ampersand` at each `&` (owner: "parentless & + & or &
 *   plus anything seems weird and probably unintentional").
 * - When only combinators are left (`& + &`), the selector is an error, never a
 *   bare `+ { … }` (owner: "make it a diagnostics error at least").
 *
 * Both writers behave the same. `.jess` has no ruling for its form yet, so its
 * output and diagnostics stay as they were.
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

const combinatorsOnly = (selector: string, line: number, column: number) => ({
  code: 'selector/parentless-ampersand-combinators',
  message: 'Parentless ampersand leaves only combinators',
  reason: `Selector "${selector}" uses "&" without an available parent selector, and without it only combinators are left.`,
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
    ['& ~ &', '.a { color: red; }\n  & ~ & { color: blue; }', 2, 3]
  ])('reports `%s`, which leaves only a combinator, as an error at its first `&`', async (selector, source, line, column) => {
    const result = await compile(source, collapseNesting);
    expect(diagnostics(result)).toEqual({ errors: [combinatorsOnly(selector, line, column)], warnings: [] });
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

  it('keeps the private-scope idiom `& { @x: 1; … }` silently, without leaking `@x`', async () => {
    const scoped = await compile('& { @x: 1; .a { c: @x; } }', collapseNesting);
    expect(scoped.css).toBe(collapseNesting ? '.a {\n  c: 1;\n}\n' : '& {\n  .a {\n    c: 1;\n  }\n}\n');
    expect(diagnostics(scoped)).toEqual({ errors: [], warnings: [] });

    const leaked = await compile('& { @x: 1; .a { c: @x; } } .b { c: @x; }', collapseNesting);
    expect(leaked.errors).toEqual([expect.objectContaining({ code: 'resolve/name-not-found', line: 1, column: 36 })]);
    expect(leaked.warnings).toEqual([]);
  });
});

describe('a lone root `&`', () => {
  it('is kept as written in nested output, with no diagnostic', async () => {
    const result = await compile('& { color: red; }', false);
    expect(result.css).toBe('& {\n  color: red;\n}\n');
    expect(diagnostics(result)).toEqual({ errors: [], warnings: [] });
  });
});

describe('a parentless root `&` in .jess (no ruling yet)', () => {
  it.each([
    ['& { color: red; }', false, '& {\n  color: red;\n}\n'],
    ['& + & { color: red; }', false, '+ {\n  color: red;\n}\n'],
    ['& + & { color: red; }', true, '+ {\n  color: red;\n}\n'],
    ['& .x { color: red; }', false, '.x {\n  color: red;\n}\n'],
    ['& .x { color: red; }', true, '.x {\n  color: red;\n}\n']
  ])('writes `%s` (collapseNesting: %s) as before, with no diagnostic', async (source, collapseNesting, css) => {
    const result = await compile(source, collapseNesting, '.jess');
    expect(result.css).toBe(css);
    expect(diagnostics(result)).toEqual({ errors: [], warnings: [] });
  });
});
