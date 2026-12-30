import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Compiler } from '../src/index.js';
import lessPlugin from '@jesscss/plugin-less';

/**
 * Ledger R19 (owner 2026-11-30): a `.less` mixin body reads its caller's
 * variable only when its own definition chain has none, and only in a legacy
 * document. Unset, `allowCallerScope` is on in a legacy document and off in a
 * modern one (`@use`, `@compose`, `@expose`, ledger P36); an explicit value
 * always wins. The mode of the document that DEFINES the mixin decides.
 */

const tempDirs: string[] = [];

afterEach(() => {
  for (const directory of tempDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function project(...files: Array<[name: string, source: string]>): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-caller-scope-'));
  tempDirs.push(directory);
  for (const [name, source] of files) {
    fs.writeFileSync(path.join(directory, name), source, 'utf8');
  }
  return directory;
}

/** `#less` is a trusted built-in module; no script runtime is involved. */
function compiler(collapseNesting: boolean): Compiler {
  const created = new Compiler({ output: { collapseNesting } });
  created['createJsPluginProxy'] = () => undefined;
  return created;
}

const CALLER_ONLY = '.m() { v: @x; }\n.y { @x: 1; .m(); }\n';
const BOTH = '@x: 0;\n.m() { v: @x; }\n.y { @x: 1; .m(); }\n';

describe.each([true, false])('Less caller scope default (R19), collapseNesting: %s', (collapseNesting) => {
  const less = (source: string, allowCallerScope?: boolean) => compiler(collapseNesting).renderString(source, {
    extension: '.less',
    ...(allowCallerScope === undefined ? {} : { config: { compile: { allowCallerScope } } })
  });

  it('legacy, unset: the body reads the caller when its definition chain has no binding', async () => {
    await expect(less(CALLER_ONLY)).resolves.toBe('.y {\n  v: 1;\n}\n');
  });

  it('legacy, unset: the definition chain wins over the caller', async () => {
    await expect(less(BOTH)).resolves.toBe('.y {\n  v: 0;\n}\n');
  });

  it.each(['@use "#less";', '@expose z;\n@z: 1;'])('modern (%s), unset: the body does not read the caller', async (directive) => {
    await expect(less(`${directive}\n${CALLER_ONLY}`)).rejects.toMatchObject({ code: 'resolve/name-not-found' });
  });

  it('modern, explicit true: the body reads the caller', async () => {
    await expect(less(`@use "#less";\n${CALLER_ONLY}`, true)).resolves.toBe('.y {\n  v: 1;\n}\n');
  });

  it('legacy, explicit false: the body does not read the caller', async () => {
    await expect(less(CALLER_ONLY, false)).rejects.toMatchObject({ code: 'resolve/name-not-found' });
  });

  it('legacy, strict: strict counts as an explicit false', async () => {
    await expect(compiler(collapseNesting).renderString(CALLER_ONLY, { extension: '.less', config: { compile: { strict: true } } }))
      .rejects.toMatchObject({ code: 'resolve/name-not-found' });
  });

  it('a legacy partial imported into a modern document keeps its caller read', async () => {
    const directory = project(
      ['legacy.less', '.m() { v: @x; }\n'],
      ['entry.less', '@use "#less";\n@import "./legacy.less";\n.y { @x: 1; .m(); }\n']
    );
    await expect(compiler(collapseNesting).render(path.join(directory, 'entry.less'))).resolves.toBe('.y {\n  v: 1;\n}\n');
  });

  it('a modern partial imported into a legacy document stays hermetic', async () => {
    const directory = project(
      ['modern.less', '@use "#less";\n.m() { v: @x; }\n'],
      ['entry.less', '@import "./modern.less";\n.y { @x: 1; .m(); }\n']
    );
    await expect(compiler(collapseNesting).render(path.join(directory, 'entry.less')))
      .rejects.toMatchObject({ code: 'resolve/name-not-found' });
  });
});

describe.each([true, false])('Less caller scope default (R19), more sources of the mode and the option, collapseNesting: %s', (collapseNesting) => {
  const NOT_FOUND = { code: 'resolve/name-not-found' };
  const V1 = '.y {\n  v: 1;\n}\n';

  /** A compiler whose `.less` files go through `lessPlugin(options)`. */
  const withPlugin = (options: Parameters<typeof lessPlugin>[0]) => {
    const created = new Compiler({ output: { collapseNesting }, compile: { plugins: [lessPlugin(options)] } });
    created['createJsPluginProxy'] = () => undefined;
    return created;
  };
  const less = (source: string, config?: Record<string, unknown>) => compiler(collapseNesting).renderString(source, {
    extension: '.less',
    ...(config === undefined ? {} : { config })
  });
  const entry = (...files: Array<[name: string, source: string]>) =>
    compiler(collapseNesting).render(path.join(project(...files), 'entry.less'));

  it.each(['@-use "#less";', '@-expose z;\n@z: 1;'])('modern via the dashed spelling (%s), unset: no caller read', async (directive) => {
    await expect(less(`${directive}\n${CALLER_ONLY}`)).rejects.toMatchObject(NOT_FOUND);
  });

  it.each(['@compose', '@-compose'])('modern via %s, unset: no caller read', async (directive) => {
    await expect(entry(['t.less', '@t: 1;\n'], ['entry.less', `${directive} "./t.less";\n${CALLER_ONLY}`])).rejects.toMatchObject(NOT_FOUND);
  });

  it('modern via a @use written after the mixin, unset: no caller read', async () => {
    await expect(less(`${CALLER_ONLY}@use "#less";\n`)).rejects.toMatchObject(NOT_FOUND);
  });

  it('moduleMode: \'modern\' puts a document with no directive in modern mode', async () => {
    await expect(less(CALLER_ONLY, { language: { less: { moduleMode: 'modern' } } })).rejects.toMatchObject(NOT_FOUND);
  });

  it('language.less: an explicit false turns the read off in a legacy document', async () => {
    await expect(less(CALLER_ONLY, { language: { less: { allowCallerScope: false } } })).rejects.toMatchObject(NOT_FOUND);
  });

  it('language.less: an explicit true turns the read on in a modern document', async () => {
    await expect(less(`@use "#less";\n${CALLER_ONLY}`, { language: { less: { allowCallerScope: true } } })).resolves.toBe(V1);
  });

  it('styles.config compile: an explicit false turns the read off in a legacy document', async () => {
    await expect(entry(['styles.config.cjs', 'module.exports = { compile: { allowCallerScope: false } };\n'], ['entry.less', CALLER_ONLY]))
      .rejects.toMatchObject(NOT_FOUND);
  });

  it('styles.config language.less: an explicit true turns the read on in a modern document', async () => {
    await expect(entry(
      ['styles.config.cjs', 'module.exports = { language: { less: { allowCallerScope: true } } };\n'],
      ['entry.less', `@use "#less";\n${CALLER_ONLY}`]
    )).resolves.toBe(V1);
  });

  it('plugin options: an explicit false turns the read off in a legacy document', async () => {
    await expect(withPlugin({ allowCallerScope: false }).renderString(CALLER_ONLY, { extension: '.less' })).rejects.toMatchObject(NOT_FOUND);
  });

  it('plugin options: an explicit true turns the read on in a modern document', async () => {
    await expect(withPlugin({ allowCallerScope: true }).renderString(`@use "#less";\n${CALLER_ONLY}`, { extension: '.less' })).resolves.toBe(V1);
  });

  it('plugin strict counts as an explicit false', async () => {
    await expect(withPlugin({ strict: true }).renderString(CALLER_ONLY, { extension: '.less' })).rejects.toMatchObject(NOT_FOUND);
  });

  it('plugin strict with an explicit allowCallerScope: true reads the caller', async () => {
    await expect(withPlugin({ strict: true, allowCallerScope: true }).renderString(CALLER_ONLY, { extension: '.less' })).resolves.toBe(V1);
  });

  it('plugin strict sets the rest of the strict bundle too (unitMode: \'strict\')', async () => {
    await expect(withPlugin({ strict: true }).renderString('.a { w: 1px + 1em; }\n', { extension: '.less' }))
      .rejects.toMatchObject({ code: 'eval/invalid-unit-arithmetic' });
  });

  const DETACHED = '@dr: { v: @x; };\n.y { @x: 1; @dr(); }\n';
  const LOOKUP = '.mk() { @r: @x; }\n.y { @x: 1; v: .mk()[@r]; }\n';

  it.each([['a detached ruleset', DETACHED], ['a value-position lookup .mk()[@r]', LOOKUP]])('legacy, unset: %s reads the caller', async (_name, source) => {
    await expect(less(source)).resolves.toBe(V1);
  });

  it.each([['a detached ruleset', DETACHED], ['a value-position lookup .mk()[@r]', LOOKUP]])('modern, unset: %s does not read the caller', async (_name, source) => {
    await expect(less(`@use "#less";\n${source}`)).rejects.toMatchObject(NOT_FOUND);
  });
});

/**
 * DESIGN-DECISIONS C19(3): the most specific place that sets `strict` decides
 * it, and the plugin's options are the lowest place (C19(2)). So a `strict:
 * false` in the compile settings, in `language.less` or in a `styles.config`
 * cancels a plugin-level `strict: true`, for the caller read and the unit sum.
 */
describe.each([true, false])('a more specific strict: false cancels plugin strict (C19), collapseNesting: %s', (collapseNesting) => {
  const UNIT_SUM = '.a { w: 1px + 1em; }\n';
  const strictPlugin = () => {
    const created = new Compiler({ output: { collapseNesting }, compile: { plugins: [lessPlugin({ strict: true })] } });
    created['createJsPluginProxy'] = () => undefined;
    return created;
  };
  const expected = { caller: '.y {\n  v: 1;\n}\n', unit: '.a {\n  w: calc(1px + 1em);\n}\n' };
  const sources = { caller: CALLER_ONLY, unit: UNIT_SUM };

  describe.each(['caller', 'unit'] as const)('%s', (which) => {
    it('compile strict: false', async () => {
      await expect(strictPlugin().renderString(sources[which], { extension: '.less', config: { compile: { strict: false } } }))
        .resolves.toBe(expected[which]);
    });

    it('language.less strict: false', async () => {
      await expect(strictPlugin().renderString(sources[which], { extension: '.less', config: { language: { less: { strict: false } } } }))
        .resolves.toBe(expected[which]);
    });

    it('styles.config strict: false', async () => {
      const directory = project(['styles.config.cjs', 'module.exports = { compile: { strict: false } };\n'], ['entry.less', sources[which]]);
      await expect(strictPlugin().render(path.join(directory, 'entry.less'))).resolves.toBe(expected[which]);
    });
  });
});

/**
 * Ledger R20 (owner 2026-12-01): a mixin name follows R19's two passes. A call
 * looks in its definition scope first, and reaches a mixin defined where the
 * body is called only under `allowCallerScope` (legacy and unset, or explicit
 * `true`) and only when the definition scope has none of that name.
 */
describe.each([true, false])('Less caller-scope mixin names (R20), collapseNesting: %s', (collapseNesting) => {
  const NOT_FOUND = { code: 'resolve/name-not-found' };
  const V1 = '.y {\n  v: 1;\n}\n';
  const DETACHED = '@dr: { .k(); };\n.y { .k() { v: 1; } @dr(); }\n';
  const BODY = '.m() { .k(); }\n.y { .k() { v: 1; } .m(); }\n';
  const less = (source: string, config?: Record<string, unknown>) => compiler(collapseNesting).renderString(source, {
    extension: '.less',
    ...(config === undefined ? {} : { config })
  });

  describe.each([['a detached ruleset', DETACHED], ['a mixin body', BODY]])('%s', (_name, source) => {
    it('legacy, unset: reaches the caller\'s mixin', async () => {
      await expect(less(source)).resolves.toBe(V1);
    });

    it('modern, unset: does not reach the caller\'s mixin', async () => {
      await expect(less(`@use "#less";\n${source}`)).rejects.toMatchObject(NOT_FOUND);
    });

    it('modern, explicit true: reaches the caller\'s mixin', async () => {
      await expect(less(`@use "#less";\n${source}`, { compile: { allowCallerScope: true } })).resolves.toBe(V1);
    });

    it('legacy, explicit false: does not reach the caller\'s mixin', async () => {
      await expect(less(source, { compile: { allowCallerScope: false } })).rejects.toMatchObject(NOT_FOUND);
    });

    it('legacy, strict: does not reach the caller\'s mixin', async () => {
      await expect(less(source, { compile: { strict: true } })).rejects.toMatchObject(NOT_FOUND);
    });

    it('legacy, unset: a definition-scope mixin wins over the caller\'s', async () => {
      await expect(less(`.k() { v: 0; }\n${source}`)).resolves.toBe('.y {\n  v: 0;\n}\n');
    });
  });

  const LOOKUP = '@dr: { w: .k()[@r]; };\n.y { .k() { @r: 1; } @dr(); }\n';

  it('legacy, unset: a value lookup .k()[@r] reaches the caller\'s mixin', async () => {
    await expect(less(LOOKUP)).resolves.toBe('.y {\n  w: 1;\n}\n');
  });

  it('modern, unset: a value lookup .k()[@r] does not reach the caller\'s mixin', async () => {
    await expect(less(`@use "#less";\n${LOOKUP}`)).rejects.toMatchObject(NOT_FOUND);
  });
});

describe.each([true, false])('.scss mixin names are hermetic when unset (R20), collapseNesting: %s', (collapseNesting) => {
  const SCSS = '@mixin m { @include k; }\n.y { @mixin k { v: 1; } @include m; }\n';
  const scss = (config?: Record<string, unknown>) => new Compiler({ output: { collapseNesting } }).renderString(SCSS, {
    extension: '.scss',
    ...(config === undefined ? {} : { config })
  });

  it('unset: an @include in a mixin body does not reach the caller\'s mixin', async () => {
    await expect(scss()).rejects.toMatchObject({ code: 'resolve/name-not-found' });
  });

  it('explicit true: it does', async () => {
    await expect(scss({ language: { scss: { allowCallerScope: true } } })).resolves.toBe('.y {\n  v: 1;\n}\n');
  });
});

/**
 * R20, second pass by MATCH (orchestrator reading, notes § R20): the caller's
 * mixins are a separate set, dispatched only when the definition chain selects
 * nothing — no candidate, none of the right arity or pattern, or every guard
 * false. A definition-chain `default()` is a selection.
 */
describe.each([true, false])('R20 two passes by match, collapseNesting: %s', (collapseNesting) => {
  const NOT_FOUND = { code: 'resolve/name-not-found' };
  const out = (v: string) => `.y {\n  v: ${v};\n}\n`;
  const shape = (def: string, call: string, caller: string) => `${def}\n@dr: { ${call} };\n.y { ${caller} @dr(); }\n`;
  const less = (source: string, config?: Record<string, unknown>) => compiler(collapseNesting).renderString(source, {
    extension: '.less',
    ...(config === undefined ? {} : { config })
  });
  const rows = [
    ['P3 both define .k()', shape('.k() { v: def; }', '.k();', '.k() { v: caller; }'), 'def'],
    ['P4 definition arity mismatch', shape('.k(@a) { v: def; }', '.k();', '.k() { v: caller; }'), 'caller'],
    ['P4b definition arity mismatch, caller takes the argument', shape('.k() { v: def; }', '.k(1);', '.k(@a) { v: caller; }'), 'caller'],
    ['P5 definition guard false', shape('.k() when (false) { v: def; }', '.k();', '.k() { v: caller; }'), null],
    ['P6 definition default() selects', shape('.k() when (default()) { v: def-default; }', '.k();', '.k() when (true) { v: caller; }'), 'def-default'],
    ['P6b caller default() selects', shape('.k() when (false) { v: def; }', '.k();', '.k() when (default()) { v: caller-default; }'), null],
    ['P8 #ns.k() defined in both', shape('#ns { .k() { v: def; } }', '#ns.k();', '#ns { .k() { v: caller; } }'), 'def']
  ] as const;

  it.each(rows)('legacy, unset: %s', async (_name, source, v) => {
    await expect(less(source)).resolves.toBe(v === null ? '' : out(v)); // a guard that fails is an answer: the caller is not asked
  });

  it('R1 a (reference) import in the definition chain wins over the caller', async () => {
    const directory = project(
      ['lib.less', '.k() { v: lib; }\n'],
      ['entry.less', '@import (reference) "lib.less";\n@dr: { .k(); };\n.y { .k() { v: caller; } @dr(); }\n']
    );
    await expect(compiler(collapseNesting).render(path.join(directory, 'entry.less'))).resolves.toBe(out('lib'));
  });

  /* More than 8 statements in the frame, so its path heads are built and consulted. */
  const filler = Array.from({ length: 10 }, (_, i) => `.f${i} { a: ${i}; }`).join('\n');
  it.each([
    ['a static head', `${filler}\n#h { .k() { v: def; } }\n@dn: { #h.k(); };\n.y { #h { .k() { v: caller; } } @dn(); }\n`, 'def'],
    ['an interpolated head', `@n: h;\n${filler}\n.@{n} { .k() { v: def; } }\n@dn: { .h.k(); };\n.y { .h { .k() { v: caller; } } @dn(); }\n`, 'def'],
    ['no head in the definition chain', `${filler}\n@dn: { #h.k(); };\n.y { #h { .k() { v: caller; } } @dn(); }\n`, 'caller']
  ] as const)('a namespaced call past a large frame with %s', async (_name, source, v) => {
    await expect(less(source)).resolves.toBe(`${filler.replace(/\.f(\d) \{ a: (\d); \}/gu, '.f$1 {\n  a: $2;\n}')}\n${out(v)}`);
  });

  it('a namespaced call past a large frame whose head is published by a mixin call', async () => {
    const source = `.pub() { #h { .k() { v: def; } } }\n.pub();\n${filler}\n@dn: { #h.k(); };\n.y { #h { .k() { v: caller; } } @dn(); }\n`;
    await expect(less(source)).resolves.toBe(`${filler.replace(/\.f(\d) \{ a: (\d); \}/gu, '.f$1 {\n  a: $2;\n}')}\n${out('def')}`);
  });

  it('a namespaced call past a large frame whose interpolated head is published by a mixin call', async () => {
    const source = `@n: h;\n.pub() { #@{n} { .k() { v: def; } } }\n.pub();\n${filler}\n@dn: { #h.k(); };\n.y { #h { .k() { v: caller; } } @dn(); }\n`;
    await expect(less(source)).resolves.toBe(`${filler.replace(/\.f(\d) \{ a: (\d); \}/gu, '.f$1 {\n  a: $2;\n}')}\n${out('def')}`);
  });

  it('a namespaced call past a large frame whose head is published after its heads were built', async () => {
    const source = `#g { .k() { v: g; } }\n${filler}\n.a { #g.k(); }\n.pub() { #h { .k() { v: def; } } }\n.pub();\n@dn: { #h.k(); };\n.y { #h { .k() { v: caller; } } @dn(); }\n`;
    await expect(less(source)).resolves.toBe(`${filler.replace(/\.f(\d) \{ a: (\d); \}/gu, '.f$1 {\n  a: $2;\n}')}\n.a {\n  v: g;\n}\n${out('def')}`);
  });

  /* A `.jess` head reads a live binding, so it is resolved at each lookup, not once. */
  it('a .jess namespaced call past a large frame whose interpolated head reads a live binding', async () => {
    const source = `$n: a;\n${filler}\n#h-\${n} { .k() { v: def; } }\n.y { $ > #h-a > .k(); }\n$n: b;\n.w { $ > #h-b > .k(); }\n`;
    await expect(compiler(collapseNesting).renderString(source, { extension: '.jess' }))
      .resolves.toBe(`${filler.replace(/\.f(\d) \{ a: (\d); \}/gu, '.f$1 {\n  a: $2;\n}')}\n${out('def')}.w {\n  v: def;\n}\n`);
  });

  it('a namespaced call past a large frame whose head is imported', async () => {
    const directory = project(
      ['lib.less', '#h { .k() { v: lib; } }\n'],
      ['entry.less', `@import "lib.less";\n${filler}\n@dn: { #h.k(); };\n.y { #h { .k() { v: caller; } } @dn(); }\n`]
    );
    await expect(compiler(collapseNesting).render(path.join(directory, 'entry.less')))
      .resolves.toBe(`${filler.replace(/\.f(\d) \{ a: (\d); \}/gu, '.f$1 {\n  a: $2;\n}')}\n${out('lib')}`);
  });

  /*
   * A scoped interpolated head resolved at earlier lookups (two misses build
   * the resolution) is resolved again after a write to a scoped store it reads.
   */
  const vars = Array.from({ length: 10 }, (_, i) => `@g${i}: ${i};`).join(' ');
  it.each([
    ['LK4 an import into the frame', '@x: zz;\n#other { .k() {} }\n', `.y { ${vars} #other.k(); #other.k(); #@{x} { .k() { v: 1; } } @import "./vars.less"; #ns.k(); }\n`],
    ['LK4x an import over the frame\'s own variable', '#other { .k() {} }\n', `.y { @x: zz; ${vars} #other.k(); #other.k(); #@{x} { .k() { v: 1; } } @import "./vars.less"; #ns.k(); }\n`],
    ['LK4m an import into a mixin body', '@x: zz;\n#other { .k() {} }\n', `.m() { ${vars} #other.k(); #other.k(); #@{x} { .k() { v: 1; } } @import "./vars.less"; #ns.k(); }\n.y { .m(); }\n`]
  ] as const)('a namespaced call through an interpolated head after a variable is published: %s', async (_name, prelude, body) => {
    const directory = project(['vars.less', '@x: ns;\n'], ['entry.less', `${prelude}${body}`]);
    await expect(compiler(collapseNesting).render(path.join(directory, 'entry.less'))).resolves.toBe(out('1'));
  });

  const head = `${vars}\n#@{x} { .k(@v) { v: @v; } }\n`;
  const rules = (...rows: Array<[string, number]>) => rows.map(([s, v]) => `${s} {\n  v: ${v};\n}\n`).join('');
  it.each([
    ['IF1 an if() arm decided at execution', [['e.less', `.leak() { @c: true; }\n@x: zz;\n${head}.a { #zz.k(1); }\n.b { #zz.k(2); }\n.leak();\nif((@c), { @x: ns; });\n.z { #ns.k(3); }\n`]], rules(['.a', 1], ['.b', 2], ['.z', 3])],
    ['IF4 an if() arm decided at execution in a mixin body', [['e.less', `.leak() { @c: true; }\n.m() { @x: zz; ${head} #zz.k(1); #zz.k(2); .leak(); if((@c), { @x: ns; }); #ns.k(3); }\n.y { .m(); }\n`]], '.y {\n  v: 1;\n  v: 2;\n  v: 3;\n}\n'],
    ['XD2 an imported .jess scoped reassignment', [['s.jess', '$^x := ns;\n'], ['e.less', `@x: zz;\n${head}.a { #zz.k(1); }\n.b { #zz.k(2); }\n@import "./s.jess";\n.z { #ns.k(3); }\n`]], rules(['.a', 1], ['.b', 2], ['.z', 3])],
    ['a root import, then an import nested in a rule', [['r.less', '@x: ns;\n'], ['v.less', '@x: other;\n'], ['e.less', `@x: zz;\n@import "./r.less";\n${head}.a { #ns.k(1); }\n.b { #ns.k(2); }\n.z { @import "./v.less"; #ns.k(3); }\n`]], rules(['.a', 1], ['.b', 2], ['.z', 3])]
  ] as const)('a namespaced call through an interpolated head after a scoped write: %s', async (_name, files, expected) => {
    const directory = project(...files);
    await expect(compiler(collapseNesting).render(path.join(directory, 'e.less'))).resolves.toBe(expected);
  });

  /*
   * XD1. SCSS `!global` is `:=` on the live `$x` it names (ledger R6), and a Less
   * `@x` is a scoped/final read, which never reads a live cell (R5). So after the
   * import the head still resolves through `@x: zz`.
   */
  it('XD1 an imported SCSS !global is a live write a Less @x does not read', async () => {
    const entry = (tail: string): [string, string] => ['e.less', `@x: zz;\n${head}.a { #zz.k(1); }\n.b { #zz.k(2); }\n@import "./s.scss";\n${tail}`];
    const scss: [string, string] = ['s.scss', '$x: ns !global;\n'];
    await expect(compiler(collapseNesting).render(path.join(project(scss, entry('.z { #zz.k(3); }\n')), 'e.less')))
      .resolves.toBe(rules(['.a', 1], ['.b', 2], ['.z', 3]));
    await expect(compiler(collapseNesting).render(path.join(project(scss, entry('.z { #ns.k(3); }\n')), 'e.less')))
      .rejects.toMatchObject({ code: 'resolve/name-not-found', reason: expect.stringContaining('#ns .k()') });
  });

  /*
   * A head whose variable is bound to a computed value (a chain, a namespace
   * member) is resolved at every lookup: the value reads stores no write to
   * the head's frames reaches. The module decides `@y` in an if() arm.
   */
  const MODULE = '@y: zz;\n.leak() { @c: true; }\n.leak();\nif((@c), { @y: ns; });\n';
  const tail = (x: string) => `${vars}\n#@{${x}} { .k() { v: 1; } }\n.a { #zz.k(); }\n.b { #zz.k(); }\n`;
  it.each([
    ['B6 a namespace member', `@use "#less";\n@x: @m[@y];\n${tail('x')}@compose "./m.less" as m;\n.z { #ns.k(); }\n.w { v: @x; }\n`],
    ['B4 a chain to a composed member', `@use "#less";\n@x: @y;\n${tail('x')}@compose "./m.less" as *;\n.z { #ns.k(); }\n.w { v: @x; }\n`],
    ['B2 a composed member', `@use "#less";\n${tail('y')}@compose "./m.less" as *;\n.z { #ns.k(); }\n.w { v: @y; }\n`]
  ] as const)('a namespaced call through an interpolated head reading a computed value: %s', async (_name, entry) => {
    const directory = project(['m.less', MODULE], ['e.less', entry]);
    await expect(compiler(collapseNesting).render(path.join(directory, 'e.less'))).resolves.toBe(`${rules(['.a', 1], ['.b', 1], ['.z', 1])}.w {\n  v: ns;\n}\n`);
  });

  /*
   * X1: `.m()`'s calls reach `.y`'s head while `.y`'s `@x` is being evaluated,
   * so that read skips it and lands on the root `zz`; that resolution is not
   * kept. W4: the write lands on the root, a frame only the head's name walk
   * visited.
   */
  it('X1 a head resolved while its variable is excluded is not kept', async () => {
    const source = `@x: zz;\n.m() { #zz.k(); #zz.k(); @r: ns; }\n.y { @x: .m()[@r]; ${vars} #@{x} { .k() { v: 1; } } #ns.k(); #ns.k(); .w { v: @x; } }\n`;
    await expect(compiler(collapseNesting).renderString(source, { extension: '.less' }))
      .resolves.toBe(collapseNesting ? '.y {\n  v: 1;\n}\n.y .w {\n  v: ns;\n}\n' : '.y {\n  v: 1;\n  v: 1;\n  .w {\n    v: ns;\n  }\n}\n');
  });

  it('W4 a write to a frame the head read through its name walk', async () => {
    const directory = project(['s.jess', '.w() { $^x := ns; }\n'], ['e.less', `@import "./s.jess";\n@x: zz;\n.y { ${vars} #@{x} { .k() { v: 1; } } #zz.k(); #zz.k(); .w(); #ns.k(); }\n`]);
    await expect(compiler(collapseNesting).render(path.join(directory, 'e.less'))).resolves.toBe(collapseNesting ? out('1') : '.y {\n  v: 1;\n  v: 1;\n  v: 1;\n}\n');
  });

  it('R1 a reassign that supplied the head is replaced on the same frame', async () => {
    const directory = project(['s.jess', '.v() { $^x := zz; }\n.w() { $^x := ns; }\n'], ['e.less', `@import "./s.jess";\n@x: aa;\n.y { ${vars} .v(); #@{x} { .k() { v: 1; } } #zz.k(); #zz.k(); .w(); #ns.k(); }\n`]);
    await expect(compiler(collapseNesting).render(path.join(directory, 'e.less'))).resolves.toBe(collapseNesting ? out('1') : '.y {\n  v: 1;\n  v: 1;\n  v: 1;\n}\n');
  });

  /* A chain whose candidates all fail their guards emits nothing, whatever the caller chain lacks. */
  it.each([
    ['N1 one guarded candidate', '.m(@a) { .h() when (@a = 1) { x: 1; } .h(); }\n.y { .m(2); }\n', ''],
    ['N1b two guarded candidates', '.m(@a) { .h() when (@a = 1) { x: 1; } .h() when (@a = 2) { x: 2; } .h(); }\n.y { .m(3); }\n.z { .m(2); }\n', '.z {\n  x: 2;\n}\n'],
    ['N1c at the root, a namespaced call', '#ns { .h() when (false) { x: 1; } }\n.y { #ns.h(); }\n', ''],
    ['N1g a guard pair, neither matching', '.m(@a) { .h() when (@a = 1) { x: 1; } .h() when (@a = 2) { x: 2; } .h(); }\n.y { .m(3); }\n', ''],
    ['N1h at the root, a guarded ruleset', '.r when (false) { x: 1; }\n.y { .r(); }\n', ''],
    ['N1c in a body, a namespaced call', '.m() { #ns { .h() when (false) { x: 1; } } #ns.h(); }\n.y { .m(); }\n', ''],
    ['N1h in a body, a guarded ruleset', '.m() { .r when (false) { x: 1; } .r(); }\n.y { .m(); }\n', ''],
    ['M5 a detached ruleset called from a mixin', '@dr: { .h() when (false) { x: 1; } .h(); };\n.m() { @dr(); }\n.y { .m(); }\n', '']
  ] as const)('legacy, unset and explicit true: %s', async (_name, source, expected) => {
    await expect(less(source)).resolves.toBe(expected);
    await expect(less(source, { compile: { allowCallerScope: true } })).resolves.toBe(expected);
  });

  const ARITY = rows[1][1];
  it.each([
    ['modern', `@use "#less";\n${ARITY}`, undefined],
    ['explicit false', ARITY, { compile: { allowCallerScope: false } }],
    ['strict', ARITY, { compile: { strict: true } }]
  ] as const)('%s: a definition chain that selects nothing by arity is not-found', async (_name, source, config) => {
    await expect(less(source, config)).rejects.toMatchObject(NOT_FOUND);
  });

  it('modern: a definition chain whose guards are all false emits nothing, as any false guard does', async () => {
    await expect(less(`@use "#less";\n${rows[3][1]}`)).resolves.toBe('');
  });
});

/** A namespaced call takes the same two passes as a bare one (R19, R20). */
describe.each([true, false])('Less caller scope of a namespaced mixin (R19), collapseNesting: %s', (collapseNesting) => {
  const NOT_FOUND = { code: 'resolve/name-not-found' };
  const NS = '#ns { .m() { v: @x; } }\n.y { @x: 1; #ns.m(); }\n';
  const V1 = '.y {\n  v: 1;\n}\n';
  const less = (source: string, allowCallerScope?: boolean) => compiler(collapseNesting).renderString(source, {
    extension: '.less',
    ...(allowCallerScope === undefined ? {} : { config: { compile: { allowCallerScope } } })
  });

  it.each([
    ['#ns.m()', NS],
    ['#ns > .m()', '#ns { .m() { v: @x; } }\n.y { @x: 1; #ns > .m(); }\n'],
    ['.ns.m()', '.ns { .m() { v: @x; } }\n.y { @x: 1; .ns.m(); }\n'],
    ['an outer mixin\'s parameter', '#ns { .m() { v: @x; } }\n.o(@x) { #ns.m(); }\n.y { .o(1); }\n'],
    ['a member of the call', '#ns { .m() { v: @x; } }\n.y { @x: 1; v: #ns.m()[v]; }\n'],
    ['the caller\'s mixin (R20)', '#ns { .m() { .k(); } }\n.y { .k() { v: 1; } #ns.m(); }\n']
  ])('legacy: %s reads the caller when its definition chain has no binding', async (_name, source) => {
    await expect(less(source)).resolves.toBe(V1);
  });

  it('legacy: the definition chain wins, the namespace included', async () => {
    await expect(less(`@x: 0;\n${NS}`)).resolves.toBe('.y {\n  v: 0;\n}\n');
    await expect(less('#ns { @x: 0; .m() { v: @x; } }\n.y { @x: 1; #ns.m(); }\n')).resolves.toBe('.y {\n  v: 0;\n}\n');
  });

  it('modern, and an explicit false, do not read the caller; an explicit true does', async () => {
    await expect(less(`@use "#less";\n${NS}`)).rejects.toMatchObject(NOT_FOUND);
    await expect(less(NS, false)).rejects.toMatchObject(NOT_FOUND);
    await expect(less(`@use "#less";\n${NS}`, true)).resolves.toBe(V1);
  });
});
