/**
 * A `@plugin` function that FAILS must never fail quietly.
 *
 * Before this contract existed, a throwing plugin function was folded into the
 * generic "registered function could not produce a value" path: the call was
 * re-emitted verbatim, compilation continued, and nothing was reported — not
 * even with `suppressWarnings: false` and `breakOnError: false`. That silence
 * hid a completely broken plugin surface across an entire real-world corpus.
 *
 * The contract asserted here:
 *   a) `breakOnError: true` (the default) aborts, naming the function and throw;
 *   b) `breakOnError: false` still records an attributable warning;
 *   c) the call is never emitted verbatim with nothing said;
 *   d) the diagnostic points at the real call site, not a placeholder position.
 */
import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import { Compiler } from '../../src/index.js';
import lessPlugin from '@jesscss/plugin-less';
import jsPlugin from '@jesscss/plugin-js';
import { lessCompatPlugin, type NativeLessPlugin } from '@jesscss/plugin-less-compat';
import { corpusReadRoot, resolveLessTestDataRoot } from '../test-utils.js';

const tempDirs: string[] = [];

function makeProject(pluginSource: string, styleSource: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-plugin-diag-'));
  tempDirs.push(dir);
  fs.writeFileSync(path.join(dir, 'p.js'), pluginSource, 'utf8');
  const entry = path.join(dir, 'main.less');
  fs.writeFileSync(entry, styleSource, 'utf8');
  return { dir, entry };
}

function makeCompiler(dir: string) {
  return new Compiler({
    compile: {
      plugins: [
        lessPlugin(),
        jsPlugin({ jsReadRoot: dir, runtimeApi: 'less' }),
        lessCompatPlugin()
      ]
    },
    language: { less: { math: 0 } }
  });
}

const THROWING_PLUGIN = 'functions.add(\'boom\', function () { throw new Error(\'PLUGIN_EXPLODED\'); });';

