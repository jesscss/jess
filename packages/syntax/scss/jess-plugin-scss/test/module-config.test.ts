import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Context, serialize } from '@jesscss/core';
import { parse } from '@jesscss/scss-parser';
import scssPlugin from '../src/index.js';

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-module-config-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const render = (importerSource: string, module: { specifier: string; source: string }): Promise<string> => {
  fs.writeFileSync(path.join(root, module.specifier), module.source);
  return Promise.resolve(
    serialize(parse(importerSource), { context: new Context({ searchPaths: [root] }, [scssPlugin()]) })
  ).then(result => result.css);
};

describe('scss module configuration (@use … with)', () => {
  const knobModule = { specifier: 'm.scss', source: '$x: blue !default;\n.a { color: $x; }' };

  it('overrides a !default knob so the module renders the configured value', async () => {
    await expect(render('@use "m.scss" with ($x: red);', knobModule))
      .resolves.toBe('.a {\n  color: red;\n}\n');
  });

  it('renders the !default value when the module is used without configuration', async () => {
    await expect(render('@use "m.scss";', knobModule))
      .resolves.toBe('.a {\n  color: blue;\n}\n');
  });

  it('rejects configuring a name not declared !default', async () => {
    const hardModule = { specifier: 'm.scss', source: '$x: blue;\n.a { color: $x; }' };
    await expect(render('@use "m.scss" with ($x: red);', hardModule))
      .rejects.toThrow(/configurable only when declared with `!default`/);
  });

  it('renders `@use … with` as a SHARED module — one emission across two uses', async () => {
    /*
     * Sass singleton: `with` configures the one module, so it renders ONCE and a
     * later plain `@use` inherits the config without re-emitting.
     */
    await expect(render('@use "m.scss" with ($x: red);\n@use "m.scss";', knobModule))
      .resolves.toBe('.a {\n  color: red;\n}\n');
  });

  it('rejects a conflicting second `@use … with` of the same module', async () => {
    await expect(render('@use "m.scss" with ($x: red);\n@use "m.scss" with ($x: green);', knobModule))
      .rejects.toThrow(/already configured with a different set of values/);
  });
});
