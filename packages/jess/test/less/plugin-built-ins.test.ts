import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import lessPlugin from '@jesscss/plugin-less';
import type { NativeLessPlugin } from '@jesscss/plugin-less-compat';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/*
 * A Less 4 plugin reads Less's own functions from the registry it is installed
 * with, as less-plugin-remcalc (units) and less-plugin-est (adds what is missing) do.
 */
const INSTALL = `
  const registry = less.functions.functionRegistry;
  const { Dimension } = less.tree;
  registry.addMultiple({
    'rem-base': (base) => {
      if (base) {
        less.data['rem-base'] = new Dimension(registry.get('unit')(base).value, 'px');
      }
      return less.data['rem-base'] || new Dimension(16, 'px');
    },
    'rem-calc': (value, base = registry.get('rem-base')()) => {
      const isEm = registry.get('get-unit')(base).value.backupUnit === 'em';
      return new Dimension(value.value / (registry.get('unit')(base).value * (isEm ? 16 : 1)), 'rem');
    },
    'darker': color => registry.get('darken')(color, new Dimension(10, '%')),
    'unit-of': value => registry.get('get-unit')(value)
  });
  if (!registry.get('lighten') || registry.get('not-in-less')) {
    throw new Error('wrong names');
  }
`;
const SOURCE = '.a { b: rem-calc(24px); c: rem-calc(24px, 2em); d: rem-base(12); e: rem-calc(24px); f: darker(red); g: unit-of(3em); }';
const CSS = '.a {\n  b: 1.5rem;\n  c: 0.75rem;\n  d: 12px;\n  e: 2rem;\n  f: #cc0000;\n  g: em;\n}\n';

describe('a Less built-in from the function registry of a Less 4 plugin', () => {
  let root = '';
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-plugin-built-ins-'));
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const render = async (source: string, plugins: NativeLessPlugin[] = []) => {
    const { css, errors } = await new Compiler().renderToResult(
      { source, filePath: path.join(root, 'main.less'), language: 'less' },
      { compile: { plugins: [lessPlugin({ plugins })] }, suppressWarnings: true }
    );
    return errors.length === 0 ? css : errors.map(({ reason }) => reason).join('\n');
  };
  const inline = (body: string): NativeLessPlugin => ({ install: Reflect.construct(Function, ['less', body]) });

  it('is called from a plugin in the `plugins` option', async () => {
    expect(await render(SOURCE, [inline(INSTALL)])).toBe(CSS);
  });

  it('is called from a `@plugin` script', async () => {
    fs.writeFileSync(path.join(root, 'rem.js'), `module.exports = { install(less) { ${INSTALL} } };`);
    expect(await render(`@plugin "rem"; ${SOURCE}`)).toBe(CSS);
  }, 60_000);

  it('says why it cannot be called while the plugin loads', async () => {
    await expect(render('.a { b: c; }', [inline('less.functions.functionRegistry.get("unit")(new less.tree.Dimension(1, "px"));')]))
      .resolves.toContain('the built-in function "unit" can be called only from inside a function of the plugin');
  });
});
