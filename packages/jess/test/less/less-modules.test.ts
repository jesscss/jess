/**
 * Less 5 modules, source → CSS through the public compiler: `@use` script/data
 * modules and `@compose` stylesheet modules, including member access through the
 * module namespace (ledger A8) and `with`/`set` configuration (spec R6 Part E).
 *
 * A configured module's members are its outer-scope bindings AFTER configuration
 * (R6 §E.1), so a namespace read sees exactly what the module's own CSS sees.
 * A shared module (plain or `set`) evaluates once per compilation; every compose
 * edge still binds its own namespace to that one evaluation.
 */
import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Compiler } from '../../src/index.js';

const THEME = [
  '@primary: blue;',
  '@accent: darken(@primary, 10%);',
  '@spacing: {',
  '  compact: 4px;',
  '  normal: 8px;',
  '}',
  '.theme-base {',
  '  color: @primary;',
  '  border-color: @accent;',
  '}'
].join('\n');

const tempDirs: string[] = [];

type SourceFile = readonly [name: string, source: string];

function project(files: readonly SourceFile[]): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-less-modules-'));
  tempDirs.push(directory);
  for (const [name, source] of files) {
    fs.mkdirSync(path.dirname(path.join(directory, name)), { recursive: true });
    fs.writeFileSync(path.join(directory, name), source, 'utf8');
  }
  return directory;
}

async function render(entry: string, files: readonly SourceFile[] = []): Promise<{ css: string; errors: string[] }> {
  const directory = project([['theme.less', THEME], ...files, ['entry.less', entry]]);
  const compiler = new Compiler();
  try {
    const result = await compiler.renderToResult(path.join(directory, 'entry.less'));
    const errors = ((result as { errors?: { reason?: string }[] }).errors ?? []).map(error => error.reason ?? '');
    return { css: result.css, errors };
  } finally {
    compiler.dispose();
  }
}

