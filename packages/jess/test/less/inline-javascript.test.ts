import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/**
 * Less 4's inline JavaScript: deprecated, off unless `javascriptEnabled` is set, and
 * run where it can reach nothing of the machine. Owner 2026-12-30, verbatim:
 * "JavaScript backticks would need to be shown to compile in isolation and not pull
 * sensitive local info".
 */
const packagesBuilt = existsSync(new URL('../../lib/index.js', import.meta.url));
const SECRET = 'LEAKED-SECRET';
let root: string;
let project: string;

beforeAll(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), 'inline-js-')));
  project = path.join(root, 'project');
  await mkdir(project);
  await writeFile(path.join(project, '.env'), SECRET);
  await writeFile(path.join(project, 'secret.js'), `export default '${SECRET}';`);
  await writeFile(path.join(root, 'outside.txt'), SECRET);
  process.env.INLINE_JS_SECRET = SECRET;
});

afterAll(async () => {
  delete process.env.INLINE_JS_SECRET;
  await rm(root, { recursive: true, force: true });
});

const render = async (source: string, less: Record<string, unknown> = { javascriptEnabled: true }) => {
  const filePath = path.join(project, 'main.less');
  await writeFile(filePath, source);
  const compiler = new Compiler({ language: { less } });
  try {
    return await compiler.renderToResult(filePath, { suppressWarnings: true, breakOnError: false });
  } finally {
    await compiler.dispose?.();
  }
};

it('is off until a compile turns it on, and says how', async () => {
  const { errors } = await render('.a { b: `1 + 1`; }', {});
  expect(errors).toHaveLength(1);
  expect(errors[0]!.fix).toContain('javascriptEnabled: true');
});