describe('@plugin function failures are never silent', () => {
  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails loudly with breakOnError, naming the function and the throw', async () => {
    const { dir, entry } = makeProject(
      THROWING_PLUGIN,
      '@plugin "./p";\n.a {\n  width: boom(1);\n}\n'
    );
    const result = await makeCompiler(dir).renderToResult(entry, {
      suppressWarnings: true,
      breakOnError: true
    });

    expect(result.css).toBe('');
    const failure = result.errors.find(e => e.code === 'plugin/function-threw');
    expect(failure, `expected a plugin/function-threw error, got ${JSON.stringify(result.errors.map(e => e.code))}`)
      .toBeDefined();
    expect(failure!.reason).toContain('boom');
    expect(failure!.reason).toContain('PLUGIN_EXPLODED');
  }, 30000);

  it('records an attributable warning when errors are collected instead', async () => {
    const { dir, entry } = makeProject(
      THROWING_PLUGIN,
      '@plugin "./p";\n.a {\n  width: boom(1);\n}\n'
    );
    const result = await makeCompiler(dir).renderToResult(entry, {
      suppressWarnings: false,
      breakOnError: false
    });

    const warning = result.warnings.find(w => w.code === 'plugin/function-threw');
    expect(warning, `expected a plugin/function-threw warning, got ${JSON.stringify(result.warnings.map(w => w.code))}`)
      .toBeDefined();
    expect(warning!.message).toContain('boom');
    expect(warning!.reason).toContain('PLUGIN_EXPLODED');
  }, 30000);

  it('collects function-mode plugin errors without leaking an unhandled rejection', async () => {
    const { dir, entry } = makeProject(
      THROWING_PLUGIN,
      '@plugin "./p";\n.a {\n  width: boom(1);\n}\n'
    );
    const result = await new Compiler({
      compile: {
        plugins: [
          lessPlugin(),
          jsPlugin({ jsReadRoot: dir, runtimeApi: 'less' }),
          lessCompatPlugin()
        ],
        functionMode: 'error'
      },
      language: { less: { math: 0 } }
    }).renderToResult(entry, {
      suppressWarnings: true,
      breakOnError: false
    });

    const failure = result.errors.find(e => e.code === 'plugin/function-threw');
    expect(failure, `expected a plugin/function-threw error, got ${JSON.stringify(result.errors.map(e => e.code))}`)
      .toBeDefined();
    expect(failure!.reason).toContain('PLUGIN_EXPLODED');
    expect(result.warnings.find(w => w.code === 'plugin/function-threw')).toBeUndefined();
  }, 30000);

  it('never emits the failed call verbatim without saying anything', async () => {
    const { dir, entry } = makeProject(
      THROWING_PLUGIN,
      '@plugin "./p";\n.a {\n  width: boom(1);\n}\n'
    );
    const result = await makeCompiler(dir).renderToResult(entry, {
      suppressWarnings: false,
      breakOnError: false
    });

    /*
     * The call may be preserved so the rest of the sheet still compiles, but
     * preserving it silently is exactly the failure mode under test.
     */
    if (result.css.includes('boom(')) {
      expect(
        [...result.errors, ...result.warnings].some(d => d.code === 'plugin/function-threw'),
        'a preserved plugin call must be accompanied by a plugin/function-threw diagnostic'
      ).toBe(true);
    }
    expect(result.errors.length + result.warnings.length).toBeGreaterThan(0);
  }, 30000);

  /* Ledger P23: a preserved call is written as authored, keyword included. */
  it('writes a failed call out as written, keyword arguments included', async () => {
    const { dir, entry } = makeProject(
      THROWING_PLUGIN,
      '@plugin "./p";\n.a {\n  width: boom(@x: 1, 2);\n}\n'
    );
    const result = await makeCompiler(dir).renderToResult(entry, {
      suppressWarnings: true,
      breakOnError: false
    });

    expect(result.css).toContain('width: boom(@x: 1, 2);');
  }, 30000);

  it('points the diagnostic at the real call site, not a placeholder position', async () => {
    const { dir, entry } = makeProject(
      THROWING_PLUGIN,

      /* `boom(1)` sits on line 4, after the value's `width: `. */
      '@plugin "./p";\n\n.a {\n  width: boom(1);\n}\n'
    );
    const result = await makeCompiler(dir).renderToResult(entry, {
      suppressWarnings: false,
      breakOnError: false
    });

    const warning = result.warnings.find(w => w.code === 'plugin/function-threw');
    expect(warning).toBeDefined();
    expect(warning!.filePath).toBe(entry);
    expect(warning!.line).toBe(4);

    /* Not the 1:1 placeholder a position-less diagnostic would carry. */
    expect(warning!.column).toBeGreaterThan(1);
  }, 30000);

  /*
   * NaN has no CSS spelling. Unchecked, it reached the compiler as `null`,
   * which reads as a declined call. It is a fault in the plugin, named
   * at the call.
   */
  it.each(['NaN', 'Infinity'])('reports a %s result at the call site instead of dropping or re-emitting the call', async (result) => {
    const { dir, entry } = makeProject(
      `functions.add('bad', function () { return ${result}; });`,
      '@plugin "./p";\n\n.a {\n  width: bad(1);\n  height: 1px;\n}\n'
    );
    const outcome = await makeCompiler(dir).renderToResult(entry, { suppressWarnings: true, breakOnError: true });

    expect(outcome.css).toBe('');
    const failure = outcome.errors.find(e => e.code === 'plugin/function-threw');
    expect(failure, `expected plugin/function-threw, got ${JSON.stringify(outcome.errors.map(e => e.code))}`).toBeDefined();
    expect(failure!.reason).toContain('bad');
    expect(failure!.reason).toMatch(/NaN|Infinity/);
    expect(failure!.line).toBe(4);
    expect(failure!.column).toBeGreaterThan(1);
  }, 30000);

  it('reports a NaN result from an in-process plugin the same way', async () => {
    const plugin = {
      install(api: { functions: { functionRegistry: { add(name: string, fn: () => unknown): void } } }) {
        api.functions.functionRegistry.add('bad', () => Number.NaN);
      }
    };
    const compiler = new Compiler({ compile: { plugins: [lessPlugin(), lessCompatPlugin({ plugins: [plugin] })] } });
    await expect(compiler.renderString('.a {\n  width: bad(1);\n}\n', { language: 'less' }))
      .rejects.toThrow(expect.objectContaining({ code: 'plugin/function-threw', line: 2 }));
  });

  it('surfaces a plugin that cannot be loaded at its own @plugin statement', async () => {
    const { dir, entry } = makeProject(
      'throw new Error(\'PLUGIN_LOAD_EXPLODED\');',
      '@plugin "./p";\n.a { color: red; }\n'
    );
    const result = await makeCompiler(dir).renderToResult(entry, {
      suppressWarnings: true,
      breakOnError: false
    });

    const failure = result.errors.find(e => e.code === 'plugin/load-failed');
    expect(failure, `expected plugin/load-failed, got ${JSON.stringify(result.errors.map(e => e.code))}`)
      .toBeDefined();
    expect(failure!.reason).toContain('PLUGIN_LOAD_EXPLODED');
  }, 30000);

  it('reports what a plugin says through less.logger', async () => {
    const { dir, entry } = makeProject(
      'functions.add(\'shout\', function () { less.logger.warn(\'SOMETHING_IS_WRONG\'); return new tree.Anonymous(\'ok\'); });',
      '@plugin "./p";\n.a { width: shout(); }\n'
    );
    const result = await makeCompiler(dir).renderToResult(entry, {
      suppressWarnings: false,
      breakOnError: false
    });

    const logged = result.warnings.find(w => w.code === 'plugin/log');
    expect(logged, `expected plugin/log, got ${JSON.stringify(result.warnings.map(w => w.code))}`).toBeDefined();
    expect(logged!.reason).toContain('SOMETHING_IS_WRONG');
    expect(result.css).toContain('width: ok');
  }, 30000);
});