afterEach(() => {
  for (const directory of tempDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe('Less @use script and data modules', () => {
  const functions: SourceFile[] = [['fns.js', 'export const double = (value) => value * 2;\nexport const label = "hello";\n']];

  it('calls an exported function through the file-derived namespace', async () => {
    expect((await render('@use "./fns.js";\n.a { v: @fns.double(3); }', functions)).css)
      .toBe('.a {\n  v: 6;\n}\n');
  });

  it('accepts the dashed @-use spelling', async () => {
    expect((await render('@-use "./fns.js";\n.a { v: @fns.double(3); }', functions)).css)
      .toBe('.a {\n  v: 6;\n}\n');
  });

  it('reads an exported value with a dot or a bracket key', async () => {
    expect((await render('@use "./fns.js";\n.a { b: @fns.label; c: @fns[label]; }', functions)).css)
      .toBe('.a {\n  b: hello;\n  c: hello;\n}\n');
  });

  it('reads JSON data members, nested members included', async () => {
    const files: SourceFile[] = [['tokens.json', '{ "color": "rebeccapurple", "scale": { "compact": 4 } }']];
    expect((await render('@use "./tokens.json";\n.a { c: @tokens[color]; d: @tokens.color; g: @tokens.scale.compact; }', files)).css)
      .toBe('.a {\n  c: rebeccapurple;\n  d: rebeccapurple;\n  g: 4;\n}\n');
  });

  it('reports a missing export', async () => {
    const { errors } = await render('@use "./fns.js";\n.a { v: @fns.nope(1); }', functions);
    expect(errors).toEqual(['"nope" is undefined in "@fns".']);
  });

  /* A namespaced call is never CSS, so a throwing function cannot be written out as-is (jess#280). */
  it('reports a function that throws instead of writing the namespaced call out', async () => {
    const files: SourceFile[] = [['fns.js', 'export const boom = () => { throw new Error("kaboom"); };\n']];
    const { css, errors } = await render('@use "./fns.js";\n.a { v: @fns.boom(1); }', files);
    expect(css).toBe('');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('kaboom');
  });

  /* The page runs the function the compile ran, so it imports the file the compile loaded. */
  it.each(['./fns.js', 'my-fns'])('names the file of an exposed variable\'s function of %s for the page', async (module) => {
    const directory = project([['fns.js', 'export const twice = size => `${size.number * 2}px`;\n'], ['entry.less', `@use "${module}";\n@expose gap;\n@gap: 4px;\n.a { v: @${module.replace(/[./]|js$/g, '')}.twice(@gap); }`]]);
    fs.mkdirSync(path.join(directory, 'node_modules/my-fns'), { recursive: true });
    fs.copyFileSync(path.join(directory, 'fns.js'), path.join(directory, 'node_modules/my-fns/index.js'));
    fs.writeFileSync(path.join(directory, 'node_modules/my-fns/package.json'), '{ "name": "my-fns", "type": "module", "exports": "./index.js" }');
    const compiler = new Compiler();
    try {
      const { css, runtime, errors } = await compiler.renderToResult(path.join(directory, 'entry.less'));
      expect(errors).toEqual([]);
      expect(css).toMatch(/v: var\(--gap-twice-\w+-\w+, 8px\);/);
      const file = fs.realpathSync(path.join(directory, module === 'my-fns' ? 'node_modules/my-fns/index.js' : 'fns.js'));
      expect(Object.values(runtime?.derived ?? {})).toMatchObject([{ fn: { module: expect.toSatisfy((module: string) => fs.realpathSync(module) === file), name: 'twice', script: true }, args: [{ export: 'gap' }] }]);
    } finally {
      compiler.dispose();
    }
  });

  it('reports an exposed variable given to an async function, which a page cannot wait for', async () => {
    const { errors } = await render('@use "./fns.js";\n@expose gap;\n@gap: 4px;\n.a { v: @fns.later(@gap); }', [['fns.js', 'export const later = async size => size;\n']]);
    expect(errors).toEqual([expect.stringContaining('here it is read as the input of an async function, which a page cannot wait for')]);
  });

  /*
   * NaN has no CSS spelling. Unchecked, it reached the compiler as `null`,
   * which silently dropped the declaration.
   */
  it.each(['NaN', 'Infinity'])('reports a function that returns %s', async (result) => {
    const files: SourceFile[] = [['fns.js', `export const bad = () => ${result};\n`]];
    const { css, errors } = await render('@use "./fns.js";\n.a { v: @fns.bad(1); w: 1; }', files);
    expect(css).toBe('');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(result);
  });
});

describe('Less @compose stylesheet modules', () => {
  it('reads members through the derived namespace: dot, bracket, chained, derived', async () => {
    const { css } = await render([
      '@compose "./theme.less";',
      '.a { c: @theme.primary; d: @theme[@primary]; p: @theme.spacing.normal; q: @theme[@spacing][compact]; e: @theme.accent; }'
    ].join('\n'));
    expect(css).toBe([
      '.theme-base {\n  color: blue;\n  border-color: #0000cc;\n}',
      '.a {\n  c: blue;\n  d: blue;\n  p: 8px;\n  q: 4px;\n  e: #0000cc;\n}\n'
    ].join('\n'));
  });

  it('isolates the module from the importer scope', async () => {
    const { errors } = await render('@primary: green;\n@compose "./iso.less";\n', [['iso.less', '.iso { c: @primary; }\n']]);
    expect(errors).toEqual(['"@primary" is undefined in this scope.']);
  });

  it('a per-edge `with` configures the module output AND its namespace members', async () => {
    const { css } = await render('@compose "./theme.less" with { @primary: red; }\n.a { c: @theme.primary; d: @theme[@primary]; e: @theme.accent; }');
    expect(css).toBe([
      '.theme-base {\n  color: red;\n  border-color: #cc0000;\n}',
      '.a {\n  c: red;\n  d: red;\n  e: #cc0000;\n}\n'
    ].join('\n'));
  });

  it('`with` takes a variable that holds a map', async () => {
    const { css, errors } = await render('@compose "./theme.less" as t with { @spacing: @mine; }\n@mine: { compact: 1px; normal: 2px; }\n.b { a: @t.spacing.compact; b: @t.spacing[normal]; }');
    expect(errors).toEqual([]);
    expect(css).toContain('.b {\n  a: 1px;\n  b: 2px;\n}');
  });

  /* Owner 2026-12-26, of `"@{theme.gap}"`: "yes the dot form should work". */
  it('reads a member with a dot in every `@{…}`', async () => {
    const { css, errors } = await render(`@compose "./theme.less" as t with { @primary: red; }
.a { b: "@{t.primary} @{t.spacing.compact}" ~"@{t.primary}" url("@{t.primary}.png"); --x: a-@{t.primary}-b; --y-@{t.primary}: 1; w-@{t.primary}: 2; }
.c-@{t.primary} { d: e; }
@media @{t.primary} { a { f: g; } }
@keyframes @{t.primary} { from { f: g; } }`);
    expect(errors).toEqual([]);
    expect(css).toContain('.a {\n  b: "red 4px" red url("red.png");\n  --x: a-red-b;\n  --y-red: 1;\n  w-red: 2;\n}\n.c-red {\n  d: e;\n}\n@media red {\n  a {\n    f: g;\n  }\n}\n@keyframes red {');
    expect((await render('.a { b: "@{none.gap}"; }')).errors).toHaveLength(1);
    expect((await render('@compose "./theme.less" as t;\n.a { b: "@{t.none}"; }')).errors).toHaveLength(1);
  });

  it('`with` and `set` take a map written in place', async () => {
    for (const kind of ['with', 'set']) {
      const { css, errors } = await render(`@compose "./theme.less" as t ${kind} { @spacing: { compact: 1px; normal: 2px; } @primary: red; }\n.b { a: @t.spacing.compact; b: @t.spacing[normal]; c: @t.primary; }`);
      expect(errors).toEqual([]);
      expect(css).toContain('.b {\n  a: 1px;\n  b: 2px;\n  c: red;\n}');
    }
  });

  it('reports a `with` block that holds anything but variables, never reading it as a rule', async () => {
    for (const block of ['with { .x { y: z; } }', 'with { @primary red; }']) {
      const { css, errors } = await render(`@compose "./theme.less" ${block}`);
      expect(errors).toHaveLength(1);
      expect(css).not.toContain('with');
    }
  });

  it('evaluates a configuration value in the importer scope', async () => {
    const { css } = await render('@brand: green;\n@compose "./theme.less" with { @primary: @brand; }\n.a { c: @theme.primary; }');
    expect(css).toBe('.theme-base {\n  color: green;\n  border-color: #004d00;\n}\n.a {\n  c: green;\n}\n');
  });

  it('`as *` exposes the configured members unqualified', async () => {
    const { css } = await render('@compose "./theme.less" as * with { @primary: red; }\n.a { c: @primary; e: @accent; }');
    expect(css).toBe('.theme-base {\n  color: red;\n  border-color: #cc0000;\n}\n.a {\n  c: red;\n  e: #cc0000;\n}\n');
  });

  it('emits a shared module once and a `with` copy once for each set of values', async () => {
    expect((await render('@compose "./theme.less";\n@compose "./theme.less" as again;')).css)
      .toBe('.theme-base {\n  color: blue;\n  border-color: #0000cc;\n}\n');
    expect((await render('@compose "./theme.less" with { @primary: red; }\n@compose "./theme.less" as t2 with { @primary: green; }')).css)
      .toBe('.theme-base {\n  color: red;\n  border-color: #cc0000;\n}\n.theme-base {\n  color: green;\n  border-color: #004d00;\n}\n');
  });

  it('a later compose of a shared module binds its own namespace to the one evaluation', async () => {
    const { css } = await render('@compose "./theme.less" set { @primary: red; }\n@compose "./theme.less" as again;\n.a { c: @again.primary; e: @again.accent; }');
    expect(css).toBe('.theme-base {\n  color: red;\n  border-color: #cc0000;\n}\n.a {\n  c: red;\n  e: #cc0000;\n}\n');
  });

  it('a module composed by a dependency is still reachable from the entry namespace', async () => {
    const button: SourceFile = ['button.less', '@compose "./theme.less";\n.btn { color: @theme.primary; }\n'];
    const { css, errors } = await render('@compose "./button.less";\n@compose "./theme.less";\n.x { c: @theme.primary; }', [button]);
    expect(errors).toEqual([]);
    expect(css).toBe('.theme-base {\n  color: blue;\n  border-color: #0000cc;\n}\n.btn {\n  color: blue;\n}\n.x {\n  c: blue;\n}\n');
  });

  it('rejects a conflicting shared configuration', async () => {
    const { errors } = await render('@compose "./theme.less" set { @primary: red; }\n@compose "./theme.less" as t2 set { @primary: green; }');
    expect(errors).toEqual(['Module "./theme.less" is already configured with a different set of values; a module can only be configured once.']);
  });

  it('has no member functions: a value-position call on a compose member is an error', async () => {
    const memberCall = (name: string) => `"${name}" cannot be called as a value: a @compose stylesheet module has no member functions `
      + '(its `.name()` is a mixin call, a statement or read with `[@name]`); functions come from @use script modules.';
    const scale: SourceFile = ['scale.less', '@scale: 2;\n@box: { width: 1px; }\n.grow(@n) { width: @n; }\n'];
    for (const member of ['scale', 'box']) {
      const { css, errors } = await render(`@compose "./scale.less";\n.a { v: @scale.${member}(4); }`, [scale]);
      expect(errors).toEqual([memberCall(member)]);
      expect(css).toBe('');
    }
    expect((await render('@compose "./scale.less";\n.a { v: @scale.nope(4); }', [scale])).errors).toEqual(['"nope" is undefined in "@scale".']);
  });

  /*
   * Ledger A8: `.name(args)` on a @compose namespace is a MIXIN call in statement
   * position, dispatched in the module's own activation.
   */
  it('calls a mixin through the compose namespace in statement position', async () => {
    const elevate: SourceFile = ['elevate.less', '@depth: black;\n.lift(@d) { box-shadow: 0 @d 0 @depth; }\n'];
    const { css, errors } = await render('@compose "./elevate.less";\n.a { @elevate.lift(3px); }', [elevate]);
    expect(errors).toEqual([]);
    expect(css).toBe('.a {\n  box-shadow: 0 3px 0 black;\n}\n');
  });

  /* With no namespace (`as *`), a module mixin is called as any Less mixin is (spec R6 §D.6). */
  it('calls an `as *` module mixin directly', async () => {
    const elevate: SourceFile = ['elevate.less', '.lift(@d) { box-shadow: 0 @d 0 black; }\n'];
    const { css, errors } = await render('@compose "./elevate.less" as *;\n.a { .lift(3px); }', [elevate]);
    expect(errors).toEqual([]);
    expect(css).toBe('.a {\n  box-shadow: 0 3px 0 black;\n}\n');
  });

  const LIBRARY: SourceFile = ['lib.less', [
    '@use "#less";',
    '@base: #c00; @gap: 2px;',
    '.btn { color: @base; &:hover { left: @gap; } }',
    '#mx(@x) { mx: @x; w: @gap; }',
    '#lib { @in: 7px; .in() { in: @in; c: @less.darken(@base, 10%); } .deep { .er() { er: @in; } } }',
    '.dark() { d: @less.darken(@base, 10%); }',
    '@tag: 1; .tag { tagged: yes; }'
  ].join('\n')];

  /** The body of the entry's own `.z`, on one line. */
  const zBody = async (source: string, files: readonly SourceFile[] = [LIBRARY]): Promise<string> => {
    const { css, errors } = await render(source, files);
    return errors[0] ?? css.slice(css.indexOf('.z {')).replace(/\s+/g, ' ').trim();
  };

  it.each([
    ['a class rule', '@t.btn();', '.btn();', 'color: #c00; &:hover { left: 2px; }'],
    ['an id mixin', '@t.mx(4px);', '#mx(4px);', 'mx: 4px; w: 2px;'],
    ['a mixin in an id rule', '@t.lib.in();', '#lib.in();', 'in: 7px; c: #990000;'],
    ['a deeper mixin', '@t.lib.deep.er();', '#lib.deep.er();', 'er: 7px;'],
    ['a mixin that uses the module\'s own imports', '@t.dark();', '.dark();', 'd: #990000;'],
    ['a class rule beside a variable of its name', '@t.tag();', '.tag();', 'tagged: yes;']
  ])('calls %s through a namespace and `as *`', async (_name, namespaced, bare, body) => {
    await expect(zBody(`@compose "./lib.less" as t;\n.z { ${namespaced} }`)).resolves.toBe(`.z { ${body} }`);
    await expect(zBody(`@compose "./lib.less" as *;\n@base: blue; @gap: 90px;\n.z { ${bare} }`)).resolves.toBe(`.z { ${body} }`);
  });

  it('`as *` exposes the sheets a module imports, in an imported file too', async () => {
    const files: SourceFile[] = [
      ['index.less', '@import "./parts";'],
      ['parts.less', '@gap: 5px; .card { pad: @gap; } #ns { .m() { m: @gap; } }'],
      ['page.less', '@compose "./index.less" as *;\n.z { .card(); #ns.m(); a: @gap; }']
    ];
    const body = '.z { pad: 5px; m: 5px; a: 5px; }';
    await expect(zBody(files[2]![1], files)).resolves.toBe(body);
    await expect(zBody('@import "./page";', files)).resolves.toBe(body);
    await expect(zBody('@compose "./index.less" as * with { @gap: 9px; }\n.z { .card(); a: @gap; }', files)).resolves.toBe('.z { pad: 9px; a: 9px; }');
  });

  it('keeps what a module composed itself out of its namespace and `as *`', async () => {
    const files: SourceFile[] = [LIBRARY, ['outer.less', '@compose "./lib.less" as *;\n.mine { m: @gap; }']];
    await expect(zBody('@compose "./outer.less" as o;\n.z { @o.mine(); }', files)).resolves.toBe('.z { m: 2px; }');
    await expect(zBody('@compose "./outer.less" as o;\n.z { @o.btn(); }', files)).resolves.toBe('"btn" is undefined in "@o".');
    await expect(zBody('@compose "./outer.less" as o;\n.z { @o.dark(); }', files)).resolves.toBe('"dark" is undefined in "@o".');
    await expect(zBody('@compose "./outer.less" as *;\n.z { .btn(); }', files)).resolves.toBe('".btn()" is undefined in this scope.');
  });

  it('marks what a member mixin call or a detached ruleset call writes with `!important`', async () => {
    const files: SourceFile[] = [['t.less', '.lift(@y: 1px) { top: @y; .in { left: 2px; } }\n']];
    const { css, errors } = await render('@compose "./t.less";\n@d: { e: f; };\n.a { @t.lift() !important; b: c; }\n.b { @t.lift(3px) !important }\n.c { @d() !important; }', files);
    expect(errors).toEqual([]);
    expect(css).toBe('.a {\n  top: 1px !important;\n  .in {\n    left: 2px !important;\n  }\n  b: c;\n}\n.b {\n  top: 3px !important;\n  .in {\n    left: 2px !important;\n  }\n}\n.c {\n  e: f !important;\n}\n');
  });

  it('reports a failed member mixin call at its call site', async () => {
    const elevate: SourceFile = ['elevate.less', '.lift(@d) { box-shadow: 0 @d 0 black; }\n'];
    const directory = project([elevate, ['entry.less', '@compose "./elevate.less";\n.a {\n  @elevate.lift(1px, 2px, 3px);\n}\n']]);
    const compiler = new Compiler();
    try {
      const result = await compiler.renderToResult(path.join(directory, 'entry.less'));
      const errors = (result as { errors?: { reason?: string; line?: number; column?: number }[] }).errors ?? [];
      expect(errors.map(error => [error.reason, error.line, error.column]))
        .toEqual([['".lift()" is undefined in this scope.', 3, 3]]);
    } finally {
      compiler.dispose();
    }
  });

  it('keeps a spaced `@name .member(…);` an at-rule, and an unknown member an error', async () => {
    const elevate: SourceFile = ['elevate.less', '.lift(@d) { box-shadow: 0 @d 0 black; }\n'];
    expect((await render('@compose "./elevate.less";\n.a { @elevate.sink(3px); }', [elevate])).errors)
      .toEqual(['"sink" is undefined in "@elevate".']);
    expect((await render('.a { @elevate .lift(3px); }')).css)
      .toBe('.a {\n  @elevate .lift(3px);\n}\n');
  });

  it('a namespace member is the module binding its own CSS sees, nested @import included', async () => {
    const files: SourceFile[] = [
      ['m.less', '@x: 1;\n@y: @x;\n@import "./lib.less";\n.m { x: @x; y: @y; }\n'],
      ['lib.less', '@x: 2;\n']
    ];
    expect((await render('@compose "./m.less";\n.a { x: @m.x; y: @m.y; }', files)).css)
      .toBe('.m {\n  x: 2;\n  y: 2;\n}\n.a {\n  x: 2;\n  y: 2;\n}\n');
  });

  /* Ruling J6(a): a `set` cannot reconfigure a module identity already loaded without one (as Sass). */
  it('rejects a `set` on a module that was already loaded without one', async () => {
    const { errors } = await render('@compose "./theme.less";\n@compose "./theme.less" as t2 set { @primary: red; }\n.a { c: @t2.primary; }');
    expect(errors).toEqual(['Module "./theme.less" was already loaded without configuration; only the first import of a module can configure it with "set".']);
  });

  it('reports a rejected configuration at the compose that wrote it', async () => {
    const directory = project([['theme.less', THEME], ['entry.less', '@compose "./theme.less";\n\n@compose "./theme.less" as t2 set { @primary: red; }\n']]);
    const compiler = new Compiler();
    try {
      const result = await compiler.renderToResult(path.join(directory, 'entry.less'));
      const errors = (result as { errors?: { code?: string; line?: number; column?: number }[] }).errors ?? [];
      expect(errors.map(error => [error.code, error.line, error.column])).toEqual([['eval/module-config-rejected', 3, 1]]);
    } finally {
      compiler.dispose();
    }
  });

  /*
   * `@compose` is document-root only (owner 2026-10-09): one inside a ruleset, an
   * at-rule block, a mixin, detached-ruleset or guard body, or in a sheet `@import`ed
   * into one of those, is an error at the compose.
   */
  it('rejects a @compose anywhere but the top level of a stylesheet', async () => {
    for (const [entry, file, line, column] of [
      ['.wrap { @compose "./theme.less"; }', 'entry.less', 1, 9],
      ['@media screen { @compose "./theme.less"; }', 'entry.less', 1, 17],
      ['.m() { @compose "./theme.less"; } .x { .m(); }', 'entry.less', 1, 8],
      ['& when (true) { @compose "./theme.less"; }', 'entry.less', 1, 17],
      ['@use "#less";\n@less.if(true, { @compose "./theme.less"; });', 'entry.less', 2, 18],
      ['@d: { @compose "./theme.less"; }; @d();', 'entry.less', 1, 7],
      ['.wrap { @import "./composes.less"; }', 'composes.less', 1, 1],
      ['@media print { @import "./composes.less"; }', 'composes.less', 1, 1]
    ] as const) {
      const directory = project([['theme.less', THEME], ['composes.less', '@compose "./theme.less";'], ['entry.less', entry]]);
      const compiler = new Compiler();
      try {
        const result = await compiler.renderToResult(path.join(directory, 'entry.less'));
        expect(result.errors.map(error => [error.code, path.basename(error.filePath ?? ''), error.line, error.column]), entry)
          .toEqual([['compose/not-top-level', file, line, column]]);
      } finally {
        compiler.dispose();
      }
    }

    // At the top level of the entry, or of a sheet imported at its top level, it composes.
    await expect(render('@import "./composes.less";\n.a { c: @theme.primary; }\n', [['composes.less', '@compose "./theme.less";']]))
      .resolves.toEqual({ css: '.theme-base {\n  color: blue;\n  border-color: #0000cc;\n}\n.a {\n  c: blue;\n}\n', errors: [] });
  });

  /* Ruling J6(b), owner 2026-12-27: whichever loads the file first writes its CSS, and each file keeps its own view of its names. */
  it('composes a file that is also imported', async () => {
    const files: SourceFile[] = [
      ['lib.less', '@c: red;\n.lib { color: @c; }\n.m() { w: @c; }\n'],
      ['imports.less', '@import "lib";\n.i { a: @c; }\n'],
      ['composes.less', '@compose "lib";\n.c:extend(.lib) { a: @lib.c; }\n']
    ];
    for (const [entry, css] of [
      ['@import "lib"; @c: blue; @compose "lib"; .x { a: @c; b: @lib.c; @lib.m(); }', '.lib {\n  color: blue;\n}\n.x {\n  a: blue;\n  b: red;\n  w: red;\n}\n'],
      ['@import "lib"; @compose "lib" as a; @compose "lib" as b; .x { a: @a.c; b: @b.c; }', '.lib {\n  color: red;\n}\n.x {\n  a: red;\n  b: red;\n}\n'],
      ['@import "lib"; @compose "lib" as a with { @c: tan; }; .x { a: @a.c; }', '.lib {\n  color: red;\n}\n.lib {\n  color: tan;\n}\n.x {\n  a: tan;\n}\n'],
      ['@import "lib" print; @compose "lib";', '@media print {\n  .lib {\n    color: red;\n  }\n}\n.lib {\n  color: red;\n}\n'],
      ['@import "lib"; @compose "lib"; .u:extend(.lib) {}', '.lib,\n.u {\n  color: red;\n}\n'],

      /* Neither file knows of the other, and an extend in each reaches the one copy. */
      ['@compose "imports"; @compose "composes";', '.lib,\n.c {\n  color: red;\n}\n.i {\n  a: red;\n}\n.c {\n  a: red;\n}\n'],
      ['@compose "composes"; @compose "imports";', '.lib,\n.c {\n  color: red;\n}\n.c {\n  a: red;\n}\n.i {\n  a: red;\n}\n']
    ] as const) {
      await expect(render(entry, files), entry).resolves.toEqual({ css, errors: [] });
    }
  });

  it('keeps the extends of a module out of a sheet it does not compose', async () => {
    const { css } = await render('@compose "a"; @compose "b"; @compose "c";', [
      ['lib.less', '.lib { x: y; }\n'], ['a.less', '@import "lib";\n'], ['b.less', '@compose "lib";\n'], ['c.less', '.c:extend(.lib) {}\n']
    ]);
    expect(css).toBe('.lib {\n  x: y;\n}\n');
  });

  /* Each file that imports a sheet folds in a copy of its own: neither the sheet's extends nor the importer's cross into another. */
  it('keeps the copies of a sheet two modules import apart', async () => {
    const lib: SourceFile = ['lib.less', '.lib:extend(.r) { x: y; }\n'];
    for (const [entry, files, css] of [
      ['@compose "a"; @compose "b";', [['a.less', '@import "lib"; .r { a: b; }\n'], ['b.less', '@import "lib"; .r { c: d; }\n']],
        '.lib {\n  x: y;\n}\n.r,\n.lib {\n  a: b;\n}\n.lib {\n  x: y;\n}\n.r,\n.lib {\n  c: d;\n}\n'],
      ['@compose "a"; @import "lib"; .r { c: d; }', [['a.less', '@import "lib";\n']],
        '.lib {\n  x: y;\n}\n.lib {\n  x: y;\n}\n.r,\n.lib {\n  c: d;\n}\n'],
      ['@compose "a"; @compose "b";', [['a.less', '@import "lib"; .a:extend(.lib) {}\n'], ['b.less', '@import "lib"; .m() { .b:extend(.lib) {} } .m();\n']],
        '.lib,\n.a {\n  x: y;\n}\n.lib,\n.b {\n  x: y;\n}\n']
    ] as const) {
      await expect(render(entry, [lib, ...files as readonly SourceFile[]]), entry).resolves.toEqual({ css, errors: [] });
    }
  });

  /* A copy a `with` configured is not the one an `@import` placed: each keeps the extends of the files that load it. */
  it('keeps a configured copy of an imported sheet apart', async () => {
    const files: SourceFile[] = [
      ['lib.less', '@c: red;\n.lib { q: @c; }\n'],
      ['dark.less', '@compose "lib" with { @c: black; }\n.dark:extend(.lib all) {}\n'],
      ['k.less', '@import "lib";\n.k:extend(.lib) {}\n']
    ];
    const plain = '.lib {\n  q: red;\n}\n';
    const dark = '.lib,\n.dark {\n  q: black;\n}\n';
    const k = '.lib,\n.k {\n  q: red;\n}\n';
    for (const [entry, css] of [
      ['@import "lib"; @compose "dark";', plain + dark],
      ['@compose "dark"; @import "lib";', dark + plain],
      ['@import "lib" print; @import "lib"; @compose "dark";', `@media print {\n  .lib {\n    q: red;\n  }\n}\n${plain}${dark}`],
      ['@compose "k"; @compose "dark";', k + dark],
      ['@compose "dark"; @compose "k";', dark + k]
    ] as const) {
      await expect(render(entry, files), entry).resolves.toEqual({ css, errors: [] });
    }
  });

  /* A copy has the extends of the files that load it with its values. Values read from a variable are known only later: such a copy keeps the extends of every file that may load it. */
  it('keeps the extends of two themes apart', async () => {
    const theme = (name: string, value: string): SourceFile => [`${name}.less`, `@compose "lib" with { @c: ${value}; }\n.${name}:extend(.lib) {}\n`];
    const files: SourceFile[] = [
      ['lib.less', '@c: red;\n.lib { q: @c; }\n'],
      theme('dark', 'black'),
      theme('night', 'black'),
      theme('light', 'white'),
      ['read.less', '@bg: black;\n@compose "lib" with { @c: @bg; }\n.read:extend(.lib) {}\n']
    ];
    const lib = (value: string, ...names: string[]) => `${['lib', ...names].map(name => `.${name}`).join(',\n')} {\n  q: ${value};\n}\n`;
    for (const [entry, css] of [
      ['@compose "dark"; @compose "light";', lib('black', 'dark') + lib('white', 'light')],
      ['@compose "lib"; @compose "dark";', lib('red') + lib('black', 'dark')],
      ['@compose "dark"; @compose "lib";', lib('black', 'dark') + lib('red')],
      ['@compose "dark"; @compose "light"; @compose "night";', lib('black', 'dark', 'night') + lib('white', 'light')],
      ['@compose "dark"; @compose "light"; .page:extend(.lib) {}', lib('black', 'page', 'dark') + lib('white', 'page', 'light')],
      ['@compose "read"; @compose "dark";', lib('black', 'read', 'dark')],
      ['@compose "dark"; @compose "read";', lib('black', 'dark', 'read')]
    ] as const) {
      await expect(render(entry, files), entry).resolves.toEqual({ css, errors: [] });
    }
  });

  it('treats a `with` that gives no values as none', async () => {
    const css = '.lib,\n.m,\n.n,\n.dyn {\n  q: red;\n}\n';
    await expect(render('@compose "m"; @compose "n";', [
      ['lib.less', '@c: red;\n.lib { q: @c; }\n.x() { .dyn:extend(.lib) {} }\n.x();\n'],
      ['m.less', '@compose "lib" as k with { /* @c: tan; */ }\n.m:extend(.lib) {}\n'],
      ['n.less', '@compose "lib";\n.n:extend(.lib) {}\n']
    ])).resolves.toEqual({ css, errors: [] });
  });

  /* Each copy of a module writes the sheets it imports again, and their rules keep the extends that reach them. */
  it('extends what each copy of a module imports', async () => {
    const print = '@media print {\n  .base,\n  .u {\n    b: 1;\n  }\n}\n';
    await expect(render('@compose "lib"; @compose "lib" as a with { @c: tan; } .u:extend(.base) {}', [
      ['base.less', '.base { b: 1; }\n'],
      ['lib.less', '@c: red;\n@import "base" print;\n.lib { q: @c; }\n']
    ])).resolves.toEqual({ css: `${print}.lib {\n  q: red;\n}\n${print}.lib {\n  q: tan;\n}\n`, errors: [] });
  });

  /* The reference shows only what extends it. */
  it('extends a configured copy whose first one was a reference', async () => {
    await expect(render('@import "f2"; .u:extend(.lib) {}', [
      ['lib.less', '@c: red;\n.lib { q: @c; }\n.o:extend(.lib) {}\n'],
      ['f3.less', '@compose (reference) "lib" as a with { @c: red; }\n@compose "lib" as b with { @c: tan; }\n'],
      ['f2.less', '@compose "f3";\n@compose "lib" as c with { @c: red; }\n']
    ])).resolves.toEqual({ css: '.u,\n.o {\n  q: red;\n}\n.lib,\n.u,\n.o {\n  q: tan;\n}\n.lib,\n.u,\n.o {\n  q: red;\n}\n', errors: [] });
  });

  it('reaches a sheet written already with the extends of a later importer', async () => {
    const files: SourceFile[] = [['lib.less', '.lib { x: y; }\n'], ['composes.less', '@compose "lib";\n'], ['between.less', '@import "lib";\n']];
    for (const importer of ['@import "lib"; .k:extend(.lib) {}', '@import "between"; .k:extend(.lib) {}', '@import "lib"; .m() { .k:extend(.lib) {} } .m();']) {
      for (const entry of ['@compose "composes"; @compose "k";', '@compose "k"; @compose "composes";', '@import "lib"; @compose "composes"; @compose "k";']) {
        await expect(render(entry, [...files, ['k.less', importer]]), `${entry} ${importer}`).resolves.toEqual({ css: '.lib,\n.k {\n  x: y;\n}\n', errors: [] });
      }
    }
  });

  it('rejects a `set` on a file an @import wrote already', async () => {
    const { errors } = await render('@import "./theme.less";\n@compose "./theme.less" set { @primary: red; }');
    expect(errors).toEqual(['Module "./theme.less" was already loaded without configuration; only the first import of a module can configure it with "set".']);
  });

  /*
   * Ruling J6(c): Less lookups are order-independent, so a document-root
   * compose publishes its namespace before any output, as an @import publishes
   * its facts (N10). A local binding written after the @compose outranks it.
   */
  it('resolves a namespace read placed before its @compose', async () => {
    const { css, errors } = await render('.a { c: @theme.primary; e: @theme.accent; }\n@compose "./theme.less" with { @primary: red; }');
    expect(errors).toEqual([]);
    expect(css).toBe('.a {\n  c: red;\n  e: #cc0000;\n}\n.theme-base {\n  color: red;\n  border-color: #cc0000;\n}\n');
  });

  /*
   * Rulings J6(c)/(e): the early-published module is the module as it stands
   * after evaluation, so the facts its own @imports fold in are published into
   * its activation ahead of output too, and a read before the @compose and one
   * after it see one binding.
   */
  it('includes the module\'s own @import facts in a namespace read placed before its @compose', async () => {
    const files: SourceFile[] = [['m.less', '@x: 1;\n@import "./lib.less";\n'], ['lib.less', '@x: 2;\n.lib { a: b; }\n']];
    for (const [entry, expected] of [
      ['.a { x: @m.x; }\n@compose "./m.less";\n.b { x: @m.x; }\n', '.a {\n  x: 2;\n}\n.lib {\n  a: b;\n}\n.b {\n  x: 2;\n}\n'],
      ['.a { x: @x; }\n@compose "./m.less" as *;\n.b { x: @x; }\n', '.a {\n  x: 2;\n}\n.lib {\n  a: b;\n}\n.b {\n  x: 2;\n}\n']
    ] as const) {
      const { css, errors } = await render(entry, files);
      expect(errors).toEqual([]);
      expect(css).toBe(expected);
    }
  });

  it('resolves an `as *` member read placed before its @compose, and lets a later local win', async () => {
    const { css, errors } = await render('.a { c: @primary; s: @spacing[normal]; }\n@compose "./theme.less" as *;\n@primary: green;\n');
    expect(errors).toEqual([]);
    expect(css).toBe('.a {\n  c: green;\n  s: 8px;\n}\n.theme-base {\n  color: blue;\n  border-color: #0000cc;\n}\n');
  });

  it('binds an early-read namespace to the one activation a shared module renders under', async () => {
    const { css, errors } = await render('.a { c: @again.primary; }\n@compose "./theme.less" set { @primary: red; }\n@compose "./theme.less" as again;\n');
    expect(errors).toEqual([]);
    expect(css).toBe('.a {\n  c: red;\n}\n.theme-base {\n  color: red;\n  border-color: #cc0000;\n}\n');
  });

  it('still reports a namespace that is bound nowhere', async () => {
    const { css, errors } = await render('.a { c: @nope.primary; }\n@compose "./theme.less";');
    expect(errors).toEqual(['"@nope" is undefined in this scope.']);
    expect(css).not.toContain('@nope.primary');
  });

  /*
   * A document that writes @compose is in modern mode, where each() is an
   * unimported call (ledger P36); a legacy document reaches a namespace a
   * modern partial composed. The loop reads each member once, as `@ns.name`
   * does: through the module activation, configuration included.
   */
  it('each() over a namespace iterates its members as the activation binds them', async () => {
    const files: SourceFile[] = [
      ['partial.less', '@compose "./tokens.less" with { @a: 5; }\n'],
      ['tokens.less', '@a: 1;\n@b: 2;\n@b: 3;\n']
    ];
    const { css, errors } = await render('@import "./partial.less";\n.a { each(@tokens, { k-@{key}: @value; }); }', files);
    expect(errors).toEqual([]);
    expect(css).toBe('.a {\n  k-a: 5;\n  k-b: 3;\n}\n');
  });

  it.each<[name: string, entry: string, files: SourceFile[], expected: string]>([
    ['a member call reads its arguments where it is written', '@size: 20px;\n@compose "./m.less" as t;\n.z { @w: 3px; @t.box(@size); @t.box(@w); @t.box(@t.size); }', [['m.less', '@size: 1px;\n.box(@s) { width+: @s; }']], '.z { width: 20px, 3px, 1px; }'],
    ['a member call leaks to its caller what a bare one does', '@compose "./m.less" as t;\n.z { @t.leak(); a: @leaked; }', [['m.less', '.leak() { @leaked: 9px; }']], '.z { a: 9px; }'],
    ['a member call runs only the module\'s own rule', '@compose "./m.less" as t;\n.z { @t.n(); }', [['m.less', '@compose "./n.less" as *;\n.n() { own: 1; }'], ['n.less', '.n() { n: 3px; }']], '.z { own: 1; }'],
    ['`as *` does not pass on a namespace of the module', '@theme: { primary: green; };\n@compose "./m.less" as *;\n.z { a: @theme.primary; }', [['m.less', '@compose "./dep.less" as theme;\n.b() { b: @theme.primary; }'], ['dep.less', '@primary: blue;']], '.z { a: green; }'],
    ['a name reaches a variable of a sheet the module imports', '@compose "./index.less" as t;\n.z { a: @t.gap; }', [['index.less', '@import "./sizes.less";'], ['sizes.less', '@gap: 1px;']], '.z { a: 1px; }'],
    ['a module loops over a map it is configured with', '@mine: { sm: 4px; lg: 8px; };\n@compose "./m.less" with { @sizes: @mine; }', [['m.less', '@use "#less";\n@sizes: { md: 6px; };\n@less.each(@sizes, { .p-@{key} { padding: @value; } });']], '.p-sm { padding: 4px; } .p-lg { padding: 8px; }'],
    ['a list it is configured with keeps its items', '@mine: 1px, 2px;\n@compose "./m.less" with { @l: @mine; }', [['m.less', '@use "#less";\n@l: 0;\n.a { n: @less.length(@l); x: @less.extract(@l, 2); }']], '.a { n: 2; x: 2px; }'],
    ['an importer loops over a map from `as *`', '@use "#less";\n@compose "./m.less" as *;\n@less.each(@sizes, { .p-@{key} { padding: @value; } });', [['m.less', '@sizes: { md: 6px; };']], '.p-md { padding: 6px; }'],
    ['a map of the same name configures an `as *` module', '@sizes: { a: 5px; };\n@compose "./m.less" as * with { @sizes: @sizes; }', [['m.less', '@sizes: { a: 1px; };\n.q { w: @sizes[a]; }']], '.q { w: 5px; }'],
    ['a member mixin sees nothing of its caller', '@dark: true;\n@compose "./m.less" as t;\n@compose "./m.less" as *;\n.a { @t.r(); }\n.b { .r(); }', [['m.less', '.r() when (isdefined(@dark)) { d: 1; }\n.r() when (default()) { l: 1; }']], '.a { l: 1; } .b { l: 1; }'],
    ['a member mixin sees its own caller in the module', '@compose "./m.less" as t;\n.a { @t.outer(); }', [['m.less', '.inner() { v: @p; }\n.outer() { @p: 1; .inner(); }']], '.a { v: 1; }'],
    ['a map is a mixin argument through a name and `as *`', '@compose "./m.less" as t;\n@compose "./m.less" as *;\n.m(@x) { w: @x[md]; }\n.a { .m(@t.sizes); }\n.b { .m(@sizes); }', [['m.less', '@sizes: { md: 6px; };']], '.a { w: 6px; } .b { w: 6px; }']
  ])('%s', async (_name, entry, files, expected) => {
    const { css, errors } = await render(entry, files);
    expect(errors).toEqual([]);
    expect(css.replace(/\s+/g, ' ').trim()).toBe(expected);
  });

  it.each(['.btn', '#btn', '.btn(@x: 1)'])('says a mixin of a module, %s, is no value', async (rule) => {
    expect((await render('@compose "./m.less" as t;\n.z { a: @t.btn(); }', [['m.less', `${rule} { a: 1; }`]])).errors)
      .toEqual(['@t.btn() writes out a mixin. Called or not, a mixin gives a set of rules, not a value.']);
  });

  it('reports an unknown member', async () => {
    expect((await render('@compose "./theme.less";\n.a { v: @theme.nope; }')).errors)
      .toEqual(['"nope" is undefined in "@theme".']);
  });
});

/*
 * Owner 2026-12-27, verbatim: "@compose is supposed to be a drop-in replacement,
 * it just doesn't leak and can't read parents vars".
 */
describe('@compose takes what @import takes', () => {
  const files: SourceFile[] = [
    ['lib.less', '@c: red;\n.lib { color: @c; }\n.mk(@n: 1) { @r: @n * 2px; v: @r; }\n@w: { a: 1px; };\n'],
    ['x.css', '.x { a: b; }\n'],
    ['one.less', '.m() { a: 1px; }\n'],
    ['two.less', '.m() { a: 2px; }\n'],
    ['wrap.less', '@compose "./lib" with { @c: blue; }\n'],
    ['outer.less', 'DIRECTIVE "lib"; .outer { x: y; }\n'],
    ['other.less', 'DIRECTIVE "lib"; .other { x: y; }\n'],
    ['hides.less', 'DIRECTIVE (reference) "lib"; .hides { x: y; }\n'],
    ['ring.less', 'DIRECTIVE OPTIONS "ring2"; .ring { x: y; }\n'],
    ['ring2.less', 'DIRECTIVE OPTIONS "ring"; .ring2 { x: y; }\n'],
    ['theme.less', '@import "lib"; @t: 0; .theme { c: @t; w: @c; }\n']
  ];

  const both = async (entry: string, directive = '@compose', options = ''): Promise<{ css: string; errors: string[] }[]> => {
    const written = files.map(([name, source]): SourceFile => [name, source.replaceAll('DIRECTIVE', directive).replaceAll('OPTIONS', options)]);
    const directory = project([...written, ['entry.less', entry]]);
    const results = [];
    for (const collapseNesting of [true, false]) {
      const compiler = new Compiler({ output: { collapseNesting } });
      try {
        const { css, errors } = await compiler.renderToResult(path.join(directory, 'entry.less'));
        results.push({ css, errors: errors.map(({ code }) => code) });
      } finally {
        compiler.dispose();
      }
    }
    return results;
  };

  it.each([
    ['(reference) "lib";', ''],
    ['(inline) "x.css";', '.x { a: b; }'],
    ['(less) "x.css";', '.x {\n  a: b;\n}'],
    ['(css) "x.css" screen;', '@import "x.css" screen;'],
    ['(optional) "nope";', ''],
    ['(optional, reference) "nope";', ''],
    ['(once) "lib";', '.lib {\n  color: red;\n}'],
    ['url("lib.less");', '.lib {\n  color: red;\n}'],
    ['"lib" screen;', '@media screen {\n  .lib {\n    color: red;\n  }\n}'],
    ['"lib" layer(a) supports(display: grid) print;', '@media print {\n  @supports (display: grid) {\n    @layer a {\n      .lib {\n        color: red;\n      }\n    }\n  }\n}'],
    ['(reference) "lib" screen;', '']
  ])('%s', async (rest, css) => {
    const composed = await both(`@compose ${rest}`);
    expect(composed).toEqual(await both(`@import ${rest}`));
    expect(composed.map(result => [result.css.trim(), result.errors])).toEqual([[css, []], [css, []]]);
  });

  it.each([
    ['(multiple) "lib"; DIRECTIVE (multiple) "lib";', 2],
    ['"lib"; DIRECTIVE "lib";', 1],
    ['"lib"; DIRECTIVE (reference) "lib";', 1],
    ['(reference) "lib"; DIRECTIVE "lib";', 1],
    ['"lib" screen; DIRECTIVE "lib" print;', 2],
    ['"lib" screen; DIRECTIVE "lib" screen;', 1],
    ['"lib" screen; DIRECTIVE (reference) "lib";', 1]
  ])('writes a sheet loaded twice as often: %s', async (rest, times) => {
    const write = (directive: string) => both(`${directive} ${rest.replace('DIRECTIVE', directive)}`);
    const composed = await write('@compose');
    expect(composed).toEqual(await write('@import'));
    expect(composed.map(({ css }) => css.split('.lib').length - 1)).toEqual([times, times]);
  });

  /* What a sheet brings in itself is placed with it: under each condition, and never by a sheet that is only referenced. */
  it.each([
    ['"outer" screen; DIRECTIVE "outer" print;', 2],
    ['"outer" screen; DIRECTIVE "lib";', 2],
    ['"outer" screen; DIRECTIVE "other";', 2],
    ['"lib"; DIRECTIVE "outer" screen;', 2],
    ['"outer"; DIRECTIVE "other";', 1],
    ['(reference) "outer"; DIRECTIVE "lib";', 1],
    ['(reference) "outer"; DIRECTIVE "other";', 1],
    ['(reference) "outer"; DIRECTIVE "outer" print;', 1],
    ['(multiple) "outer"; DIRECTIVE (multiple) "outer";', 2],
    ['"hides"; DIRECTIVE "lib";', 1]
  ])('writes a sheet inside another as often: %s', async (rest, times) => {
    const write = (directive: string) => both(`${directive} ${rest.replace('DIRECTIVE', directive)}`, directive);
    const composed = await write('@compose');
    expect(composed).toEqual(await write('@import'));
    expect(composed.map(({ css }) => css.split('.lib').length - 1)).toEqual([times, times]);
  });

  it.each([
    ['', 1],
    [' print', 2]
  ])('writes a composed sheet imported again where it is not written yet: @import "lib"%s;', async (conditions, times) => {
    for (const write of [`@import "lib"${conditions};`, conditions && '.r { @import "lib"; }'].filter(Boolean)) {
      const composed = await both(`@compose "lib"; ${write}`);
      expect(composed).toEqual(await both(`@import "lib"; ${write}`));
      expect(composed[0]!.css.split('.lib').length - 1).toBe(times);
    }
  });

  it('writes the extender of a sheet referenced twice once', async () => {
    const write = (directive: string) => both(`${directive} (reference) "lib"; ${directive} (reference) "lib"; .u:extend(.lib) {}`);
    const composed = await write('@compose');
    expect(composed).toEqual(await write('@import'));
    expect(composed[0]!.css).toBe('.u {\n  color: red;\n}\n');
  });

  it.each([['', '', []], ['(reference)', '', []], ['', ' print', []], ['(multiple)', '', ['import/cycle']]])('ends sheets that load each other: %s%s', async (options, conditions, errors) => {
    for (const result of await both(`@compose ${options} "ring"${conditions};`, '@compose', options)) {
      expect(result.errors).toEqual(errors);
      expect(result.css.split('.ring ').length - 1).toBe(options === '' ? 1 : 0);
    }
  });

  /* The copy that is not written again still has its names, those of the sheets it imports among them. */
  it.each([
    ['"theme" as a with { @t: 4px; }', '"theme" as b with { @t: 4px; }', '@b.t @b.c; .u { @b.mk(3); }'],
    ['"theme" as a with { @t: 4px; }', '"theme" as * with { @t: 4px; }', '@t 1; .u { .mk(3); }'],
    ['"theme" as a with { @t: 4px; }', '"theme" as b with { @t: @four; }', '@b.t @b.c;'],
    ['"theme" as a with { @t: 4px; @c: red; }', '"theme" as b with { @c: red; @t: 4px; }', '@b.t @b.c;']
  ])('keeps the names of a module configured alike: %s; %s', async (first, second, use) => {
    for (const { css, errors } of await both(`@four: 4px; @compose ${first}; @compose ${second}; .u { a: ${use} }`)) {
      expect(errors).toEqual([]);
      expect(css.split('.theme').length - 1).toBe(1);
      expect(css.split('.lib').length - 1).toBe(1);
      expect(css).toContain('a: 4px');
    }
  });

  it('gives each copy of a module its own copy of what that composes', async () => {
    const directory = project([
      ['n.less', '@k: 0; .n { k: @k; }'],
      ['lib.less', '@c: 1; @compose "n" with { @k: @c; }'],
      ['entry.less', '@compose "lib" as x with { @c: 5; } @compose "lib" as y with { @c: 6; } @compose "n" with { @k: 5; }']
    ]);
    const compiler = new Compiler({});
    try {
      expect((await compiler.renderToResult(path.join(directory, 'entry.less'))).css).toBe('.n {\n  k: 5;\n}\n.n {\n  k: 6;\n}\n');
    } finally {
      compiler.dispose();
    }
  });

  it('gives a module that imports a composed sheet the names of that sheet', async () => {
    const [flat] = await both('@compose "lib"; @compose "theme";');
    expect(flat).toEqual({ css: '.lib {\n  color: red;\n}\n.theme {\n  c: 0;\n  w: red;\n}\n', errors: [] });
  });

  it('gives no name to an `(optional)` module that is missing', async () => {
    expect((await both('@compose (optional) "nope/lib"; @compose "lib"; .u { a: @lib.c; }'))[0]!.errors).toEqual([]);
  });

  /* Owner 2026-12-27, verbatim: "compose twice shouldn't write twice... like import, that's not how it works". */
  it.each([
    ['"lib" with { @c: blue; }; @compose "lib" as b with { @c: blue; };', 1],
    ['"lib" as * with { @c: blue; }; @compose "lib" as b with { @c: blue; };', 1],
    ['"wrap"; @compose "lib" as b with { @c: blue; };', 1],
    ['"lib" with { @w: { a: 2px; }; }; @compose "lib" as b with { @w: { a: 2px; }; };', 1],
    ['"lib" with { }; @compose "lib" as b;', 1],
    ['(reference) "lib" with { @c: blue; }; @compose "lib" as b with { @c: blue; };', 1],
    ['"lib" with { @c: blue; }; @compose "lib" as b with { @c: green; };', 2],
    ['"lib" with { @c: Arial, sans-serif; }; @compose "lib" as b with { @c: @fonts; };', 1],
    ['"lib" with { @c: 0 auto; }; @compose "lib" as b with { @c: 0 @auto; };', 1],
    ['"one"; @compose "two"; @compose "lib" as a with { @w: @one.m(); }; @compose "lib" as b with { @w: @two.m(); };', 2],
    ['"one"; @compose "lib" as a with { @w: @one.m(); }; @compose "lib" as b with { @w: @one.m(); };', 1],
    ['(multiple) "lib" with { @c: blue; }; @compose (multiple) "lib" as b with { @c: blue; };', 2]
  ])('writes a module configured twice once unless its values differ: @compose %s', async (rest, times) => {
    for (const { css, errors } of await both(`@fonts: Arial, sans-serif; @auto: auto; @compose ${rest}\n.u { a: @b.c; }`)) {
      expect(errors).toEqual([]);
      expect(css.split('.lib').length - 1).toBe(times);
      expect(css).toMatch(/\.u \{\n {2}a: (?:blue|green|red|Arial, sans-serif|0 auto);\n\}/);
    }
  });

  it('extends a rule of a `(reference)` module, which then writes only the extender', async () => {
    const [flat] = await both('@compose (reference) "lib";\n.u:extend(.lib) {}');
    expect(flat).toEqual({ css: '.u {\n  color: red;\n}\n', errors: [] });
  });

  it('takes options and a configuration together', async () => {
    const [flat] = await both('@compose (reference) "lib" with { @c: blue; }\n.u { a: @lib.c; }');
    expect(flat).toEqual({ css: '.u {\n  a: blue;\n}\n', errors: [] });
  });

  it('refuses conditions out of order, as @import does', async () => {
    expect((await both('@compose "lib" screen, layer(a);'))[0]!.errors).toEqual(['parse/import-postlude-on-compile-time-import']);
  });

  /* A mixin's result, through the module's name as directly: the arguments are the caller's, the definition the module's. */
  it.each([
    ['.mk(@z)[@r]', '@lib.mk(@z)[@r]', '.u { a: CALL; }', '.u {\n  a: 10px;\n}'],
    ['.mk(@z)[v]', '@lib.mk(@z)[v]', '.u { a: CALL + 1px; }', '.u {\n  a: 11px;\n}'],
    ['.mk(@z)', '@lib.mk(@z)', '@q: CALL; .u { @z: 8; a: @q[@r]; }', '.u {\n  a: 10px;\n}'],
    ['.mk(@z)', '@lib.mk(@z)', '@q: CALL; .u { @q(); }', '.u {\n  v: 10px;\n}'],
    ['.mk(@k)[@r]', '@lib.mk(@k)[@r]', '.m(@k) { a: CALL; } .u { .m(4); }', '.u {\n  a: 8px;\n}'],
    ['.mk(9)', '@lib.mk(9)', '.w(@x) { a: @x[@r]; } .u { .w(CALL); }', '.u {\n  a: 18px;\n}'],
    ['.mk(9)', '@lib.mk(9)', '.w(@x) { @x(); } @q: CALL; .u { .w(@q); }', '.u {\n  v: 18px;\n}'],
    ['.mk(9)', '@lib.mk(9)', '@m: { @k: CALL; }; .u { a: @m[@k][@r]; }', '.u {\n  a: 18px;\n}']
  ])('%s reads as %s: %s', async (direct, member, use, css) => {
    const composed = await both(`@z: 5; @compose (reference) "lib"; ${use.replace('CALL', member)}`);
    expect(composed).toEqual(await both(`@z: 5; @import (reference) "lib"; ${use.replace('CALL', direct)}`));
    expect(composed[0]).toEqual({ css: `${css}\n`, errors: [] });
  });

  it('takes a mixin of a module as a parameter\'s default', async () => {
    expect((await both('@compose (reference) "lib"; .w(@x: @lib.mk(9)) { a: @x[@r]; } .u { .w(); }'))[0])
      .toEqual({ css: '.u {\n  a: 18px;\n}\n', errors: [] });
  });

  it('loops over what a mixin of a module gives', async () => {
    expect((await both('@use "#less"; @compose (reference) "lib"; @less.each(@lib.mk(), { .a-@{key} { v: @value; } });'))[0])
      .toEqual({ css: '.a-v {\n  v: 2px;\n}\n', errors: [] });
  });
});

describe('two modules with one name', () => {
  const taken = (path: string, first: string): string => `"${path}" would be read as \`theme\`, and "${first}" already is, so only one of them could be read.`;
  const other = ['other/theme.less', '@primary: green;'] as const;
  const script = ['other/theme.js', 'export const primary = "green";'] as const;
  const read = '.a { b: @theme.primary; }';

  it.each([
    ['two composed files', `@compose "./theme.less"; @compose "./other/theme.less"; ${read}`, taken('./other/theme.less', './theme.less')],
    ['a script and a stylesheet', `@use "./other/theme.js"; @compose "./theme.less"; ${read}`, taken('./theme.less', './other/theme.js')]
  ])('%s are an error', async (_name, entry, reason) => {
    expect((await render(entry, [other, script])).errors).toEqual([reason]);
  });

  it.each([
    ['`as` gives one another name', `@compose "./theme.less" as *; @compose "./other/theme.less"; ${read}`, 'b: green'],
    ['one file composed twice is one module', `@compose "./theme.less"; @compose "./theme.less"; ${read}`, 'b: blue'],
    ['one file written two ways is one module', `@compose "./theme"; @compose "./other/../theme.less"; ${read}`, 'b: blue'],
    ['one file composed twice, once `with` values', `@compose "./theme.less"; @compose "./theme.less" with { @primary: red; } ${read}`, 'b: red']
  ])('%s', async (_name, entry, css) => {
    const result = await render(entry, [other]);
    expect(result.errors).toEqual([]);
    expect(result.css).toContain(css);
  });

  it('`@forward` gives a Sass stylesheet no name, so two may end alike', async () => {
    const directory = project([]);
    for (const [name, source] of [['a/_theme.scss', '.a { b: c; }'], ['b/_theme.scss', '.b { b: c; }'], ['entry.scss', '@forward "a/theme"; @forward "b/theme";']] as const) {
      fs.mkdirSync(path.dirname(path.join(directory, name)), { recursive: true });
      fs.writeFileSync(path.join(directory, name), source, 'utf8');
    }
    const css = await new Compiler().render(path.join(directory, 'entry.scss'));
    expect(css.replace(/\s+/g, ' ').trim()).toBe('.a { b: c; } .b { b: c; }');
  });

  it('`@theme > .m();` is an error that names the call', async () => {
    const { errors } = await render('@compose "./other/lib.less"; .a { @lib > .lift(); }', [['other/lib.less', '.lift() { c: d; }']]);
    expect(errors).toEqual(['"lib.lift" could not be evaluated: expected `@lib.lift(…);`, with no `>`']);
  });
});
