/**
 * import-media-query.test.ts — the conditions of a compile-time `@import`
 * (`layer`, `supports()`, a media query) desugar to blocks around the loaded
 * document (ledger A10). `@-import` still rejects them at parse time.
 *
 * A postlude also remains valid on a plain CSS `@import`, where it stays in the
 * at-rule prelude and is emitted verbatim.
 */
import { describe, it, expect } from 'vitest';
import * as path from 'path';
import { Compiler } from '../../src/index.js';
import lessPlugin from '@jesscss/plugin-less';

const fixtures = path.join(__dirname, 'fixtures', 'import-media-query');

const mkCompiler = () =>
  new Compiler({
    output: { collapseNesting: true },
    compile: { plugins: [lessPlugin()] }
  });

describe('a media query on a compile-time @import wraps the loaded document in @media', () => {
  it('loads the file and wraps its rules in one @media <full query> block', async () => {
    const result = await mkCompiler().renderToResult(path.join(fixtures, 'main.less'));

    expect(result.errors).toHaveLength(0);

    /*
     * The loaded rules indent inside the @media wrapper exactly like an authored
     * `@media { body {…} }` body (owner 2026-09-02).
     */
    expect(result.css.trim()).toBe(
      [
        '@media screen and (max-width: 600px) {',
        '  body {',
        '    width: 100%;',
        '  }',
        '}'
      ].join('\n')
    );
  });

  it('splices a compile-time (inline) import inside the @media wrapper', async () => {
    const result = await mkCompiler().renderToResult(path.join(fixtures, 'inline-main.less'));

    expect(result.errors).toHaveLength(0);

    /*
     * `(inline)` bytes are spliced verbatim (never re-parsed) but indented to the
     * wrapper's body depth, so the raw file's own trailing newline lands inside
     * the wrapper (owner 2026-09-02).
     */
    expect(result.css.trim()).toBe(
      [
        '@media (min-width: 600px) {',
        '  .raw { color: red; }',
        '',
        '}'
      ].join('\n')
    );
  });

  const render = async (source: string, output = {}) => {
    const result = await new Compiler({ output, compile: { plugins: [lessPlugin()] } }).renderToResult({
      source, extension: '.less', filePath: path.join(fixtures, 'entry.less')
    });
    return result.errors[0]?.code ?? result.css;
  };
  const compressed = (source: string) => render(source, { compress: true });

  it.each([
    ['supports(display: grid)', '@supports(display:grid){body{width:100%}}'],
    ['supports(not (display: grid))', '@supports(not (display:grid)){body{width:100%}}'],
    ['layer', '@layer{body{width:100%}}'],
    ['layer(base.reset)', '@layer base.reset{body{width:100%}}'],
    ['layer(base) screen, print', '@media screen,print{@layer base{body{width:100%}}}'],
    ['supports(--a: { b: c })', '@supports(--a:{ b:c }){body{width:100%}}'],
    ['layer(base) supports(display: grid) screen', '@media screen{@supports(display:grid){@layer base{body{width:100%}}}}'],
    ['layer(@{n}) supports(@{p}: grid) @{q}', '@media screen{@supports(display: grid){@layer base{body{width:100%}}}}']
  ])('puts the loaded sheet inside the blocks %s stands for', async (conditions, css) => {
    expect((await compressed(`@n: base; @p: display; @q: screen; @import "imported" ${conditions};`)).trim()).toBe(css);
  });

  it('reads a condition in a file', async () => {
    const result = await mkCompiler().renderToResult(path.join(fixtures, 'supports-main.less'));

    expect(result.errors).toHaveLength(0);
    expect(result.css.trim()).toBe('@supports (display: grid) {\n  body {\n    width: 100%;\n  }\n}');
  });

  it('leaves the sheet\'s variables and mixins visible outside the layer', async () => {
    expect(await compressed('@import "members" layer(x); .a { color: @c; .m(); }')).toBe('.a{color:red;margin:0}');
  });

  it('takes a layer on an inline import, and writes nothing for a reference', async () => {
    expect((await compressed('@import (inline) "raw.txt" layer(x);')).replace(/\s+/g, ' ')).toContain('@layer x{.raw { color: red; }');
    expect(await compressed('@import (reference) "imported" layer(x);')).toBe('');
  });

  it('keeps every condition, and the comments between them, on an import that stays CSS', async () => {
    const conditions = 'layer(x) /* c */ supports(display:grid)\n  screen';
    expect(await render(`@import "a.css" ${conditions};`)).toBe(`@import "a.css" ${conditions};\n`);
    expect(await render('@import "https://a.test/b" layer(x) supports(display: grid) screen;'))
      .toBe('@import "https://a.test/b" layer(x) supports(display: grid) screen;\n');
    expect(await render('@import "https://a.test/b" layer;')).toBe('@import "https://a.test/b" layer;\n');
  });

  it.each(['screen layer(x)', 'screen layer', 'supports(a: b) layer', 'layer(x) layer(y)', 'screen, print supports(a: b)', 'screen, layer(x)', 'screen, layer', 'screen, supports(a: b)', 'supports()', '[min-width: 600px]'])('rejects %s, which is no layer, supports() and media query in that order', async (conditions) => {
    expect(await render(`@import "imported" ${conditions};`)).toBe('parse/import-postlude-on-compile-time-import');
  });

  /* A postlude on a plain CSS `@import` is still valid, and still emitted. */
  it('keeps a media query on a CSS @import in the at-rule prelude', async () => {
    const result = await mkCompiler().renderToResult(path.join(fixtures, 'css-postlude.less'));

    expect(result.errors).toHaveLength(0);
    expect(result.css.trim()).toBe('@import "linked.css" screen and (max-width: 600px);');
  });

  it.each([
    ['without a path rewrite', lessPlugin(), 'theme.css'],
    ['while rewriting the typed target', lessPlugin({ rootpath: 'root/' }), 'root/theme.css']
  ])('keeps root-hoisted import trivia %s', async (_name, plugin, target) => {
    const source = [
      '.before { a: b; }',
      '@import /* lead */ "theme.css" /* keep */ screen;',
      '.after { c: d; }'
    ].join('\n');
    const css = await new Compiler({
      output: { collapseNesting: true },
      compile: { plugins: [plugin] }
    }).renderString(source, { language: 'less' });

    expect(css.trim()).toBe([
      `@import /* lead */ "${target}" /* keep */ screen;`,
      '.before {',
      '  a: b;',
      '}',
      '.after {',
      '  c: d;',
      '}'
    ].join('\n'));
  });

  it('keeps comment trivia around a target-only CSS import', async () => {
    const css = await mkCompiler().renderString(
      '@import /* lead */ "theme.css" /* trail */;',
      { language: 'less' }
    );

    expect(css.trim()).toBe('@import /* lead */ "theme.css" /* trail */;');
  });

  it.each([
    ['without a path rewrite', lessPlugin(), 'theme.css'],
    ['while rewriting the URL target', lessPlugin({ rootpath: 'root/' }), 'root/theme.css']
  ])('keeps URL-form import trivia %s', async (_name, plugin, target) => {
    const source = [
      '@import /* lead */ url("theme.css") /* keep */ screen;',
      '.after { c: d; }'
    ].join('\n');
    const css = await new Compiler({
      output: { collapseNesting: true },
      compile: { plugins: [plugin] }
    }).renderString(source, { language: 'less' });

    expect(css.trim()).toBe([
      `@import /* lead */ url("${target}") /* keep */ screen;`,
      '.after {',
      '  c: d;',
      '}'
    ].join('\n'));
  });

  it('owns the complete mixed comment gap without replaying it later', async () => {
    const source = [
      '@import /* keep */ // hidden',
      ' "theme.css";',
      '.after { c: d; }'
    ].join('\n');
    const css = await new Compiler({
      output: { collapseNesting: true },
      compile: { plugins: [lessPlugin({ rootpath: 'root/' })] }
    }).renderString(source, { language: 'less' });

    expect(css.trim()).toBe([
      '@import /* keep */ "root/theme.css";',
      '.after {',
      '  c: d;',
      '}'
    ].join('\n'));
  });

  it('keeps typed-tail trivia inside the tail while preserving its boundary', async () => {
    const css = await new Compiler({
      output: { collapseNesting: true },
      compile: { plugins: [lessPlugin({ rootpath: 'root/' })] }
    }).renderString(
      '@x: red; @import "theme.css" /* boundary */ (color: /* inside */ @x);',
      { language: 'less' }
    );

    expect(css.trim()).toBe(
      '@import "root/theme.css" /* boundary */ (color: /* inside */ red);'
    );
  });

  it.each([
    ['for an unchanged quote', lessPlugin(), '"theme.css"', '"theme.css"'],
    ['for a rewritten quote', lessPlugin({ rootpath: 'root/' }), '"theme.css"', '"root/theme.css"'],
    ['for an unchanged URL', lessPlugin(), 'url("theme.css")', 'url("theme.css")'],
    ['for a rewritten URL', lessPlugin({ rootpath: 'root/' }), 'url("theme.css")', 'url("root/theme.css")']
  ])('keeps inner typed-tail trivia %s', async (_name, plugin, authored, emitted) => {
    const css = await new Compiler({
      output: { collapseNesting: true },
      compile: { plugins: [plugin] }
    }).renderString(
      `@x: red; @import ${authored} (color: /* inside */ @x);`,
      { language: 'less' }
    );

    expect(css.trim()).toBe(
      `@import ${emitted} (color: /* inside */ red);`
    );
  });

  it('parses and renders an imported Less file whose media header has interpolated terms', async () => {
    const result = await mkCompiler().renderToResult(path.join(fixtures, 'interpolated-main.less'));
    expect(result.css.trim()).toBe(
      [
        '@media all and (tv) {',
        '  .all-and-tv-variables {',
        '    value: passed;',
        '  }',
        '}'
      ].join('\n')
    );
  });
});
