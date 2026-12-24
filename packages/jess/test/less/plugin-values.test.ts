import { afterAll, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import jsPlugin from '@jesscss/plugin-js';
import lessPlugin from '@jesscss/plugin-less';
import { lessCompatPlugin, type NativeLessPlugin } from '@jesscss/plugin-less-compat';
import { Compiler } from '../../src/index.js';

/*
 * A Less function plugin reads and returns the same values however it is
 * loaded: by `@plugin` in the stylesheet (the script sandbox), or passed to the
 * compiler as an object. One plugin file, both ways, one expected result.
 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-plugin-values-'));
const pluginFile = path.join(dir, 'plugin.cjs');

/** What `fn()` returns, and the CSS value it is written as. */
const RESULTS: ReadonlyArray<readonly [name: string, body: string, css: string]> = [
  ['expression', 'new tree.Expression([new tree.Dimension(1, "px"), new tree.Dimension(2, "px")])', '1px 2px'],
  ['value', 'new tree.Value([new tree.Dimension(1, "px"), new tree.Keyword("b")])', '1px, b'],
  ['expression-in-value', 'new tree.Value([new tree.Expression([new tree.Dimension(1, "px"), new tree.Dimension(2, "px")]), new tree.Keyword("b")])', '1px 2px, b'],
  ['expression-in-expression', 'new tree.Expression([new tree.Expression([1, 2]), 3])', '1 2 3'],

  /* A plugin's own array is a comma list, whatever it holds and wherever it stands. */
  ['array', '[new tree.Dimension(1, "px"), new tree.Dimension(2, "px")]', '1px, 2px'],
  ['array-of-strings', '["Arial", "sans-serif"]', 'Arial, sans-serif'],
  ['array-of-numbers', '[1, 2]', '1, 2'],
  ['array-of-one', '["a"]', 'a'],
  ['array-with-gaps', '[1, null, 2]', '1, , 2'],
  ['array-of-arrays', '[[1, 2], [3, 4]]', '1, 2, 3, 4'],
  ['array-of-expressions', '[new tree.Expression([1, 2]), 3]', '1 2, 3'],
  ['array-in-value', 'less.value([[1, 2], "a"])', '1, 2, a'],
  ['script-values', 'less.expression([1, 2, "x"])', '1 2 x'],
  ['async-list', 'Promise.resolve(less.expression([1, 2]))', '1 2'],
  ['plain-object', '({ type: "Expression", value: [{ type: "Dimension", value: 1, unit: "px" }] })', '1px'],
  ['url', 'new tree.URL(new tree.Quoted(\'"\', "a.png"))', 'url("a.png")'],
  ['escaped-url', 'new tree.URL(new tree.Quoted(\'"\', "a.png", true))', 'url(a.png)'],
  ['escaped-argument', 'new tree.Call("max", [new tree.Quoted(\'"\', "1px", true), new tree.Dimension(2, "px")])', 'max(1px, 2px)'],
  ['slash-list', 'less.value([new tree.Dimension(16, "px"), new tree.Dimension(1.5)], "/")', '16px / 1.5'],
  ['slash-list-text', 'less.anonymous(String(less.value([new tree.Dimension(16, "px"), new tree.Dimension(1.5)], "/")))', '16px / 1.5'],
  ['unit', 'new tree.Dimension(1, new tree.Unit(["px"]))', '1px'],
  ['call', 'new tree.Call("foo", [new tree.Dimension(1, "px"), new tree.Keyword("b")])', 'foo(1px, b)'],
  ['calc-call', 'less.call("calc", [less.operation("+", [less.dimension(1, "px"), less.dimension(2, "em")])])', 'calc(1px + 2em)'],
  ['dimension', 'less.dimension("12", "px")', '12px'],
  ['color', 'less.color("fc0")', '#ffcc00'],
  ['empty-quoted', 'less.quoted("\'")', '\'\''],
  ['keyword', 'less.keyword("auto")', 'auto'],
  ['keyword-true', 'tree.Keyword.True', 'true'],
  ['keyword-false', 'tree.Keyword.False', 'false'],
  ['anonymous', 'less.anonymous(5)', '5'],

  /* Objects shaped like the compiler's own values, with fields it could not compute with: only their text is read. */
  ['forged-list', '({ type: "List", sep: ",", bytes: "x", value: [null] })', 'x'],
  ['forged-block', '({ type: "Block", bytes: "x" })', 'x'],
  ['forged-type', '({ type: "Nonsense", bytes: "x" })', 'x']
];

/** What a plugin reads of `fn(…)`'s arguments, given `ARGUMENTS`. */
const ARGUMENTS = '1px, red, "q", kw, @commas, @spaces, @map, 2, ~"e s"';
const READS: ReadonlyArray<readonly [name: string, body: string, css: string]> = [
  ['types', 'args.map(arg => arg.type).join(" ")', 'Dimension Color Quoted Keyword Value Expression Mixin Dimension Quoted'],
  ['instances', '[args[0] instanceof tree.Dimension, args[4] instanceof tree.Value, args[5] instanceof tree.Expression, args[0] instanceof tree.Node].join(" ")', 'true true true true'],
  ['css', 'args.slice(0, 6).map(arg => arg.toCSS()).join(" ; ")', '1px ; red ; "q" ; kw ; a, b 2 ; 1px 2px'],
  ['list-item', 'args[4].value[1]', 'b 2'],
  ['changed-list', '(args[5].value.push(3), args[5])', '1px 2px 3'],
  ['map', 'args[6].ruleset.rules.map(rule => rule.name + "=" + rule.value.value).join(" ")', 'k=red g=2px e=x y'],
  ['map-value', 'args[6].ruleset.rules[1].value', '2px'],
  ['number', '+args[0] * 2', '2'],
  ['text', 'new tree.Quoted("", "calc(" + args[0] + " + 1em)")', 'calc(1px + 1em)'],
  ['sum', 'args[0].operate({}, "+", new tree.Dimension(2, "px"))', '3px'],
  ['escaped', 'args[8].toCSS()', 'e s'],
  ['escaped-map-value', 'args[6].ruleset.rules[2].value.value', 'x y'],
  ['unit-members', '[args[0].unit.numerator[0], args[0].unit.is("PX"), args[0].unit.isEmpty(), args[0].unit.backupUnit, args[7].unit.isEmpty(), args[7].unit.numerator.length].join(" ")', 'px true false px true 0'],
  ['unit-text', '[args[0].unit + "x", `${args[0].unit}`, args[0].unit == "px", args[7].unit == ""].join(" ")', 'pxx px true true'],
  ['unit-passed-on', 'new tree.Dimension(args[7].value * 4, args[0].unit)', '8px']
];

/** What is not a value: `fn()`, and what its refusal says it returned. */
const REFUSED: ReadonlyArray<readonly [name: string, body: string, what: string]> = [
  ['ruleset', 'new tree.Ruleset(null, [new tree.Declaration("a", "b")])', 'a ruleset'],
  ['detached', 'less.detachedruleset(less.ruleset(null, []))', 'a detached ruleset'],
  ['declaration', 'new tree.Declaration("a", "b")', 'a declaration'],
  ['ruleset-in-list', 'less.value([1, less.detachedruleset()])', 'a detached ruleset'],
  ['shaped-at-rule', '({ type: "AtRule", name: "@media" })', 'a tree.AtRule node'],
  ['object', '({ a: 1 })', 'an object that is not a tree node']
];

/** What a function cannot build at all: `fn()`, and the plugin feature its refusal names. */
const UNSUPPORTED: ReadonlyArray<readonly [name: string, body: string, feature: string]> = [
  ['at-rule', 'less.atrule("@media")', 'tree.AtRule'],
  ['selectors', 'new tree.Ruleset([".a"], [])', 'tree.Ruleset with selectors']
];

fs.writeFileSync(pluginFile, `module.exports = { install(less, manager, functions) {
  const { tree } = less;
  ${[...RESULTS, ...READS, ...REFUSED, ...UNSUPPORTED].map(([name, body]) => `functions.add('fn-${name}', (...args) => ${body});`).join('\n  ')}
  functions.add('fn-sparse', () => new Array(3));
  functions.add('fn-built-in', function (name, arg) {
    return this.context.pluginManager.less.functions.functionRegistry.get(name.value)(arg);
  });
  const variable = (context, name) => {
    const found = context.frames[0].variable(name.value);
    return found === null ? new tree.Keyword('none') : found.value;
  };
  functions.add('fn-variable', function (name) { return variable(this.context, name); });
  functions.add('fn-variable-eval', function (name) { return new tree.Variable(name.value).eval(this.context); });
  functions.add('fn-important', function () {
    this.context.importantScope[this.context.importantScope.length - 1].important = '!important';
    return new tree.Keyword('b');
  });
  functions.add('fn-file', function () { return new tree.Anonymous(this.currentFileInfo.filename.split(/[\\\\/]/).pop()); });
  functions.add('fn-late-plugin', function () { this.context.pluginManager.addPlugin({}); });
  functions.add('fn-late-function', function () { this.context.pluginManager.less.functions.functionRegistry.add('x', () => 1); });
  const log = () => {
    less.logger.info('said info');
    less.logger.warn('said warn');
    return new tree.Keyword('b');
  };
  functions.add('fn-log', log);
  functions.add('fn-log-later', () => new Promise(resolve => setTimeout(resolve, 1)).then(log));
  functions.add('fn-reject', async () => { throw new Error('rejected'); });
  functions.add('fn-reject-later', () => new Promise(resolve => setTimeout(resolve, 1)).then(() => { throw new Error('rejected'); }));
  functions.add('fn-nan-item', () => less.expression([1, NaN]));
  functions.add('fn-nodes', () => Object.keys(tree).sort().join(' '));
  functions.add('fn-factories', () => Object.keys(less).filter(name => typeof less[name] === 'function').sort().join(' '));
} };
`);
fs.copyFileSync(pluginFile, path.join(dir, 'plugin.js'));

const isNativeLessPlugin = (value: unknown): value is NativeLessPlugin =>
  typeof value === 'object' && value !== null && 'install' in value;

const loadPlugin = (): NativeLessPlugin => {
  const plugin: unknown = createRequire(import.meta.url)(pluginFile);
  if (!isNativeLessPlugin(plugin)) {
    throw new Error('not a plugin');
  }
  return plugin;
};

const sandbox = jsPlugin({ jsReadRoot: dir, runtimeApi: 'less' });
const LOADED = [
  { way: '@plugin', statement: '@plugin "./plugin";', label: 'plugin.js', compiler: new Compiler({ compile: { plugins: [lessPlugin(), sandbox, lessCompatPlugin()] } }) },
  { way: 'the plugins option', statement: '', label: 'plugins[0]', compiler: new Compiler({ compile: { plugins: [lessPlugin(), lessCompatPlugin({ plugins: [loadPlugin()] })] } }) }
];

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe.each(LOADED)('a function plugin loaded by $way', ({ statement, label, compiler }) => {
  let entries = 0;
  const renderBody = (body: string, breakOnError = false) => {
    const entry = path.join(dir, `${label}-${entries++}.less`);
    fs.writeFileSync(entry, `${statement}\n@commas: a, b 2; @spaces: 1px 2px; @map: { k: red; g: 2px; e: ~"x y"; };\n${body}\n`);
    return compiler.renderToResult(entry, { suppressWarnings: true, breakOnError });
  };
  const render = (call: string) => renderBody(`.a { v: ${call}; }`);

  it.each(RESULTS)('writes the value %s returns', async (name, _body, css) => {
    const result = await render(`fn-${name}()`);
    expect(result.errors).toEqual([]);
    expect(result.css).toBe(`.a {\n  v: ${css};\n}\n`);
  }, 30000);

  it.each(READS)('hands a function its arguments as tree nodes: %s', async (name, _body, css) => {
    const result = await render(`fn-${name}(${ARGUMENTS})`);
    expect(result.errors).toEqual([]);
    expect(result.css).toBe(`.a {\n  v: ${css};\n}\n`);
  }, 30000);

  it('hands back a list built-in functions can read', async () => {
    expect((await render('length(fn-expression())')).css).toContain('v: 2;');
    expect((await render('extract(fn-value(), 2)')).css).toContain('v: b;');
  }, 30000);

  it('hands back an array as a list, to built-in functions and to interpolation', async () => {
    expect((await render('length(fn-array-of-strings())')).css).toContain('v: 2;');
    expect((await render('extract(fn-array-of-strings(), 2)')).css).toContain('v: sans-serif;');
    expect((await renderBody('@x: fn-array-of-strings(); .a { v: "@{x}"; }')).css).toContain('v: "Arial, sans-serif";');
  }, 30000);

  it('reads an array with no items set as a list of empty ones', async () => {
    const { css, errors } = await render('length(fn-sparse())');
    expect(errors).toEqual([]);
    expect(css).toContain('v: 3;');
  }, 30000);

  it.each(REFUSED)('refuses a %s result, which is no value', async (name, _body, what) => {
    const { css, errors } = await render(`fn-${name}()`);
    expect(errors.map(({ code, message, line }) => ({ code, message, line }))).toEqual([
      { code: 'plugin/invalid-result', message: `Function "fn-${name}" returned ${what}, which is not a value`, line: 3 }
    ]);
    expect(errors[0]?.reason).toContain(`"${label}"`);
    expect(css).not.toContain('[object');
  }, 30000);

  it.each(['ruleset', 'detached', 'declaration'])('refuses a %s result called as a statement', async (name) => {
    const { errors } = await renderBody(`.a { fn-${name}(); }`);
    expect(errors.map(({ code, line }) => ({ code, line }))).toEqual([{ code: 'plugin/invalid-result', line: 3 }]);
  }, 30000);

  it('does not call a detached ruleset a function returned', async () => {
    const { errors } = await renderBody('@r: fn-detached();\n.a { @r(); }');
    expect(errors.map(({ code, line }) => ({ code, line }))).toEqual([{ code: 'eval/type-mismatch', line: 4 }]);
  }, 30000);

  it.each(UNSUPPORTED)('refuses the %s a function builds', async (name, _body, feature) => {
    const { errors } = await render(`fn-${name}()`);
    expect(errors.map(({ code, message, line }) => ({ code, message, line }))).toEqual([
      { code: 'plugin/unsupported-feature', message: `Plugin "${label}" uses ${feature}, which is not supported`, line: 3 }
    ]);
  }, 30000);

  /* `breakOnError: false` collects (ledger P45): the rest of the sheet is still checked. */
  it('goes on after a refused result, and reports each call once', async () => {
    const { errors, warnings } = await renderBody('.m() { a: fn-object(); }\n.a { .m(); .m(); b: fn-at-rule(); }\n.b { fn-ruleset(); c: fn-nan-item(); }');
    expect(errors.map(({ code, line }) => ({ code, line })).sort((a, b) => a.line - b.line)).toEqual([
      { code: 'plugin/invalid-result', line: 3 },
      { code: 'plugin/unsupported-feature', line: 4 },
      { code: 'plugin/invalid-result', line: 5 }
    ]);
    expect(warnings.map(({ code, line }) => ({ code, line }))).toContainEqual({ code: 'plugin/function-threw', line: 5 });
  }, 30000);

  it('stops at a refused result with breakOnError', async () => {
    const { css, errors } = await renderBody('.a { a: fn-object(); }', true);
    expect(css).toBe('');
    expect(errors.map(({ code, line }) => ({ code, line }))).toEqual([{ code: 'plugin/invalid-result', line: 3 }]);
  }, 30000);

  /*
   * A value still pending when another one fails has no reader. Its rejection
   * must not end the process: the script sandbox's for `@plugin`, the host's
   * for a plugin passed as an object.
   */
  it.each([
    ['another declaration', '.a { v: CALL; w: @nope; }'],
    ['its own list', '.a { v: CALL @nope; }'],
    ['its own call', '.a { v: mix(CALL, @nope) foo(CALL, @nope); }'],
    ['an operation', '.a { v: (CALL + @nope); }'],
    ['a guard', '.a when (CALL = @nope) { v: w; }'],
    ['an each() body', 'each(1 2, { .x-@{value} { v: CALL; w: @nope; } });'],
    ['a selector', '@s: CALL; .a-@{s}, .b-@{nope} { v: w; }'],
    ['a media query', '@media (min-width: CALL) and (max-width: @nope) { .a { v: w; } }']
  ])('compiles on after a call left pending by an error in %s', async (_where, body) => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      for (const name of ['fn-reject', 'fn-reject-later']) {
        const { errors } = await renderBody(body.replaceAll('CALL', `${name}()`), true);
        expect(errors.map(({ code, reason }) => ({ code, reason }))).toEqual([{ code: 'resolve/name-not-found', reason: expect.stringContaining('nope') }]);
        expect(await render('fn-expression()')).toMatchObject({ css: '.a {\n  v: 1px 2px;\n}\n', errors: [] });
        await new Promise(resolve => setTimeout(resolve, 5));
        expect(errors).toHaveLength(1);
      }
    } finally {
      process.off('unhandledRejection', unhandled);
    }
    expect(unhandled).not.toHaveBeenCalled();
  }, 30000);

  it('passes a map on to a built-in function', async () => {
    const { css, errors } = await renderBody('.a { l: fn-built-in(length, @map); m: fn-built-in(isruleset, @map); n: fn-built-in(isruleset, 1px); }');
    expect(errors).toEqual([]);
    expect(css).toBe('.a {\n  l: 1;\n  m: true;\n  n: false;\n}\n');
  }, 30000);

  it('reads the variables where it is called, through this.context', async () => {
    const { css, errors } = await renderBody('@x: 1px; .m(@x) { v: fn-variable("@x"); w: fn-variable-eval("@x"); }\n.a { v: fn-variable("@x"); .m(2px); .b { @x: 3px; v: fn-variable("@x"); } u: fn-variable("@nope"); }');
    expect(errors).toEqual([]);
    expect(css).toBe('.a {\n  v: 1px;\n  v: 2px;\n  w: 2px;\n  .b {\n    v: 3px;\n  }\n  u: none;\n}\n');
  }, 30000);

  it('makes its declaration important through this.context.importantScope', async () => {
    const { css, errors } = await render('fn-important()');
    expect(errors).toEqual([]);
    expect(css).toBe('.a {\n  v: b !important;\n}\n');
  }, 30000);

  it('says which file it is called from', async () => {
    const { css } = await render('fn-file()');
    expect(css).toMatch(/v: [\w.[\]-]+-\d+\.less;/);
  }, 30000);

  it('refuses plugins and functions added while a function runs, through this.context', async () => {
    const { warnings } = await renderBody('.a { a: fn-late-plugin(); b: fn-late-function(); }');
    expect(warnings.filter(w => w.code === 'plugin/function-threw').map(w => w.reason)).toEqual([
      expect.stringContaining('can only be added while the plugin loads'),
      expect.stringContaining('can only be added while the plugin loads')
    ]);
  }, 30000);

  it.each(['fn-log', 'fn-log-later'])('reports what %s says through less.logger at the call', async (name) => {
    const { css, warnings } = await render(`${name}()`);
    expect(css).toBe('.a {\n  v: b;\n}\n');
    expect(warnings.filter(w => w.code === 'plugin/log').map(({ line, reason }) => ({ line, reason }))).toEqual([
      { line: 3, reason: expect.stringContaining('said warn') }
    ]);
  }, 30000);

  it('reports a list item that is no CSS number at the call', async () => {
    const { warnings } = await render('fn-nan-item()');
    expect(warnings.find(w => w.code === 'plugin/function-threw')?.reason).toContain('"fn-nan-item" is NaN, which has no CSS spelling.');
  }, 30000);

  it('offers the same tree nodes and factories', async () => {
    const nodes = 'Anonymous Assignment Call Color Comment Declaration DetachedRuleset Dimension Expression Keyword Mixin Negative Nil Node Operation Paren Property Quoted Ruleset URL UnicodeDescriptor Unit Value Variable';
    expect((await render('fn-nodes()')).css).toContain(`v: ${nodes};`);
    const { css } = await render('fn-factories()');
    for (const node of nodes.split(' ')) {
      expect(css).toMatch(new RegExp(`\\b${node.toLowerCase()}\\b`));
    }
  }, 30000);
});

it('reports each different error at one place, and the same one once', async () => {
  const thrower: NativeLessPlugin = {
    install(_less, _manager, functions) {
      functions.add('fail', (value: { value: number }) => {
        throw new Error(`no ${value.value}`);
      });
    }
  };
  const compiler = new Compiler({ compile: { plugins: [lessPlugin(), lessCompatPlugin({ plugins: [thrower] })] } });
  const { errors } = await compiler.renderToResult(
    { filePath: path.join(dir, 'fail.less'), source: 'each(1 2 2, { .x-@{index} { v: fail(@value); } });', language: 'less' },
    { suppressWarnings: true, compile: { breakOnError: false, functionMode: 'error' } }
  );
  expect(errors.map(({ reason }) => /no \d/.exec(reason)?.[0])).toEqual(['no 1', 'no 2']);
});
