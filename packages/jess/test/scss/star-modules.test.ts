import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

/** Sass: https://sass-lang.com/documentation/at-rules/use/#choosing-a-namespace */
describe('`@use … as *`', () => {
  it.each<[string, [file: string, text: string][], string]>([
    ['does not pass on the mixins its module uses', [['main.scss', '@use "./b.scss" as *;\n@use "./a.scss" as *;\n.z { @include btn; }'], ['a.scss', '@use "./n.scss" as *;'], ['n.scss', '@mixin btn { n: 1; }'], ['b.scss', '@mixin btn { b: 1; }']], '.z { b: 1; }'],
    ['an assignment reaches the module\'s mixins', [['main.scss', '@use "./a.scss" as *;\n$x: 2;\n.z { @include btn; }'], ['a.scss', '$x: 1;\n@mixin btn { n: $x; }']], '.z { n: 2; }']
  ])('%s', async (_name, files, expected) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-scss-star-'));
    try {
      for (const [name, text] of files) {
        fs.writeFileSync(path.join(dir, name), text);
      }
      const { css, errors } = await new Compiler().renderToResult(path.join(dir, 'main.scss'));
      expect(errors).toEqual([]);
      expect(css.replace(/\s+/g, ' ').trim()).toBe(expected);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
