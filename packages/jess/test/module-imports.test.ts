import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Context } from '@jesscss/core';
import jsPlugin, { type JsPlugin } from '@jesscss/plugin-js';
import { NodeModulesPlugin } from '@jesscss/plugin-node-modules';
import { Compiler } from '../src/index.js';

const tempDirs: string[] = [];

function tempProject(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-modules-'));
  tempDirs.push(directory);
  return directory;
}

function write(directory: string, name: string, source: string): string {
  const file = path.join(directory, name);
  fs.writeFileSync(file, source, 'utf8');
  return file;
}

afterEach(() => {
  for (const directory of tempDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe('public module imports', () => {
  it('binds Jess JSON data under an explicit namespace and consumes the directive', async () => {
    const directory = tempProject();
    write(directory, 'tokens.json', JSON.stringify({ color: 'rebeccapurple', scale: { compact: 4 } }));
    const entry = write(directory, 'entry.jess', [
      '@-use "./tokens.json" as tokens;',
      '.entry { color: $tokens.color; gap: $tokens.scale.compact; }'
    ].join('\n'));

    await expect(new Compiler().render(entry)).resolves.toBe(
      '.entry {\n  color: rebeccapurple;\n  gap: 4;\n}\n'
    );
  });

  it('gives a map back as it was, and takes a key added to it', async () => {
    const directory = tempProject();
    write(directory, 'f.js', [
      'import { collection, dimension, keyword } from "@jesscss/core";',
      'export const same = map => map;',
      'export const add = map => collection([...map.entries, { key: keyword("z"), value: dimension(1) }]);',
      'export const first = map => `${map.entries[0].value}`;'
    ].join('\n'));
    const scss = write(directory, 'entry.scss', [
      '@use "sass:map";',
      '@use "./f.js";',
      '$m: ("in": ("pad": 4px 8px));',
      '.x { a: map.get(f.same($m), "in", "pad"); b: map.get(f.add($m), "in", "pad"); c: map.keys(f.add($m)); d: f.first(map.get($m, "in")); }'
    ].join('\n'));
    const jess = write(directory, 'entry.jess', '@-use "./f.js" as f;\n$m: #{ pad: 4px 8px; };\n.x { a: $f.add($m)[pad]; }');
    const compiler = new Compiler();
    await expect(compiler.render(scss)).resolves.toBe('.x {\n  a: 4px 8px;\n  b: 4px 8px;\n  c: "in", z;\n  d: 4px 8px;\n}\n');
    await expect(compiler.render(jess)).resolves.toBe('.x {\n  a: 4px 8px;\n}\n');
  });

  it('takes a node a JavaScript function returns, wherever a value goes', async () => {
    const directory = tempProject();
    write(directory, 'f.js', [
      'import { collection, color, dimension, keyword, list } from "@jesscss/core";',
      'const map = entries => collection(Object.entries(entries).map(([key, value]) => ({ key: keyword(key), value })));',
      'export const steps = () => list([dimension(4, "px"), dimension(8, "px")]);',
      'export const sizes = () => map({ sm: dimension(4, "px"), deep: map({ lg: dimension(12, "px") }) });',
      'export const double = size => dimension(size.number * 2, size.unit);',
      'export const red = () => color([255, 0, 0]);',
      'export const name = () => "wide";',
      'export const count = () => 3;'
    ].join('\n'));
    const entry = write(directory, 'entry.less', [
      '@use "#less";',
      '@use "./f.js";',
      '@sizes: @f.sizes();',
      '@name: @f.name();',
      '.m(@a, @b) { a: @a; b: @b; }',
      '.list { a: @f.steps(); b: @less.extract(@f.steps(), 2); c: (@f.steps()[1] * 2); d: @less.length(@f.steps()); }',
      '.node { a: @f.double(3px); b: @f.red(); }',
      '.object { a: @f.sizes()[sm]; b: @f.sizes().deep.lg; c: @sizes[sm]; d: @sizes.deep.lg; }',
      '.each { @less.each(@f.steps(), { v@{index}: @value; }); }',
      '.spread { .m(@f.steps()...); }',
      '.x-@{name} { @{name}: 1px; }',
      '.if { @less.if((@f.count() > 2), { big: yes; }); }'
    ].join('\n'));

    await expect(new Compiler().render(entry)).resolves.toBe([
      '.list {', '  a: 4px, 8px;', '  b: 8px;', '  c: 8px;', '  d: 2;', '}',
      '.node {', '  a: 6px;', '  b: #ff0000;', '}',
      '.object {', '  a: 4px;', '  b: 12px;', '  c: 4px;', '  d: 12px;', '}',
      '.each {', '  v1: 4px;', '  v2: 8px;', '}',
      '.spread {', '  a: 4px;', '  b: 8px;', '}',
      '.x-wide {', '  wide: 1px;', '}',
      '.if {', '  big: yes;', '}', ''
    ].join('\n'));
  });

  it('reads a list by position wherever it is held, and calls a function once for a variable', async () => {
    const directory = tempProject();
    write(directory, 'f.js', [
      'let calls = 0;',
      'import { dimension, list } from "@jesscss/core";',
      'export const steps = () => list([dimension(4, "px"), dimension(8, "px")], ",");',
      'export const gaps = ["2px", "3px"];',
      'export const next = () => list([dimension(++calls), dimension(++calls)], ",");'
    ].join('\n'));
    const entry = write(directory, 'entry.less', [
      '@use "#less";',
      '@use "./f.js";',
      '@steps: @f.steps();',
      '@gaps: @f.gaps;',
      '@commas: 1px, 2px;',
      '@alias: @commas;',
      '@spaces: 1px 2px;',
      '@spaced: @spaces;',
      '@next: @f.next();',
      '.second(@list) { v: @list[2]; }',
      '.held { a: @steps[1]; b: @gaps[2]; c: @alias[2]; d: @spaced[2]; }',
      '.default(@list: 1px, 2px; @z: 1) { v: @list[2]; }',
      '.renamed(@list) { @own: @list; v: @own[2]; }',
      '.passed { .second(@f.steps()); .second(@alias); .second(url(a.png), url(b.png);); .second(@list: 1px, 2px;); .default(); .renamed(@commas); }',
      '.once { a: @next[1]; b: @next[2]; c: @next[1]; }'
    ].join('\n'));

    await expect(new Compiler().render(entry)).resolves.toBe([
      '.held {', '  a: 4px;', '  b: 3px;', '  c: 2px;', '  d: 2px;', '}',
      '.passed {', '  v: 8px;', '  v: 2px;', '  v: url(b.png);', '  v: 2px;', '  v: 2px;', '  v: 2px;', '}',
      '.once {', '  a: 1;', '  b: 2;', '  c: 1;', '}', ''
    ].join('\n'));
  });

  /* A node is the same shape whichever language calls the function (owner 2026-12-25). */
  it.each([
    ['less', '@use "./f.js";\n.a { a: @f.see(3px, #fff, "q", word); b: @f.see(1px 2px); c: @f.see((1px, 2px)); d: @f.sum(1px, 2px); }'],
    ['scss', '@use "./f.js";\n.a { a: f.see(3px, #fff, "q", word); b: f.see(1px 2px); c: f.see((1px, 2px)); d: f.sum(1px, 2px); }'],
    ['jess', '@-use "./f.js";\n.a { a: $f.see(3px, #fff, "q", word); b: $f.see(1px 2px); d: $f.sum(1px, 2px); }']
  ])('gives a function the nodes the constructors make, from .%s', async (language, source) => {
    const directory = tempProject();
    write(directory, 'f.js', [
      'import { compare, keyword, operate } from "@jesscss/core";',
      'const fields = node => ({ Dimension: [node.number, node.unit], Color: node.rgb, Quoted: [node.value, node.quote], Keyword: [node.value], List: [node.value?.length, `[${node.sep}]`] })[node.type];',
      'export const see = (...nodes) => keyword(nodes.map(node => `${node.type}:${fields(node)}:${node}`).join(" | "));',
      'export const sum = (a, b) => compare("<", a, b) ? operate("+", a, b) : a;'
    ].join('\n'));

    await expect(new Compiler().render(write(directory, `entry.${language}`, source))).resolves.toBe([
      '.a {',
      '  a: Dimension:3,px:3px | Color:255,255,255:#fff | Quoted:q,":"q" | Keyword:word:word;',
      '  b: List:2,[ ]:1px 2px;',
      ...language === 'jess' ? [] : ['  c: List:2,[,]:1px, 2px;'],
      '  d: 3px;',
      '}',
      ''
    ].join('\n'));
  });

  /* Owner 2026-12-25: a returned array is a list, and an object is a node when it conforms to a node's type. */
  it('takes an array, and an object a function writes or copies, by what they hold, and leaves text whole', async () => {
    const directory = tempProject();
    write(directory, 'f.js', [
      'export const steps = size => [size, "8px", { ...size, number: size.number * 3 }, 2];',
      'export const hand = () => ({ type: "Dimension", number: 4, unit: "px" });',
      'export const text = () => "1px 2px";'
    ].join('\n'));
    const entry = write(directory, 'entry.less', '@use "./f.js";\n@use "#less";\n.a { a: @f.steps(4px); b: @f.steps(4px)[3]; c: (@f.steps(4px)[2] + 1px); d: @less.length(@f.steps(4px)); e: @f.text(); f: @less.length(@f.text()); g: (@f.hand() * 2); }');

    await expect(new Compiler().render(entry)).resolves.toBe('.a {\n  a: 4px, 8px, 12px, 2;\n  b: 12px;\n  c: 9px;\n  d: 4;\n  e: 1px 2px;\n  f: 1;\n  g: 8px;\n}\n');
  });

  it.each([
    ['({ sm: "4px" })', 'an object whose `type` is `undefined`'],
    ['["4px", { type: "button" }]', 'an object whose `type` is `button`'],
    ['Promise.resolve({ type: "Dimension" })', 'an object whose `type` is `Dimension`']
  ])('refuses an object that is no node: %s', async (value, what) => {
    const directory = tempProject();
    write(directory, 'f.js', `export const made = () => (${value});`);
    const entry = write(directory, 'entry.less', '@use "./f.js";\n.a { v: @f.made(); }');

    await expect(new Compiler().render(entry)).rejects.toMatchObject({
      code: 'eval/invalid-function',
      reason: expect.stringContaining(`f.made() returned ${what}, which is not a valid node.`)
    });
  });

  it.each(['@steps[3]', '@one[1]'])('says a position no list has is undefined: %s', async (value) => {
    const directory = tempProject();
    write(directory, 'f.js', 'export const steps = ["4px", "8px"];\nexport const one = () => 4;');
    const entry = write(directory, 'entry.less', `@use "./f.js";\n@steps: @f.steps;\n@one: @f.one();\n.a { v: ${value}; }`);

    await expect(new Compiler().render(entry)).rejects.toMatchObject({ code: 'resolve/name-not-found' });
  });

  it('calculates with the sizes and hex colours a JSON file or a JavaScript module spells as strings', async () => {
    const directory = tempProject();
    write(directory, 'tokens.json', JSON.stringify({ brand: '#c00', size: { sm: '4px', half: '.50rem' }, steps: ['8px', '12px'], font: 'Arial, sans-serif', shade: 'rgb(0 0 0 / 50%)' }));
    write(directory, 'sizes.js', 'export const gap = "3px";\nexport const link = "#0000ff";');
    const entry = write(directory, 'entry.less', [
      '@use "#less";',
      '@use "./tokens.json";',
      '@use "./sizes.js";',
      '.a { a: (@tokens.size.sm * 2); b: @less.darken(@tokens.brand, 10%); c: @less.extract(@tokens.steps, 2) + 1; d: @less.if((@tokens.size.sm > 3px), big, small); }',
      '.b { a: (@sizes.gap + 1px); b: @less.fade(@sizes.link, 50%); }',
      '.as-written { a: @tokens.brand; b: @tokens.size.half; c: @tokens.font; d: @tokens.shade; e: @sizes.gap; }'
    ].join('\n'));

    await expect(new Compiler().render(entry)).resolves.toBe([
      '.a {', '  a: 8px;', '  b: #990000;', '  c: 13px;', '  d: big;', '}',
      '.b {', '  a: 4px;', '  b: rgba(0, 0, 255, 0.5);', '}',
      '.as-written {', '  a: #c00;', '  b: 0.50rem;', '  c: Arial, sans-serif;', '  d: rgb(0 0 0 / 50%);', '  e: 3px;', '}', ''
    ].join('\n'));
  });

  it('keeps a name in JSON equal to the key it names, and a number with no unit as text', async () => {
    const directory = tempProject();
    write(directory, 'tokens.json', '{ "color": { "500": "#00f", "600": "#003" }, "primary": "500", "bp": { "2xl": "20px" }, "def": "2xl", "ids": ["7e12345", "1.0"] }');
    const entry = write(directory, 'entry.less', [
      '@use "#less";',
      '@use "./tokens.json";',
      '@less.each(@tokens.color, { .c-@{key} { w: @less.if((@key = @tokens.primary), main, other); } });',
      '@less.each(@tokens.bp, { .c-@{key} { w: @less.if((@key = @tokens.def), main, other); } });',
      '.ids { a: @tokens.ids; }'
    ].join('\n'));
    const jess = write(directory, 'entry.jess', '@-use "./tokens.json" as t;\n$k: $t.primary;\n.a { b: $t.color[$k]; }');

    const compiler = new Compiler();
    await expect(compiler.render(entry)).resolves.toBe(
      '.c-500 {\n  w: main;\n}\n.c-600 {\n  w: other;\n}\n.c-2xl {\n  w: main;\n}\n.ids {\n  a: 7e12345, 1.0;\n}\n'
    );
    await expect(compiler.render(jess)).resolves.toBe('.a {\n  b: #00f;\n}\n');
  });

  it('reads JSON or exported text that is a number as one where a number is wanted, and never a string a stylesheet wrote', async () => {
    const directory = tempProject();
    write(directory, 'j.json', '{ "n": "4.2", "weight": "500", "two": "2xl" }');
    write(directory, 's.js', 'export const n = "4.2";');
    const compiler = new Compiler();
    const value = async (text: string) => {
      const css = await compiler.render(write(directory, 'entry.less', `@use "#less";\n@use "./j.json";\n@use "./s.js";\n.a { v: ${text}; }`));
      return css.slice(css.indexOf('v: ') + 3, css.indexOf(';'));
    };

    await expect(value('@less.ceil(@j.n) @less.ceil(@s.n) @less.min(@j.n, 9) @less.rgb(@j.weight, 0, 0)')).resolves.toBe('5 5 4.2 rgb(255, 0, 0)');
    await expect(value('(@j.n + 1) (@j.n * 2px) @less.if((@j.weight > 400), bold, normal) @j.weight')).resolves.toBe('5.2 8.4px bold 500');
    for (const text of ['@less.ceil(@j.two)', '(@j.two + 1)', '@less.ceil("4.2")', '@less.ceil(~"4.2")', '(~"4" + 1)']) {
      await expect(value(text)).rejects.toThrow();
    }
  });

  it('gives JSON text that is a number the CSS of that number, in a guard, a loop and an exposed variable', async () => {
    const directory = tempProject();
    write(directory, 'j.json', '{ "text": "500", "number": 500, "keys": { "500": 1, "600": 2 } }');
    const compiler = new Compiler();
    const css = (source: string) => compiler.render(write(directory, 'entry.less', `@use "#less";\n@use "./j.json";\n${source}`));

    for (const source of [
      '.m(@x) when (@x = 500) { a: b; } .y { .m(@W); }',
      '.x when (@W > 400) { a: b; }',
      '.loop(@i) when (@i > 499) { .x-@{i} { a: b; } .loop((@i - 1)); } .loop(@W);',
      '@expose w; @w: @W; .a { v: (@w + 1); }',
      '@expose w; @w: @W; .a { v: -@w; }',
      '@expose w; @w: @W; @b: @w; .a { v: (@b * 2px); }',
      '@expose g, w; @g: 4px; @w: @W; .a { v: (@g + @w); }',
      '@expose l; @l: @W 2; .a { v: (@less.extract(@l, 1) + 1); }',
      '@expose w; @w: @W; .a { v: @less.if(((@w + 1) > 3), y, n); }'
    ]) {
      const text = await css(source.replaceAll('@W', '@j.text'));
      expect(text).toContain('{');
      expect(text).toBe(await css(source.replaceAll('@W', '@j.number')));
    }
    await expect(css('@less.each(@j.keys, { .k-@{key} when (@key > 500) { a: @value; } })')).resolves.toBe('.k-600 {\n  a: 2;\n}\n');
  });

  it('writes a list() of text, numbers and arrays, returned or in a template', async () => {
    const directory = tempProject();
    write(directory, 'l.js', 'import { list } from "@jesscss/core";\nexport const flat = () => list(["4px", 8]);\nexport const nested = () => list([["4px", "8px"], "a"]);\nexport const text = () => `${list(["4px", 8], " ")}`;\nexport const spread = size => list([{ ...size, number: 8 }, size]);\nexport const written = () => list([{ type: "Dimension", number: 4, unit: "px" }]);');
    const compiler = new Compiler();

    await expect(compiler.render(write(directory, 'entry.less', '@use "./l.js";\n.a { a: @l.flat(); b: @l.nested(); c: @l.text(); d: (@l.flat()[1] + 1px); e: @l.spread(4px); f: @l.written(); }')))
      .resolves.toBe('.a {\n  a: 4px, 8;\n  b: 4px, 8px, a;\n  c: 4px 8;\n  d: 5px;\n  e: 8px, 4px;\n  f: 4px;\n}\n');
  });

  it('keeps such text a name everywhere else, and never reads a string a stylesheet made as a number', async () => {
    const directory = tempProject();
    write(directory, 'j.json', '{ "weight": "500", "list": ["500", "600"], "nums": [500, 600], "one": "1" }');
    write(directory, 's.js', 'const scale = { 500: "red" };\nexport const look = key => scale[key.value];');
    const compiler = new Compiler();
    const value = async (extension: string, text: string) => {
      const css = await compiler.render(write(directory, `entry.${extension}`, text));
      return css.slice(css.indexOf('v: ') + 3, css.indexOf(';'));
    };
    const less = (text: string) => value('less', `@use "#less";\n@use "./j.json";\n@use "./s.js";\n@expose gap, brand;\n@gap: 4px;\n@brand: #c00;\n.a { v: ${text}; }`);
    const scss = (text: string) => value('scss', `@use "./j.json" as j;\n@use "sass:string";\n.a { v: ${text}; }`);
    const jess = (test: string) => value('jess', `@-use "./j.json" as j;\n$if (${test}) { .a { v: yes; } } $else { .a { v: no; } }`);

    await expect(less('@s.look(@j.weight)')).resolves.toBe('red');
    await expect(less('@less.if((@j.list = @j.nums), yes, no)')).resolves.toBe('no');
    await expect(less('(@gap + @j.weight)')).resolves.toBe('calc(var(--gap, 4px) + 500px)');
    const plain = await less('(@brand + 1)');
    await expect(less('(@brand + @j.one)')).resolves.toBe(plain);
    const test = await less('@less.if((@gap > 1), yes, no)');
    await expect(less('@less.if((@gap > @j.one), yes, no)')).resolves.toBe(test);
    await expect(scss('j.$weight + "px"')).resolves.toBe('500px');
    await expect(scss('j.$weight + 1')).resolves.toBe('501');
    await expect(scss('j.$weight == 500')).resolves.toBe('false');
    await expect(scss('string.unquote("500") * 2')).rejects.toThrow();
    await expect(jess('$j.list == $j.nums')).resolves.toBe('no');
    await expect(jess('$j.weight == 500')).resolves.toBe('no');
    await expect(jess('$j.weight = 500')).resolves.toBe('yes');
  });

  it('gives a function math over text and numbers, and says how to call a constructor given the wrong thing', async () => {
    const directory = tempProject();
    write(directory, 'f.js', [
      'import { any, collection, color, compare, dimension, keyword, list, operate, quoted } from "@jesscss/core";',
      'export const pad = size => operate("+", size, "4px");',
      'export const next = size => operate("+", size, 1);',
      'export const big = size => compare(">", size, "5px");',
      'export const items = () => list(["4px", 8, dimension(12, "px")]);',
      'const wrong = { name: () => color("red"), hex: () => color("#c00"), three: () => color(255, 0, 0), word: () => keyword(5), text: () => list("a"), sep: () => list([1], ", "), map: () => collection({ sm: "4px" }), size: () => dimension("4", "px"), quote: () => quoted(4), any: () => any() };',
      'export const message = key => { try { return any(String(wrong[key.value]())); } catch (error) { return error.message.split(" takes ")[0]; } };'
    ].join('\n'));
    const compiler = new Compiler();
    const value = async (text: string) => {
      const css = await compiler.render(write(directory, 'entry.less', `@use "./f.js";\n.a { v: ${text}; }`));
      return css.slice(css.indexOf('v: ') + 3, css.indexOf(';'));
    };

    await expect(value('@f.pad(1px) @f.next(2em) @f.big(9px) @f.big(1px)')).resolves.toBe('5px 3em true false');
    await expect(value('@f.items()')).resolves.toBe('4px, 8, 12px');
    await expect(value(['name', 'hex', 'three', 'word', 'text', 'sep', 'map', 'size', 'quote', 'any'].map(key => `@f.message(${key})`).join(' ')))
      .resolves.toBe('color() color() color() keyword() list() list() collection() dimension() quoted() any()');
  });

  it('calls Jess @-from functions through explicit references and preserves CSS-shaped calls', async () => {
    const directory = tempProject();
    write(directory, 'functions.js', 'export const inc = value => value.number + 1;');
    const jessEntry = write(directory, 'entry.jess', [
      '@-from "./functions.js" import (inc as next);',
      '.jess { explicit: $next(2); css: next(2); }'
    ].join('\n'));
    const lessEntry = write(directory, 'entry.less', [
      '@use "./functions.js";',
      '.less { value: @functions.inc(4); }'
    ].join('\n'));

    const compiler = new Compiler();
    await expect(compiler.render(jessEntry)).resolves.toBe(
      '.jess {\n  explicit: 3;\n  css: next(2);\n}\n'
    );
    await expect(compiler.render(lessEntry)).resolves.toBe('.less {\n  value: 5;\n}\n');
    compiler.dispose();
  });

  it('loads trusted Sass function modules without plugin-js', async () => {
    const compiler = new Compiler();
    compiler['createJsPluginProxy'] = () => undefined;

    await expect(compiler.renderString(
      '@use "sass:math"; .entry { value: math.abs(-2); }',
      { filePath: 'entry.scss', extension: '.scss' }
    )).resolves.toBe('.entry {\n  value: 2;\n}\n');
  });

  /*
   * A namespace member is called by the function's own name (`map.has-key`), never
   * its JavaScript export key (`hasKey`). The SCSS expectation is Dart Sass 1.101.7's.
   */
  it('calls a namespace member by the function\'s own name', async () => {
    const compiler = new Compiler();
    compiler['createJsPluginProxy'] = () => undefined;

    await expect(compiler.renderString(
      '@use "sass:map";\n@use "sass:list";\n$theme: (primary: blue);\n.entry { has: map.has-key($theme, primary); bracketed: list.is-bracketed([a b]); }',
      { filePath: 'entry.scss', extension: '.scss' }
    )).resolves.toBe('.entry {\n  has: true;\n  bracketed: true;\n}\n');
    await expect(compiler.renderString(
      '@use "#less";\n.entry { unit: @less.get-unit(5px); }',
      { filePath: 'entry.less', extension: '.less' }
    )).resolves.toBe('.entry {\n  unit: px;\n}\n');
    await expect(compiler.renderString(
      '@-use "#less";\n.entry { unit: $less.get-unit(5px); }',
      { filePath: 'entry.jess', extension: '.jess' }
    )).resolves.toBe('.entry {\n  unit: px;\n}\n');
  });

  it('runs the @jesscss/fns package specifier in-process through plugin-js without Deno', async () => {
    const js = jsPlugin({ denoCommand: '__definitely_missing_deno__' }) as JsPlugin;
    const context = new Context({}, [new NodeModulesPlugin({ basePath: process.cwd() }), js]);
    try {
      const loaded = await context.getModule('@jesscss/fns/less');
      expect(loaded.module).toMatchObject({ lighten: expect.any(Function) });
    } finally {
      js.dispose();
    }
  });

  it('loads trusted Less functions without plugin-js', async () => {
    const compiler = new Compiler();
    compiler['createJsPluginProxy'] = () => undefined;

    await expect(compiler.renderString(
      '@-from "#less" import (mix); .entry { color: $mix(#ff0000, #0000ff, 50%); }',
      { filePath: 'entry.jess', extension: '.jess' }
    )).resolves.toBe('.entry {\n  color: #800080;\n}\n');
  });

  it('binds a named-colour argument through the trusted Less functions', async () => {
    /*
     * `#less` loads the package's CommonJS build, so this is the one route that
     * exercises @jesscss/core's CJS named-colour table: `red` binds a `Color`
     * parameter only if that table resolves it (jess#271).
     */
    const compiler = new Compiler();
    compiler['createJsPluginProxy'] = () => undefined;

    await expect(compiler.renderString(
      '@-from "#less" import (mix, lighten); .entry { a: $mix(red, blue, 50%); b: $lighten(blue, 10%); }',
      { filePath: 'entry.jess', extension: '.jess' }
    )).resolves.toBe('.entry {\n  a: #800080;\n  b: #3333ff;\n}\n');
  });

  it('binds a named-colour argument through the trusted Sass colour module', async () => {
    // `sass:color` loads `#sass/color` through the same CommonJS build as `#less`.
    const compiler = new Compiler();
    compiler['createJsPluginProxy'] = () => undefined;

    const render = (a: string, b: string) => compiler.renderString(
      `@use "sass:color"; .entry { a: color.mix(${a}, ${b}, 50%); b: color.lighten(${b}, 10%); }`,
      { filePath: 'entry.scss', extension: '.scss' }
    );

    // A colour NAME binds exactly as its hex spelling does; unbound, the call printed verbatim.
    const byName = await render('red', 'blue');
    expect(byName).not.toContain('color.');
    expect(byName).toBe(await render('#ff0000', '#0000ff'));
  });

  it('reports the optional script runtime when a local script module needs it', async () => {
    const directory = tempProject();
    write(directory, 'functions.js', 'export const identity = (value) => value;');
    const entry = write(directory, 'entry.jess', [
      '@-from "./functions.js" import (identity);',
      '.entry { value: $identity(2); }'
    ].join('\n'));
    const compiler = new Compiler();
    compiler['createJsPluginProxy'] = () => undefined;

    await expect(compiler.render(entry)).rejects.toThrow(
      'Install @jesscss/plugin-js where the compiler is installed (beside @jesscss/jess or less) to enable script execution features'
    );
  });
});
