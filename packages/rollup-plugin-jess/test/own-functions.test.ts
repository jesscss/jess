import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Compiler } from 'jess';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computed, element, exposing, follows, page, pageElements, plain, resolved, compiled, type Values } from './page.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A stylesheet with a script compiles in Deno, on the built packages: CI runs these after its full build. */
const built = fs.existsSync(new URL('../../jess/lib/index.js', import.meta.url));

/**
 * An author's own JavaScript function is part of the bundle, so a `set()` passes
 * through it again just like during compile (owner 2026-12-24; ledger A4): the
 * same function, the same arguments, its result read the same way.
 */
const own = (body: string): string => `@use "./own.js";\n${body}`;

describe.skipIf(!built)('an author function over an exposed variable', () => {
  it.each<[string, Values, readonly Values[]]>([
    ['@own.double(@gap)', { gap: '4px' }, [{ gap: '9px' }, { gap: '1.5rem' }, { gap: '10%' }]],
    ['@own.scale(@gap, @by)', { gap: '4px', by: '3' }, [{ gap: '9px' }, { by: '0.5' }]],
    ['@own.inverted(@brand)', { brand: '#c00' }, [{ brand: '#fff' }, { brand: '#123456' }]],
    ['@own.kind(@any)', { any: 'dark' }, [{ any: 'light' }, { any: 'red' }]],
    ['@own.shout(@name)', { name: '"home"' }, [{ name: '"about"' }, { name: '\'x\'' }]],
    ['@own.item(@list, 1)', { list: '1px 2px' }, [{ list: '3px 4px 5px' }]],
    ['@own.count(@list)', { list: '1px, 2px' }, [{ list: '3px, 4px, 5px' }]],
    ['@own.same(@list)', { list: '1px 2px, 3px' }, [{ list: '3px 4px, 5px 6px' }]],

    /* Nested with Less's functions both ways, with math and through a variable. */
    ['@own.double(@less.ceil(@gap))', { gap: '4.2px' }, [{ gap: '9.1px' }]],
    ['@less.ceil(@own.scale(@gap, 0.3))', { gap: '4px' }, [{ gap: '9px' }]],
    ['@less.lightness(@own.inverted(@brand))', { brand: '#c00' }, [{ brand: '#fff' }]],
    ['@less.lightness(@less.darken(@own.hex(@brand), 10%))', { brand: '#c00' }, [{ brand: '#fff' }]],
    ['@less.if(((@own.scale(@gap, 2) + 1px) > 10px), a, b)', { gap: '4px' }, [{ gap: '9px' }]],
    ['@own.double(@own.larger(@gap, @other))', { gap: '4px', other: '2px' }, [{ gap: '1px' }, { other: '7px' }]],
    ['@b', { gap: '4px', b: '@own.double(@gap)' }, [{ gap: '9px' }, { b: '1px' }]],
    ['@own.double(@b)', { gap: '4px', b: '@own.scale(@gap, 2)' }, [{ gap: '9px' }, { b: '1px' }]],

    /* A list it returns, whole and for a function. */
    ['@own.steps(@gap)', { gap: '4px' }, [{ gap: '9px' }]],
    ['@less.extract(@own.steps(@gap), 2)', { gap: '4px' }, [{ gap: '9px' }]],

    /* In a condition, a string and an address. */
    ['@less.if((@own.isBig(@gap)), a, b)', { gap: '4px' }, [{ gap: '9px' }, { gap: '1px' }]],
    ['@less.if((@own.scale(@gap, 2) > 10px), @own.double(@gap), @gap)', { gap: '4px' }, [{ gap: '9px' }, { gap: '1px' }]],
    ['@less.if((@own.kind(@any) = Color), a, b)', { any: 'dark' }, [{ any: 'red' }, { any: 'off' }]],
    ['"is @{l}"; @l: @own.double(@gap)', { gap: '4px' }, [{ gap: '9px' }]],
    ['url("@{l}.png"); @l: @own.word(@any)', { any: 'dark' }, [{ any: 'light' }]]
  ])('%s with %o', async (value, values, given) => {
    await follows(own(`.a { v: ${value}; }`), values, given);
  });

  it.each(['@own.steps(@gap)[2]', '@l[1]; @l: @own.steps(@gap)', '1; .m(@own.steps(@gap)); .m(@l...) { w: @l; }', '@own.sizes(@gap)[sm]', '@r[sm]; @r: @own.sizes(@gap)'])('says a list or an object it returns is read for its parts: %s', async (value) => {
    await expect(compiled(exposing({ gap: '4px' }, own(`.a { v: ${value}; }`)), 'less')).rejects.toMatchObject({ reason: expect.stringContaining('read for its parts') });
  });

  it('is followed in two stylesheets of one page', async () => {
    const one = await page(exposing({ gap: '4px' }, own('.a { v: @own.double(@gap); }')));
    const two = await page(exposing({ gap: '6px' }, own('.b { v: @own.scale(@gap, 3); }')));
    pageElements();
    const root = element();
    one.set({ gap: '9px' }, root);
    two.set({ gap: '9px' }, root);
    expect(resolved(one.css, computed(root))).toBe(await compiled(plain({ gap: '9px' }, own('.a { v: @own.double(@gap); }')), 'less'));
    expect(resolved(two.css, computed(root))).toBe(await compiled(plain({ gap: '9px' }, own('.b { v: @own.scale(@gap, 3); }')), 'less'));
  });

  it('is imported from the file the compile loaded, for a stylesheet in another folder and a package', async () => {
    const files: [string, string][] = [
      ['parts/box.less', '@use "./sizes.js";\n@use "my-fns";\n@expose gap;\n@gap: 4px;\n.a { v: @sizes.plus(@gap); w: @my-fns.twice(@gap); }'],
      ['parts/sizes.js', 'import { one } from "./one.js";\nexport const plus = size => `${size.value + one}px`;\n'],
      ['parts/one.js', 'export const one = 1;\n'],
      ['node_modules/my-fns/package.json', '{ "name": "my-fns", "type": "module", "exports": "./index.js" }'],
      ['node_modules/my-fns/index.js', 'export const twice = size => `${size.value * 2}px`;\n']
    ];
    const { vars, css } = await page('@compose "./parts/box.less";', 'less', files);
    expect(resolved(css, {})).toBe('.a {\n  v: 5px;\n  w: 8px;\n}\n');
    expect(resolved(css, vars({ gap: '9px' }))).toBe('.a {\n  v: 10px;\n  w: 18px;\n}\n');
  });

  it('has the same generated name on every machine', async () => {
    const compiler = new Compiler();
    const names = [];
    for (const home of ['one', 'two/deeper']) {
      const directory = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jess-names-')), home);
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(path.join(directory, 'own.js'), 'export const double = size => `${size.value * 2}px`;\n');
      const cwd = vi.spyOn(process, 'cwd').mockReturnValue(directory);
      const { css } = await compiler.renderToResult({ filePath: path.join(directory, 'theme.less'), source: exposing({ gap: '4px' }, own('.a { v: @own.double(@gap); }')), language: 'less' });
      cwd.mockRestore();
      fs.rmSync(directory, { recursive: true });
      names.push(/--gap-double-\w+-\w+/.exec(css)?.[0]);
    }
    compiler.dispose();
    expect(names[0]).toBeDefined();
    expect(names[1]).toBe(names[0]);
  });

  it('bundles only the kinds of value its functions are given', async () => {
    const { code } = await page(exposing({ gap: '4px' }, own('.a { v: @own.double(@gap); }')));
    expect(code).toContain('"Dimension"');
    expect(code).not.toMatch(/aliceblue|this\.originalForm|class \w+ extends Node\s*\{[^}]*"Quoted"/);
  });

  it('says what a page cannot give a function', async () => {
    const { set, vars } = await page(exposing({ gap: '4px' }, own('.a { v: @own.double(@gap); w: @own.halved(@gap); }')));
    pageElements();
    expect(() => vars({ gap: 'red' })).toThrow('`gap` received `red`: double() was compiled with a number here, so give one.');
    expect(() => set({ gap: '#fff' })).toThrow(TypeError);
    const greeting = await page(exposing({ name: '"Ann"' }, own('.a { v: @own.shout(@name); }')));
    expect(() => greeting.vars({ name: 'Zoë' })).toThrow('`name` received `Zoë`: shout() was compiled with a string in quotes here, so give one.');
  });
});

