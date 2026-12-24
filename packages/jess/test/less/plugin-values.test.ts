import { afterAll, describe, expect, it } from 'vitest';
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
  ['array', '[new tree.Dimension(1, "px"), new tree.Dimension(2, "px")]', '1px 2px'],
  ['array-in-value', 'less.value([[1, 2], "a"])', '1 2, a'],
  ['script-values', 'less.expression([1, 2, "x"])', '1 2 x'],
  ['async-list', 'Promise.resolve(less.expression([1, 2]))', '1 2'],
  ['plain-object', '({ type: "Expression", value: [{ type: "Dimension", value: 1, unit: "px" }] })', '1px'],
  ['url', 'new tree.URL(new tree.Quoted(\'"\', "a.png"))', 'url("a.png")'],
  ['call', 'new tree.Call("foo", [new tree.Dimension(1, "px"), new tree.Keyword("b")])', 'foo(1px, b)'],
  ['calc-call', 'less.call("calc", [less.operation("+", [less.dimension(1, "px"), less.dimension(2, "em")])])', 'calc(1px + 2em)'],
  ['dimension', 'less.dimension("12", "px")', '12px'],
  ['color', 'less.color("fc0")', '#ffcc00'],
  ['empty-quoted', 'less.quoted("\'")', '\'\''],
  ['keyword', 'less.keyword("auto")', 'auto'],
  ['anonymous', 'less.anonymous(5)', '5'],

  /* Objects shaped like the compiler's own values, with fields it could not compute with: only their text is read. */
  ['forged-list', '({ type: "List", sep: ",", bytes: "x", value: [null] })', 'x'],
  ['forged-block', '({ type: "Block", bytes: "x" })', 'x'],
  ['forged-type', '({ type: "Nonsense", bytes: "x" })', 'x']
];

/** What a plugin reads of `fn(…)`'s arguments, given `ARGUMENTS`. */
const ARGUMENTS = '1px, red, "q", kw, @commas, @spaces, @map';
const READS: ReadonlyArray<readonly [name: string, body: string, css: string]> = [
  ['types', 'args.map(arg => arg.type).join(" ")', 'Dimension Color Quoted Keyword Value Expression Mixin'],
  ['instances', '[args[0] instanceof tree.Dimension, args[4] instanceof tree.Value, args[5] instanceof tree.Expression, args[0] instanceof tree.Node].join(" ")', 'true true true true'],
  ['css', 'args.slice(0, 6).map(arg => arg.toCSS()).join(" ; ")', '1px ; red ; "q" ; kw ; a, b 2 ; 1px 2px'],
  ['list-item', 'args[4].value[1]', 'b 2'],
  ['changed-list', '(args[5].value.push(3), args[5])', '1px 2px 3'],
  ['map', 'args[6].ruleset.rules.map(rule => rule.name + "=" + rule.value.value).join(" ")', 'k=red g=2px'],
  ['map-value', 'args[6].ruleset.rules[1].value', '2px'],
  ['number', '+args[0] * 2', '2'],
  ['text', 'new tree.Quoted("", "calc(" + args[0] + " + 1em)")', 'calc(1px + 1em)'],
  ['sum', 'args[0].operate({}, "+", new tree.Dimension(2, "px"))', '3px']
];

/** What is not a value: `fn()`, and the feature its refusal names. */
const REFUSED: ReadonlyArray<readonly [name: string, body: string, feature: string]> = [
  ['ruleset', 'new tree.Ruleset(null, [new tree.Declaration("a", "b")])', 'tree.Ruleset as a value'],
  ['detached', 'less.detachedruleset(less.ruleset(null, []))', 'tree.DetachedRuleset as a value'],
  ['declaration', 'new tree.Declaration("a", "b")', 'tree.Declaration as a value'],
  ['ruleset-in-list', 'less.value([1, less.detachedruleset()])', 'tree.DetachedRuleset as a value'],
  ['shaped-at-rule', '({ type: "AtRule", name: "@media" })', 'tree.AtRule as a value'],
  ['at-rule', 'less.atrule("@media")', 'tree.AtRule'],
  ['selectors', 'new tree.Ruleset([".a"], [])', 'tree.Ruleset with selectors'],
  ['object', '({ a: 1 })', 'an object that is not a tree node as a value']
];

fs.writeFileSync(pluginFile, `module.exports = { install(less, manager, functions) {
  const { tree } = less;
  ${[...RESULTS, ...READS, ...REFUSED].map(([name, body]) => `functions.add('fn-${name}', (...args) => ${body});`).join('\n  ')}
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
  const render = (call: string) => {
    const entry = path.join(dir, `${label}-${entries++}.less`);
    fs.writeFileSync(entry, `${statement}\n@commas: a, b 2; @spaces: 1px 2px; @map: { k: red; g: 2px; };\n.a { v: ${call}; }\n`);
    return compiler.renderToResult(entry, { suppressWarnings: true, breakOnError: false });
  };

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

  it.each(REFUSED)('refuses a %s result, which is no value', async (name, _body, feature) => {
    const { css, errors } = await render(`fn-${name}()`);
    expect(errors.map(({ code, message, line }) => ({ code, message, line }))).toEqual([
      { code: 'plugin/unsupported-feature', message: `Plugin "${label}" uses ${feature}, which is not supported`, line: 3 }
    ]);
    expect(css).not.toContain('[object');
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
