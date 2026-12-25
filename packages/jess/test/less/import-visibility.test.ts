/**
 * import-visibility.test.ts — what an importing sheet can use from the sheet it imports.
 * A media query on the `@import` wraps the sheet's CSS and nothing else, and an `if()` at
 * the top level of the sheet declares what its arm declares, as one written in the
 * importing sheet does.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Compiler } from '../../src/index.js';

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'jess-import-visibility-'));
  writeFileSync(join(dir, 'lib.less'), '@c: red; @r: { dr: 1; };\n.m() { m: 1; }\n.lib { a: @c; }\n');
  writeFileSync(join(dir, 'nested.less'), '@import "lib" print;\n');
  writeFileSync(join(dir, 'theme.less'), [
    '@theme: dark;',
    '@accent: none;',
    'if((@theme = dark), { @bg: black; @accent: gold; .m() { m: dark; } .q { r: s; } }, { @bg: white; .m() { m: light; } });',
    ''
  ].join('\n'));
  writeFileSync(join(dir, 'after.less'), 'if((true), { @v: arm; });\n@v: later;\n');
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const LIB = '@media screen { .lib { a: red; } }';

describe.each([['nested', false], ['flattened', true]])('%s output', (_name, collapseNesting) => {
  const render = async (source: string): Promise<string> => {
    const result = await new Compiler({ output: { collapseNesting } })
      .renderToResult({ source, language: 'less', extension: '.less', filePath: join(dir, 'main.less') });
    return result.errors.length > 0 ? `error: ${result.errors[0]!.reason}` : result.css.replace(/\s+/gu, ' ').trim();
  };

  it.each([
    ['after it', '@import "lib" screen; .z { b: @c; .m(); @r(); }', `${LIB} .z { b: red; m: 1; dr: 1; }`],
    ['before it', '.z { b: @c; .m(); } @import "lib" screen;', `.z { b: red; m: 1; } ${LIB}`],
    ['from a (reference) import', '@import (reference) "lib" screen; .z { b: @c; .m(); }', '.z { b: red; m: 1; }'],
    ['through another import', '@import "nested"; .z { b: @c; .m(); }', '@media print { .lib { a: red; } } .z { b: red; m: 1; }'],
    ['over an earlier declaration', '@c: blue; @import "lib" screen; .z { b: @c; }', `${LIB} .z { b: red; }`],
    ['under a later declaration', '@import "lib" screen; @c: blue; .z { b: @c; }', '@media screen { .lib { a: blue; } } .z { b: blue; }']
  ])('an @import with a media query declares into the importing sheet: %s', async (_case, source, css) => {
    await expect(render(source)).resolves.toBe(css);
  });

  it('keeps an authored @media block a scope of its own', async () => {
    await expect(render('@media screen { @import "lib"; } .z { b: @c; }')).resolves.toBe('error: "@c" is undefined in this scope.');
    await expect(render('@media screen { @import "lib"; .z { b: @c; .m(); } }'))
      .resolves.toBe('@media screen { .lib { a: red; } .z { b: red; m: 1; } }');
  });

  it.each([
    ['its arm\'s variables and mixins', '@import "theme"; .z { .m(); b: @bg; c: @accent; }', '.q { r: s; } .z { m: dark; b: black; c: gold; }'],
    ['a variable read before the import', '.z { b: @bg; } @import "theme";', '.z { b: black; } .q { r: s; }'],
    ['the arm the importing sheet\'s own value picks', '@import "theme"; @theme: light; .z { .m(); b: @bg; c: @accent; }', '.z { m: light; b: white; c: none; }'],
    ['a (reference) sheet\'s arm', '@import (reference) "theme"; .z { .m(); b: @bg; }', '.z { m: dark; b: black; }'],
    ['a later declaration of the same sheet', '@import "after"; .z { b: @v; }', '.z { b: later; }'],
    ['a later declaration of the importing sheet', '@import "theme"; @bg: grey; .z { b: @bg; }', '.q { r: s; } .z { b: grey; }']
  ])('an if() in an imported sheet declares into the importing sheet: %s', async (_case, source, css) => {
    await expect(render(source)).resolves.toBe(css);
  });
});