describe.skipIf(!built)('an author function that returns nothing', () => {
  it.each(['""', 'null', 'undefined'])('leaves no compiled value on the page: %s', async (nothing) => {
    const { css, set } = await page('@use "./f.js";\n@expose t;\n@t: dark;\n.a { v: @f.f(@t); }', 'less', [['f.js', `export const f = t => t.value === 'off' ? ${nothing} : 'on';\n`]]);
    const { root } = pageElements();
    set({ t: 'off' });
    expect(resolved(css, computed(root))).toMatch(/v:\s+;/);
  });
});

describe.skipIf(!built)('an author function a page cannot run', () => {
  const sheet = (use: string): string => `@use "./${use}.js";\n@expose gap;\n@gap: 4px;\n.a { v: @${use}.f(@gap); }`;

  it('is a located error when it is async', async () => {
    await expect(page(sheet('later'), 'less', [['later.js', 'export const f = async size => size;\n']]))
      .rejects.toThrow('here it is read as the input of an async function, which a page cannot wait for');
  });

  it.each(['node:fs', 'fs', 'npm:left-pad'])('is an error that names the script when it imports %s', async (module) => {
    const files: [string, string][] = [['disk.js', 'import { read } from "./read.js";\nexport const f = size => read(size);\n'], ['read.js', `export const read = size => size;\nexport const later = () => import("${module}");\n`]];
    await expect(page(sheet('disk'), 'less', files)).rejects.toThrow(new RegExp(`read\\.js\` imports \`${module}\`, which a browser cannot run\\. \`.*theme\\.less\` calls a function of it with an exposed variable`));
  });
});
