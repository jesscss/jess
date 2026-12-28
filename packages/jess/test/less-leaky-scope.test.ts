import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Compiler } from '../src/index.js';

/**
 * Ledger R9 and R16: a called mixin gives its caller its variables and mixins,
 * and a called detached ruleset its mixins. `allowLeakyScope` (default on in
 * `.less`, off in `strict`) turns both off. The document that DEFINES the body
 * decides.
 */

const tempDirs: string[] = [];

afterEach(() => {
  for (const directory of tempDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

const VARIABLE = '.m() { @z: 1; }\n.y { .m(); v: @z; }\n';
const MIXIN = '.m() { .n() { v: 1; } }\n.y { .m(); .n(); }\n';
const NAMESPACE = '.m() { #n { .k() { v: 1; } } }\n.y { .m(); #n.k(); }\n';
const DETACHED = '@d: { .n() { v: 1; } };\n.y { @d(); .n(); }\n';
const V1 = '.y {\n  v: 1;\n}\n';

describe.each([true, false])('allowLeakyScope (R9, R16), collapseNesting: %s', (collapseNesting) => {
  const compiler = (): Compiler => {
    const created = new Compiler({ output: { collapseNesting } });
    created['createJsPluginProxy'] = () => undefined;
    return created;
  };
  const render = (source: string, config?: Record<string, unknown>, extension = '.less') =>
    compiler().renderString(source, { extension, ...(config === undefined ? {} : { config }) });

  const leaks = [
    ['a mixin\'s variable', VARIABLE],
    ['a mixin\'s variable, through a second mixin', '.i() { @z: 1; }\n.m() { .i(); }\n.y { .m(); v: @z; }\n'],
    ['a mixin\'s variable, through a third mixin', '.h(@p) { @z: @p; }\n.i() { .h(1); }\n.m() { .i(); }\n.y { .m(); v: @z; }\n'],
    ['a mixin\'s detached ruleset, through a second mixin', '#s { .i() { @d: { v: @z; }; } }\n.m() { @z: 1; #s > .i(); }\n.y { .m(); @d(); }\n'],
    ['a mixin\'s mixin', MIXIN],
    ['a mixin inside a rule the mixin writes', NAMESPACE],
    ['a detached ruleset\'s mixin', DETACHED]
  ] as const;

  it.each(leaks)('unset or true: %s reaches the caller', async (_name, source) => {
    await expect(render(source)).resolves.toBe(V1);
    await expect(render(source, { compile: { allowLeakyScope: true } })).resolves.toBe(V1);
  });

  it.each(leaks)('false or strict: %s does not reach the caller', async (_name, source) => {
    const notFound = { code: 'resolve/name-not-found' };
    await expect(render(source, { compile: { allowLeakyScope: false } })).rejects.toMatchObject(notFound);
    await expect(render(source, { language: { less: { leakyScope: false } } })).rejects.toMatchObject(notFound);
    await expect(render(source, { compile: { strict: true } })).rejects.toMatchObject(notFound);
  });

  it('a variable passed on through a second mixin is as low as any leaked one', async () => {
    const chain = '.i() { @z: 1; }\n.m() { .i(); }\n';
    await expect(render(`@z: 0;\n${chain}.y { .m(); v: @z; }\n`)).resolves.toBe('.y {\n  v: 0;\n}\n');
    await expect(render(`${chain}.y { @z: 0; .m(); v: @z; }\n`)).resolves.toBe('.y {\n  v: 0;\n}\n');
    await expect(render('.i() { @z: 1; }\n.m() { @z: 2; .i(); }\n.y { .m(); v: @z; }\n')).resolves.toBe('.y {\n  v: 2;\n}\n');
  });

  it('false: a body still uses its own variables and mixins, and a lookup still reads them', async () => {
    const config = { compile: { allowLeakyScope: false } };
    await expect(render('.m() { @z: 1; .n() { v: @z; } .n(); }\n.y { .m(); }\n', config)).resolves.toBe(V1);
    await expect(render('.m() { @z: 1; }\n.y { v: .m()[@z]; }\n', config)).resolves.toBe(V1);
  });

  it('false: an outer binding is read, not hidden by the body\'s own', async () => {
    await expect(render('@z: 1;\n.m() { @z: 2; }\n.y { .m(); v: @z; }\n', { compile: { allowLeakyScope: false } })).resolves.toBe(V1);
  });

  it('the file that defines the body decides', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-leaky-scope-'));
    tempDirs.push(directory);
    fs.mkdirSync(path.join(directory, 'sealed'));
    fs.writeFileSync(path.join(directory, 'sealed', 'styles.config.cjs'), 'module.exports = { compile: { allowLeakyScope: false } };\n');
    fs.writeFileSync(path.join(directory, 'sealed', 'm.less'), '.sealed() { @z: 1; }\n');
    fs.writeFileSync(path.join(directory, 'open.less'), '@import "./sealed/m.less";\n.m() { @z: 1; }\n.y { .m(); v: @z; }\n');
    fs.writeFileSync(path.join(directory, 'entry.less'), '@import "./sealed/m.less";\n.y { .sealed(); v: @z; }\n');
    await expect(compiler().render(path.join(directory, 'open.less'))).resolves.toBe(V1);
    await expect(compiler().render(path.join(directory, 'entry.less'))).rejects.toMatchObject({ code: 'resolve/name-not-found' });
  });

  it('`.jess` and `.scss` files leak only when it is set to true', async () => {
    const jess = '.m() { .n() { v: 1; } }\n.y { $ > .m(); $ > .n(); }\n';
    const scss = '@mixin m { @mixin n { v: 1; } }\n.y { @include m; @include n; }\n';
    for (const [source, extension] of [[jess, '.jess'], [scss, '.scss']] as const) {
      await expect(render(source, undefined, extension)).rejects.toMatchObject({ code: 'resolve/name-not-found' });
      await expect(render(source, { compile: { allowLeakyScope: true } }, extension)).resolves.toBe(V1);
    }
  });
});