describe('the less-compat tree shim', () => {
  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('hands a sandboxed @plugin an escaped string as an escaped tree.Quoted and writes one back unquoted', async () => {
    const { dir, entry } = makeProject(
      [
        'functions.add(\'describe\', function (...args) {',
        '  return args.map(({ type, quote, value, escaped }) => type === \'Quoted\'',
        '    ? `Quoted(${quote}${value}${quote} escaped=${escaped})`',
        '    : `${type}(${value})`).join(\' \');',
        '});',
        'functions.add(\'wrap\', function ({ value }) { return new tree.Quoted(\'"\', value, true); });'
      ].join('\n'),
      '@plugin "./p";\n@v: ~"a b";\n.a { x: describe(~"x", ~\'q\', e("y"), @v, escape("z")); y: wrap(z); }\n'
    );
    const result = await makeCompiler(dir).renderToResult(entry, {
      suppressWarnings: true,
      breakOnError: true
    });

    expect(result.errors).toEqual([]);
    expect(result.css).toContain('x: Quoted("x" escaped=true) Quoted(\'q\' escaped=true) Quoted("y" escaped=true) Quoted("a b" escaped=true) Anonymous(z);');
    expect(result.css).toContain('y: z;');
  }, 30000);

  /*
   * A map declaration reaches a sandboxed plugin as the `tree.Anonymous` reading
   * aid legacy helpers expect (`.value` is its CSS text), but handing it back
   * unchanged returns the typed value it stands for: bootstrap's `theme-color`
   * returns a map colour that `darken()` and `color-yiq` then read as a colour.
   * It came back as raw text, so `darken(theme-color(primary), 15%)` was written
   * out uncomputed.
   */
  it('hands back a map value a sandboxed @plugin returns unchanged as the typed value it carried', async () => {
    const { dir, entry } = makeProject(
      [
        'functions.add(\'pick\', function (map, { value: key }) {',
        '  const rule = map.ruleset.rules.find(r => r.name === key);',
        '  return rule.eval(this.context).value;',
        '});',
        'functions.add(\'text\', function (map, { value: key }) {',
        '  const rule = map.ruleset.rules.find(r => r.name === key);',
        '  return `${rule.value.type}:${rule.value.value}`;',
        '});'
      ].join('\n'),
      '@plugin "./p";\n@blue: #007bff;\n@colors: { primary: @blue; gap: 576px; };\n.a { b: darken(pick(@colors, primary), 15%); c: pick(@colors, gap) * 2; d: text(@colors, gap); }\n'
    );
    const result = await makeCompiler(dir).renderToResult(entry, { suppressWarnings: true, breakOnError: true });

    expect(result.errors).toEqual([]);
    expect(result.css).toBe('.a {\n  b: #0056b3;\n  c: 1152px;\n  d: Anonymous:576px;\n}\n');
  }, 30000);

  /*
   * A six-digit hex has no alpha pair: it is opaque, not `parseInt('', 16)`
   * (NaN). The alpha is read inside the plugin, where the engine's own handling
   * of a NaN result cannot hide it.
   */
  it('builds an opaque tree.Color from six- and three-digit hex', async () => {
    const { dir, entry } = makeProject(
      [
        'functions.add(\'six\', () => new tree.Color(\'b8daff\'));',
        'functions.add(\'three\', () => new tree.Color(\'fc0\'));',
        'functions.add(\'alphas\', () => `${new tree.Color(\'b8daff\').alpha} ${new tree.Color(\'fc0\').alpha} ${new tree.Color(\'b8daff80\').alpha}`);'
      ].join('\n'),
      '@plugin "./p";\n.a { b: six(); c: three(); d: alphas(); }\n'
    );
    const result = await makeCompiler(dir).renderToResult(entry, { suppressWarnings: true, breakOnError: true });

    expect(result.errors).toEqual([]);
    expect(result.css).toBe('.a {\n  b: #b8daff;\n  c: #ffcc00;\n  d: 1 1 0.5019607843137255;\n}\n');
  }, 30000);

  it('exposes tree.Variable.prototype.find and a real this.context', async () => {
    const { dir, entry } = makeProject(
      [
        'functions.add(\'pick\', function ({ value: key }) {',
        '  const { frames, importantScope } = this.context;',
        '  if (!Array.isArray(importantScope)) { throw new Error(\'no importantScope\'); }',
        '  const map = tree.Variable.prototype.find(frames, frame => {',
        '    const { value } = frame.variable(\'@map\') || {};',
        '    return value === undefined ? undefined : value.eval(this.context);',
        '  });',
        '  for (const rule of map.ruleset.rules) {',
        '    if (rule.eval(this.context).name === key) { return rule.value; }',
        '  }',
        '  return new tree.Quoted(\'"\');',
        '});'
      ].join('\n'),
      '@plugin "./p";\n@map: { sm: 576px; lg: 992px; };\n.a { width: pick(lg); }\n'
    );
    const result = await makeCompiler(dir).renderToResult(entry, {
      suppressWarnings: false,
      breakOnError: false
    });

    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([
      expect.objectContaining({ code: 'deprecation/less-plugin' })
    ]);
    expect(result.css).toContain('width: 992px');
  }, 30000);

  it('passes a comma-list map through defaulted, positional, and named mixin parameters as a tree.Value', async () => {
    const { dir, entry } = makeProject(
      [
        'function listToMap({ value: list } = { value: [] }) {',
        '  const map = {};',
        '  list.forEach(({ value: item } = {}) => {',
        '    if (Array.isArray(item)) {',
        '      const [{ value: key }, value] = item;',
        '      map[key] = value;',
        '    }',
        '  });',
        '  return map;',
        '}',
        'functions.add(\'breakpoint-min\', function ({ value: name }, breakpoints) {',
        '  return listToMap(breakpoints)[name];',
        '});'
      ].join('\n'),
      [
        '@import "./variables";',
        '@import "./mixins";',
        '#responsive();',
        '#responsive(@explicit-breakpoints);',
        '#responsive(@breakpoints: @named-breakpoints);'
      ].join('\n')
    );
    fs.writeFileSync(path.join(dir, 'variables.less'),
      [
        '@grid-breakpoints: xs 0, sm 576px, md 768px;',
        '@explicit-breakpoints: xs 0, sm 640px, md 800px;',
        '@named-breakpoints: xs 0, sm 704px, md 896px;'
      ].join('\n'), 'utf8');
    fs.writeFileSync(path.join(dir, 'mixins.less'), [
      '@plugin "./p";',
      '#media-up(@name, @content, @breakpoints: @grid-breakpoints) {',
      '  @min: breakpoint-min(@name, @breakpoints);',
      '  .result { width: @min; }',
      '}',
      '#responsive(@breakpoints: @grid-breakpoints) {',
      '  #media-up(sm, { color: red; }, @breakpoints);',
      '  #media-up(md, { color: blue; }, @breakpoints);',
      '}'
    ].join('\n'), 'utf8');
    for (const collapseNesting of [false, true]) {
      const result = await makeCompiler(dir).renderToResult(entry, {
        suppressWarnings: true,
        breakOnError: false,
        output: { collapseNesting }
      });

      expect(result.errors).toEqual([]);
      expect(result.warnings.find(w => w.code === 'plugin/function-threw')).toBeUndefined();
      expect(result.css).toContain('width: 576px');
      expect(result.css).toContain('width: 768px');
      expect(result.css).toContain('width: 640px');
      expect(result.css).toContain('width: 800px');
      expect(result.css).toContain('width: 704px');
      expect(result.css).toContain('width: 896px');
      expect(result.css).not.toContain('breakpoint-min(');
    }
  }, 30000);

  it('retains a defaulted comma-list map for the first plugin declared inside the selected mixin', async () => {
    const { dir, entry } = makeProject(
      [
        'functions.add(\'breakpoint-min\', function ({ value: name }, { value: list }) {',
        '  for (const { value: item } of list) {',
        '    if (item[0].value === name) { return item[1]; }',
        '  }',
        '});'
      ].join('\n'),
      [
        '@grid-breakpoints: xs 0, sm 576px;',
        '@first-breakpoints: xs 0, sm 640px;',
        '@final-breakpoints: xs 0, sm 704px;',
        '@pattern-breakpoints: xs 0, sm 896px;',
        '@multi-breakpoints: xs 0, sm 1024px;',
        '.media-up(@breakpoints: @grid-breakpoints) {',
        '  @plugin "./p";',
        '  .result { width: breakpoint-min(sm, @breakpoints); }',
        '}',
        '.media-up();',
        '.media-up(@breakpoints: @first-breakpoints, @breakpoints: @final-breakpoints);',
        '.pattern(red, @breakpoints) {',
        '  @plugin "./p";',
        '  .pattern-result { width: breakpoint-min(sm, @breakpoints); }',
        '}',
        '.pattern(red, @pattern-breakpoints);',
        '.multi(@breakpoints) {',
        '  @plugin "./p";',
        '  .multi-one { width: breakpoint-min(sm, @breakpoints); }',
        '}',
        '.multi(@breakpoints) {',
        '  @plugin "./p";',
        '  .multi-two { width: breakpoint-min(sm, @breakpoints); }',
        '}',
        '.multi(@multi-breakpoints);'
      ].join('\n')
    );
    for (const collapseNesting of [false, true]) {
      const result = await makeCompiler(dir).renderToResult(entry, {
        suppressWarnings: true,
        breakOnError: false,
        output: { collapseNesting }
      });

      expect(result.errors).toEqual([]);
      expect(result.warnings.find(w => w.code === 'plugin/function-threw')).toBeUndefined();
      expect(result.css).toContain('width: 576px');
      expect(result.css).toContain('width: 704px');
      expect(result.css).toContain('width: 896px');
      expect(result.css.match(/width: 1024px/g)).toHaveLength(2);
      expect(result.css).not.toContain('width: 640px');
      expect(result.css).not.toContain('breakpoint-min(');
    }
  }, 30000);

  it('keeps typed list semantics and authored bytes independent of an unrelated plugin', async () => {
    const pluginSource = 'functions.add("noop", function () { return new tree.Anonymous("ok"); });';
    const body = [
      '@layout-map: alpha,',
      '  beta;',
      '@default-list: caller-a, caller-b, caller-c;',
      '@space-list: 1 2 3;',
      '@comma-list: 1, 2, 3;',
      '#ordered(@left; @right) when (@left < @right) {',
      '  .guard-order { result: preserved; }',
      '}',
      '#layout(@value) {',
      '  .layout {',
      '    value: @value;',
      '    length: length(@value);',
      '    second: extract(@value, 2);',
      '  }',
      '}',
      '#scope() {',
      '  @default-list: def-a, def-b;',
      '  #default-only(@value: @default-list) {',
      '    .default-only {',
      '      value: @value;',
      '      length: length(@value);',
      '      second: extract(@value, 2);',
      '    }',
      '  }',
      '  #defaults(@explicit; @from-scope: @default-list; @from-prior: @explicit) {',
      '    .defaults {',
      '      scope-value: @from-scope;',
      '      scope-length: length(@from-scope);',
      '      prior-value: @from-prior;',
      '      prior-length: length(@from-prior);',
      '    }',
      '  }',
      '  #default-only();',
      '  #defaults(@layout-map);',
      '}',
      '#ordered(@space-list; @comma-list);',
      '#layout(@layout-map);',
      '#scope();'
    ].join('\n');
    const plain = makeProject(pluginSource, body);
    const withPlugin = makeProject(pluginSource, `@plugin "./p";\n${body}`);

    for (const collapseNesting of [false, true]) {
      const options = {
        suppressWarnings: true,
        output: { collapseNesting }
      };
      const control = await makeCompiler(plain.dir).renderToResult(plain.entry, options);
      const candidate = await makeCompiler(withPlugin.dir).renderToResult(withPlugin.entry, options);

      expect(candidate.errors).toEqual([]);
      expect(candidate.css).toBe(control.css);
      expect(candidate.css).toContain('result: preserved');
      expect(candidate.css).toContain('value: alpha,\n    beta');
      expect(candidate.css).toContain('length: 2');
      expect(candidate.css).toContain('second: beta');
      expect(candidate.css).toContain('scope-value: def-a, def-b');
      expect(candidate.css).toContain('scope-length: 2');
      expect(candidate.css).toContain(
        '.default-only {\n  value: def-a, def-b;\n  length: 2;\n  second: def-b;\n}'
      );
      expect(candidate.css).toContain('prior-value: alpha,\n    beta');
      expect(candidate.css).toContain('prior-length: 2');
      expect(candidate.css).not.toContain('caller-a');
    }
  }, 30000);

  it('refuses an unsupported tree member with an attributable error', async () => {
    const { dir, entry } = makeProject(
      'functions.add(\'nope\', function () { return new tree.Media(); });',
      '@plugin "./p";\n.a { width: nope(); }\n'
    );
    const result = await makeCompiler(dir).renderToResult(entry, {
      suppressWarnings: true,
      breakOnError: false
    });

    /* A tree node beyond the function-plugin value surface is the A12 non-goal. */
    const refusal = result.errors.find(e => e.code === 'plugin/unsupported-feature');
    expect(refusal, `expected plugin/unsupported-feature, got ${JSON.stringify(result.errors.map(e => e.code))}`)
      .toBeDefined();
    expect(refusal!.message).toBe('Plugin "p.js" uses tree.Media, which is not supported');
    expect(refusal!.line).toBe(2);
  }, 30000);

  it('refuses a hook reached from a file the plugin requires, at its @plugin statement', async () => {
    const { dir, entry } = makeProject(
      'require("./file-manager");',
      '.a { color: red; }\n@plugin "./p";\n'
    );
    fs.writeFileSync(path.join(dir, 'file-manager.js'), 'module.exports = new less.FileManager();', 'utf8');

    const result = await makeCompiler(dir).renderToResult(entry, { suppressWarnings: true, breakOnError: false });

    const refusal = result.errors.find(e => e.code === 'plugin/unsupported-feature');
    expect(refusal, `expected plugin/unsupported-feature, got ${JSON.stringify(result.errors.map(e => e.code))}`)
      .toBeDefined();
    expect(refusal!.message).toBe('Plugin "p.js" uses less.FileManager, which is not supported');
    expect(refusal!.filePath).toBe(entry);
    expect(refusal!.line).toBe(2);
  }, 30000);

  /*
   * jess#300: an at-rule is a statement, not a value, so `less.atrule()` (the
   * 4.x factory for `tree.AtRule`) is outside the function-plugin value surface
   * and refused as the A12 tree-API non-goal, at the call.
   */
  it('refuses a plugin function that builds an at-rule (less.atrule) at its call', async () => {
    const { dir, entry } = makeProject(
      'functions.add(\'test-atrule\', function (name, value) { return less.atrule(name.value, value.value); });',
      '@plugin "./p";\n\ntest-atrule("@charset"; \'"utf-8"\');\n.a { b: 1; }\n'
    );

    const result = await makeCompiler(dir).renderToResult(entry, { suppressWarnings: true, breakOnError: false });

    const refusal = result.errors.find(e => e.code === 'plugin/unsupported-feature');
    expect(refusal, `expected plugin/unsupported-feature, got ${JSON.stringify(result.errors.map(e => e.code))}`)
      .toBeDefined();
    expect(refusal!.message).toBe('Plugin "p.js" uses tree.AtRule, which is not supported');
    expect(refusal!.fix).toContain('At-rules are statements, not values.');
    expect(refusal!.filePath).toBe(entry);
    expect(refusal!.line).toBe(3);
  }, 30000);

  it('registers @plugin functions declared in an imported file', async () => {
    const { dir, entry } = makeProject(
      'functions.add(\'answer\', function () { return new tree.Dimension(42, \'px\'); });',
      '@import "./_fns";\n.a { width: answer(); }\n'
    );
    fs.writeFileSync(path.join(dir, '_fns.less'), '@plugin "./p";\n', 'utf8');

    const result = await makeCompiler(dir).renderToResult(entry, {
      suppressWarnings: false,
      breakOnError: false
    });

    expect(result.errors).toEqual([]);
    expect(result.css).toContain('width: 42px');
  }, 30000);
});