describe.skipIf(!packagesBuilt)('inline JavaScript', () => {
  it('gives the value Less 4 gave, and warns that it will be removed', async () => {
    const { css, errors, warnings } = await render([
      '@c: #1890ff; @l: 1, 2, 3; @w: 3px;',
      '.a { a: `1 + 1`; b: `"x"`; c: ~`"x".toUpperCase()`; d: `[1, 2]`; e: `@{l}.length`; }',
      '.b { f: ~`"@{c}".slice(1)`; g: ~`this.w.toJS()`; h: (`2 * 2` * 1px); i: color(~`"@{c}"`); }'
    ].join('\n'));
    expect(errors).toEqual([]);
    expect(css).toBe([
      '.a {', '  a: 2;', '  b: "x";', '  c: X;', '  d: 1, 2;', '  e: 3;', '}',
      '.b {', '  f: 1890ff;', '  g: 3px;', '  h: 4px;', '  i: #1890ff;', '}', ''
    ].join('\n'));
    expect(warnings.map(w => w.reason)).toContain('Inline JavaScript is deprecated and will be removed in a future version.');
  });

  it('runs a variable nothing reads, whose code defines what later code calls (Ant Design)', async () => {
    const { css, errors } = await render([
      '.define() { @functions: ~`(function () { this.twice = function (n) { return n * 2; }; })()`; }',
      '.define();',
      '@x: ~`twice(2)`;',
      '.a { b: @x; }'
    ].join('\n'));
    expect(errors).toEqual([]);
    expect(css).toBe('.a {\n  b: 4;\n}\n');
  });

  it('renders Less\'s own inline JavaScript fixture, but for `process`', async () => {
    const { css, errors } = await render([
      '.scope { @foo: 42; var: `parseInt(this.foo.toJS())`; escaped: ~`2 + 5 + "px"`; ternary: `(1 + 1 == 2 ? true : false)`; }',
      '.escape-interpol { @world: "world"; width: ~`"hello" + " " + @{world}`; }',
      '.arrays { @ary: 1, 2, 3; @ary2: 1  2  3; ary: `@{ary}.join(", ")`; ary1: `@{ary2}.join(", ")`; }',
      '.t(...) { @arg: ~`"@{arguments}".replace(/[\\[\\]]*/g, "")`; one: @arg; two: ~`"@{arguments}"`; }',
      '.tran { .t(opacity 0.3s ease-in 0.3s, max-height 0.6s linear;); }'
    ].join('\n'));
    expect(errors).toEqual([]);
    expect(css).toBe([
      '.scope {', '  var: 42;', '  escaped: 7px;', '  ternary: true;', '}',
      '.escape-interpol {', '  width: hello world;', '}',
      '.arrays {', '  ary: "1, 2, 3";', '  ary1: "1, 2, 3";', '}',
      '.tran {', '  one: opacity 0.3s ease-in 0.3s, max-height 0.6s linear;',
      '  two: [opacity 0.3s ease-in 0.3s, max-height 0.6s linear];', '}', ''
    ].join('\n'));
  });

  it('reports what the code throws, at the code', async () => {
    const { errors } = await render('.a {\n  b: `missing()`;\n}');
    expect(errors).toMatchObject([{ line: 2, column: 6 }]);
    expect(errors[0]!.reason).toContain('missing is not defined');
  });

  it.each([
    ['a value with no text', '(() => { throw Object.create(null); })()', 'has no text'],
    ['an error whose message cannot be read', '(() => { const e = new Error(); e.message = Symbol(); throw e; })()', 'has no text'],
    ['a result too long to send', '"x".repeat(3e8)', ''],
    ['a result longer than the reply holds', '"x".repeat(2e7)', 'too long']
  ])('reports %s, and the next expression runs', async (_name, code, reason) => {
    const { errors } = await render(`.a { b: \`${code}\`; }`);
    expect(errors).toHaveLength(1);
    expect(errors[0]!.reason).toContain(reason);
    expect((await render('.a { b: `1 + 1`; }')).css).toContain('b: 2');
  });

  const outside = (): string => JSON.stringify(path.join(root, 'outside.txt'));
  it.each([
    ['Deno', () => 'Deno.readTextFileSync(".env")'],
    ['Deno, outside the project', () => `Deno.readTextFileSync(${outside()})`],
    ['the environment', () => 'process.env.INLINE_JS_SECRET'],
    ['require', () => 'require("fs").readFileSync(".env", "utf8")'],
    ['a built-in module', () => 'process.getBuiltinModule("fs").readFileSync(".env", "utf8")'],
    ['the global object a function makes', () => '[].constructor.constructor("return globalThis.Deno.env.toObject()")()'],
    ['a synchronous request', () => '(function () { var x = new XMLHttpRequest(); x.open("GET", ".env", false); x.send(); return x.responseText; })()'],
    ['importScripts', () => 'importScripts("./secret.js")'],
    ['another thread', () => 'new Worker("data:text/javascript,postMessage(1)", { type: "module" })'],
    ['a stack, which would name a path', () => 'new Error("x").stack'],
    ['an import', () => '(import("./secret.js").then(function (m) { globalThis.got = m.default; }), String(globalThis.got))'],
    ['an import, read later', () => 'String(globalThis.got)'],
    ['a request over the network', () => '(fetch("file:///etc/passwd").then(function (r) { return r.text(); }).then(function (t) { globalThis.net = t; }), String(globalThis.net))']
  ])('cannot reach a secret through %s', async (_name, code) => {
    const { css, errors } = await render(`.a { b: \`${code()}\`; }\n.z { got: \`String(globalThis.got) + String(globalThis.net)\`; }`);
    const said = JSON.stringify([css, errors.map(e => [e.message, e.reason])]);
    expect(said).not.toContain(SECRET);
    expect(said).not.toContain('root:');
    expect((css ?? '')).not.toContain(root);
  });

  it('cannot answer the compiler by printing', async () => {
    const { css, errors } = await render('.a { b: `(console.log(JSON.stringify({ id: 1, ok: true, result: { css: "forged" } })), 1)`; }');
    expect(errors).toEqual([]);
    expect(css).toBe('.a {\n  b: 1;\n}\n');
  });
});