/*
 * The Less 4 plugin-manager hook ABI (visitors, pre/post-processors, file
 * managers) is a deliberate v5 non-goal. The corpus fixtures that exercise it
 * stay skipped or expected-failing in all-less.test.ts; this pins WHY they
 * fail: the plugin is refused with a diagnostic naming the native replacement.
 */
describe('legacy Less plugin-manager hooks in the corpus fixtures', () => {
  const testData = resolveLessTestDataRoot();

  it('refuses tests-unit/plugin-preeval at its @plugin statement, naming the missing visitor API', async () => {
    const entry = path.join(testData, 'tests-unit/plugin-preeval/plugin-preeval.less');
    const result = await new Compiler({
      compile: {
        plugins: [lessPlugin(), jsPlugin({ jsReadRoot: corpusReadRoot(testData), runtimeApi: 'less' }), lessCompatPlugin()]
      }
    }).renderToResult(entry, { suppressWarnings: true, breakOnError: false });

    const refusal = result.errors.find(e => e.code === 'plugin/unsupported-feature');
    expect(refusal, `expected plugin/unsupported-feature, got ${JSON.stringify(result.errors.map(e => e.code))}`)
      .toBeDefined();
    expect(refusal!.message).toBe('Plugin "plugin-preeval.js" uses less.visitors, which is not supported');
    expect(refusal!.fix).toContain('no visitor API');

    /* The sandbox knows no source; the refusal is attributed to the `@plugin` statement. */
    expect(refusal!.filePath).toBe(entry);
    expect(refusal!.line).toBe(1);
  }, 30000);

  /*
   * `@plugin "clean-css"` resolves to the clean-css library itself (jess has no
   * 4.x `less-plugin-` name-prefix lookup). Its relative requires load in the
   * sandbox; the Node built-in it reaches for next is refused.
   */
  it('refuses tests-unit/plugin-module at the clean-css library\'s Node built-in require', async () => {
    const entry = path.join(testData, 'tests-unit/plugin-module/plugin-module.less');
    const result = await new Compiler({
      compile: {
        plugins: [lessPlugin(), jsPlugin({ jsReadRoot: corpusReadRoot(testData), runtimeApi: 'less' }), lessCompatPlugin()]
      }
    }).renderToResult(entry, { suppressWarnings: true, breakOnError: false });

    const failure = result.errors.find(e => e.code === 'plugin/load-failed');
    expect(failure, `expected plugin/load-failed, got ${JSON.stringify(result.errors.map(e => e.code))}`)
      .toBeDefined();
    expect(failure!.reason).toContain('require("http") is not supported');
    expect(failure!.filePath).toBe(entry);
  }, 30000);

  /*
   * These fixtures name their plugin through the lessc `--plugin` path option
   * (`language.less.plugin` in styles.config.cjs), which is not a jess option.
   * The plugin files live beside the corpus in a less.js checkout; passed
   * in-process — as less.render's `plugins` option passes them — each is refused.
   */
  const lessTestPlugins = path.resolve(testData, '../less/test/plugins');
  const isNativeLessPlugin = (value: unknown): value is NativeLessPlugin =>
    typeof value === 'object' && value !== null && 'install' in value && typeof value.install === 'function';
  const hookFixtures: Array<[string, string, string, string]> = [
    ['tests-config/visitorPlugin/visitor.less', 'visitor', 'less.visitors', 'no visitor API'],
    ['tests-config/preProcessorPlugin/preProcessor.less', 'preprocess', 'pluginManager.addPreProcessor()', 'pre-processors'],
    ['tests-config/filemanagerPlugin/filemanager.less', 'filemanager', 'less.environment', '@jesscss/plugin-node-modules']
  ];

  const postprocess = path.join(lessTestPlugins, 'postprocess/index.cjs');
  it.skipIf(!fs.existsSync(postprocess))('writes what the postProcessorPlugin fixture expects', async () => {
    const plugin: unknown = createRequire(import.meta.url)(postprocess);
    if (!isNativeLessPlugin(plugin)) {
      throw new Error(`${postprocess} does not export a Less plugin`);
    }
    for (const plugins of [[lessPlugin({ plugins: [plugin] })], [lessPlugin(), lessCompatPlugin({ plugins: [plugin] })]]) {
      const result = await new Compiler({ compile: { plugins } })
        .renderToResult(path.join(testData, 'tests-config/postProcessorPlugin/postProcessor.less'), { suppressWarnings: true });
      expect(result.css).toBe(fs.readFileSync(path.join(testData, 'tests-config/postProcessorPlugin/postProcessor.css'), 'utf8'));
    }
  });

  for (const [fixture, pluginDir, feature, replacement] of hookFixtures) {
    const pluginFile = path.join(lessTestPlugins, pluginDir, 'index.cjs');
    it.skipIf(!fs.existsSync(pluginFile))(`refuses the ${fixture} plugin with plugin/unsupported-feature`, async () => {
      const plugin: unknown = createRequire(import.meta.url)(pluginFile);
      if (!isNativeLessPlugin(plugin)) {
        throw new Error(`${pluginFile} does not export a Less plugin`);
      }
      const result = await new Compiler({
        compile: { plugins: [lessPlugin(), lessCompatPlugin({ plugins: [plugin] })] }
      }).renderToResult(path.join(testData, fixture), { suppressWarnings: true, breakOnError: false });

      const refusal = result.errors.find(e => e.code === 'plugin/unsupported-feature');
      expect(refusal, `expected plugin/unsupported-feature, got ${JSON.stringify(result.errors.map(e => e.code))}`)
        .toBeDefined();
      expect(refusal!.message).toContain(feature);
      expect(refusal!.fix).toContain(replacement);
      expect(result.css).toBe('');
    }, 30000);
  }
});
