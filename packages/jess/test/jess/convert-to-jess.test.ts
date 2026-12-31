/**
 * `Compiler.convertToJess` points each converted import at the file the render
 * loaded. `.jess` imports name that file — no extension inference — so a Less
 * `@compose "b.less"` and an extension-less `@import "c"` both name the
 * converted sibling, and the `.jess` renders the CSS the `.less` does.
 */
import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Compiler } from '../../src/index.js';

/* Whether this file system matches names case-insensitively (macOS and Windows by default). */
const caseInsensitive = (() => {
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-to-jess-case-'));
  fs.writeFileSync(path.join(probe, 'a'), '');
  const insensitive = fs.existsSync(path.join(probe, 'A'));
  fs.rmSync(probe, { recursive: true, force: true });
  return insensitive;
})();

describe('Compiler.convertToJess', () => {
  let dir = '';
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('names the loaded file for a compose and an extension-less import', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-to-jess-'));
    fs.writeFileSync(path.join(dir, 'a.less'), '@compose "b.less";\n@import "c";\n.a { w: 1; }\n');
    fs.writeFileSync(path.join(dir, 'b.less'), '@b: red;\n.b { x: 1; }\n');
    fs.mkdirSync(path.join(dir, 'lib'));
    fs.writeFileSync(path.join(dir, 'c.less'), '@import "lib/d";\n.c { y: 2; }\n');
    fs.writeFileSync(path.join(dir, 'lib/d.less'), '.d { z: 3; }\n');

    const compiler = new Compiler();
    try {
      const { files, errors } = await compiler.convertToJess(path.join(dir, 'a.less'));
      expect(errors).toEqual([]);
      const printed = files.map(file => [path.relative(fs.realpathSync(dir), fs.realpathSync(file.source)), 'jess' in file ? file.jess : file.gaps]);
      expect(printed).toEqual([
        ['a.less', '@-compose "./b.jess";\n@-import "./c.jess";\n.a {\n  w: 1;\n}\n'],
        ['b.less', '$b: red;\n.b {\n  x: 1;\n}\n'],
        ['c.less', '@-import "./lib/d.jess";\n.c {\n  y: 2;\n}\n'],
        ['lib/d.less', '.d {\n  z: 3;\n}\n']
      ]);
      for (const file of files) {
        fs.writeFileSync(file.jessPath, 'jess' in file ? file.jess : '');
      }
      expect(await compiler.render(path.join(dir, 'a.jess'))).toBe(await compiler.render(path.join(dir, 'a.less')));
    } finally {
      compiler.dispose();
    }
  });

  /* `.jess` reads the commas of a `var()` fallback as part of it, as CSS does. */
  it.each(['var(--f, "A", sans-serif)', 'var(--x, [a])', 'var(--x, [1px 2px])', 'var(--x, (a; b))'])('writes %s so that it reads back the same', async (value) => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-to-jess-'));
    fs.writeFileSync(path.join(dir, 'a.less'), `.a { w: ${value}; }\n`);
    const compiler = new Compiler();
    try {
      const { files: [file] } = await compiler.convertToJess(path.join(dir, 'a.less'));
      expect(file).toHaveProperty('jess');
      fs.writeFileSync(file!.jessPath, 'jess' in file! ? file.jess : '');
      expect(await compiler.render(path.join(dir, 'a.jess'))).toBe(`.a {\n  w: ${value};\n}\n`);
    } finally {
      compiler.dispose();
    }
  });

  /* `@-import` may sit in a block, where a Less import's conditions put it; `@-compose` may not (owner 2026-12-25). */
  it('writes an import in a block, or with a media query, as an @-import in the block', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-to-jess-'));
    fs.writeFileSync(path.join(dir, 'lib.less'), '@c: red;\n.lib { a: @c; }\n');
    fs.writeFileSync(path.join(dir, 'print.less'), '.lib { a: b; }\n');
    const nested = '  @-import "./lib.jess";\n';
    const compiler = new Compiler();
    try {
      for (const [less, jess] of [
        ['@import "print" screen;', '@media screen {\n  @-import "./print.jess";\n}\n'],
        ['@import "print" layer(base) supports(a: b) screen;', '@media screen {\n  @supports (a: b) {\n    @layer base {\n      @-import "./print.jess";\n    }\n  }\n}\n'],
        ['@import "print" layer(base);\n@import "x.css" layer(top);', '@layer base;\n@import "x.css" layer(top);\n@layer base {\n  @-import "./print.jess";\n}\n'],
        ['@media print { @import "lib"; }', `@media print {\n${nested}}\n`],
        ['@supports (display: grid) { @import "lib"; }', `@supports (display: grid) {\n${nested}}\n`],
        ['@layer base { @import "lib"; }', `@layer base {\n${nested}}\n`],
        ['.a { @import "lib"; b: @c; }', `.a {\n${nested}  b: $^c;\n}\n`],
        ['.m() { @import "lib"; }\n.a { .m(); }', `.m() {\n${nested}}\n.a {\n  $ > .m();\n}\n`]
      ] as const) {
        fs.writeFileSync(path.join(dir, 'a.less'), less);
        const { files, errors } = await compiler.convertToJess(path.join(dir, 'a.less'), undefined, { overwrite: true });
        expect(errors, less).toEqual([]);
        for (const file of files) {
          expect('gaps' in file ? file.gaps : [], less).toEqual([]);
          fs.writeFileSync(file.jessPath, 'jess' in file ? file.jess : '');
        }
        expect(fs.readFileSync(path.join(dir, 'a.jess'), 'utf8'), less).toBe(jess);
        const css = await compiler.render(path.join(dir, 'a.jess'));
        expect(css, less).toContain('.lib');
        expect(css, less).toBe(await compiler.render(path.join(dir, 'a.less')));
      }

      /* Less gives `@c` to the importing file, which a `.jess` block would not (ledger N13). */
      fs.writeFileSync(path.join(dir, 'names.less'), '@import "lib";\n');
      for (const sheet of ['lib', 'names']) {
        fs.writeFileSync(path.join(dir, 'a.less'), `@import "${sheet}" screen;\n.a { b: @c; }\n`);
        const { files } = await compiler.convertToJess(path.join(dir, 'a.less'), undefined, { overwrite: true });
        expect(files.find(file => file.source.endsWith('a.less')), sheet)
          .toMatchObject({ gaps: [{ nodeType: 'StyleImport', reason: expect.stringContaining('declares variables or mixins') }] });
      }
    } finally {
      compiler.dispose();
    }
  });

  /* `.less` reads these with a warning; `.jess` has neither (ledger A25). */
  it('has no form for a digit-led name', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-to-jess-'));
    fs.writeFileSync(path.join(dir, 'a.less'), '@14px: 1rem;\n.a { b: @14px; }\n');
    const compiler = new Compiler();
    try {
      const { files } = await compiler.convertToJess(path.join(dir, 'a.less'), { suppressWarnings: true });
      expect(files).toMatchObject([{ gaps: [expect.anything()] }]);
    } finally {
      compiler.dispose();
    }
  });

  /* An import the render left a CSS `@import` is written as authored, `url()` and all, not as a `.jess` import. */
  it('writes an import that stays CSS as authored', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-to-jess-'));
    fs.writeFileSync(path.join(dir, 'a.less'), '@import url("https://fonts.example/css?family=X");\n@import "theme.less";\n.a { w: 1; }\n');
    fs.writeFileSync(path.join(dir, 'theme.less'), '.t { x: 1; }\n');

    const UNPROCESSED = { language: { less: { processImports: false } } };
    const compiler = new Compiler();
    try {
      const plain = await compiler.convertToJess(path.join(dir, 'a.less'));
      expect(plain.errors).toEqual([]);
      expect(plain.files[0] && 'jess' in plain.files[0] ? plain.files[0].jess : plain.files[0])
        .toBe('@import url("https://fonts.example/css?family=X");\n@-import "./theme.jess";\n.a {\n  w: 1;\n}\n');

      /* `processImports: false` drops both imports from the CSS; `.jess` has no such policy to convert them to. */
      const unprocessed = await compiler.convertToJess(path.join(dir, 'a.less'), UNPROCESSED);
      expect(unprocessed.errors).toEqual([]);
      const [entry] = unprocessed.files;
      expect(entry && 'gaps' in entry ? entry.gaps.map(gap => gap.nodeType) : entry).toEqual(['StyleImport', 'StyleImport']);
    } finally {
      compiler.dispose();
    }
  });

  /* A `.jess` prelude takes CSS leaves or a whole `${name}`; a computed splice has no spelling there. */
  it('reports a computed splice in a prelude as a gap', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-to-jess-'));
    fs.writeFileSync(path.join(dir, 'a.scss'), '$tablet: 768px;\n.a {\n  @media (min-width: #{$tablet + 1px}) {\n    b: c;\n  }\n}\n');

    const compiler = new Compiler();
    try {
      const { files, errors } = await compiler.convertToJess(path.join(dir, 'a.scss'));
      expect(errors).toEqual([]);
      expect(files[0] && 'gaps' in files[0] ? files[0].gaps.map(gap => gap.nodeType) : files[0]).toEqual(['Interpolation']);
    } finally {
      compiler.dispose();
    }
  });

  /* Sass finds `@use "theme"` as `_theme.scss`; `.jess` names that file. */
  it('names the partial a Sass `@use` loaded', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-to-jess-'));
    fs.writeFileSync(path.join(dir, 'a.scss'), '@use "theme" as *;\n.x { @include scheme(dark) { b: c; } }\n');
    fs.writeFileSync(path.join(dir, '_theme.scss'), '@mixin scheme($name) {\n  @media (prefers-color-scheme: #{$name}) {\n    @content;\n  }\n}\n');

    const compiler = new Compiler();
    try {
      const { files, errors } = await compiler.convertToJess(path.join(dir, 'a.scss'));
      expect(errors).toEqual([]);
      const [entry, theme] = files;
      expect(entry && 'jess' in entry ? entry.jess : entry).toContain('@-compose "./_theme.jess" as *;');
      expect(theme && 'jess' in theme ? theme.jess : theme).toContain('@media (prefers-color-scheme: ${name}) {');
      for (const file of files) {
        fs.writeFileSync(file.jessPath, 'jess' in file ? file.jess : '');
      }
      const css = await compiler.render(path.join(dir, 'a.scss'));
      expect(css).toContain('@media (prefers-color-scheme: dark)');
      expect(await compiler.render(path.join(dir, 'a.jess'))).toBe(css);
    } finally {
      compiler.dispose();
    }
  });

  /* `b.less` and `b.scss` both convert to `b.jess`; `b.jess` holds only one of them, so an import of the other is a gap. */
  it('reports every import of a file whose `.jess` path another file takes', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-to-jess-'));
    fs.writeFileSync(path.join(dir, 'a.less'), '@import "b.less";\n@import "b.scss";\n@import "c";\n');
    fs.writeFileSync(path.join(dir, 'b.less'), '.b { x: 1; }\n');
    fs.writeFileSync(path.join(dir, 'b.scss'), '.s { y: 2; }\n');
    fs.writeFileSync(path.join(dir, 'c.less'), '@import "b.scss";\n');

    const compiler = new Compiler();
    try {
      const { files, errors } = await compiler.convertToJess(path.join(dir, 'a.less'));
      expect(errors).toEqual([]);
      const printed = files.map(file =>
        [path.relative(fs.realpathSync(dir), fs.realpathSync(file.source)), 'jess' in file ? file.jess : file.gaps.map(gap => gap.nodeType)]);
      expect(printed).toEqual([
        ['a.less', ['StyleImport']],
        ['b.less', '.b {\n  x: 1;\n}\n'],
        ['b.scss', ['Stylesheet']],
        ['c.less', ['StyleImport']]
      ]);
    } finally {
      compiler.dispose();
    }
  });

  /* A `.jess` file the render loaded is never a converted file's target: writing it would destroy what the render read. */
  it('reports a file whose `.jess` path is a file the render loaded', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-to-jess-'));
    fs.writeFileSync(path.join(dir, 'a.less'), '@import "b.less";\n@import "b.jess";\n.a{w:1}\n');
    fs.writeFileSync(path.join(dir, 'b.less'), '.b{x:1}\n');
    fs.writeFileSync(path.join(dir, 'b.jess'), '.authored-jess{y:2}\n');

    const compiler = new Compiler();
    try {
      const { files, errors } = await compiler.convertToJess(path.join(dir, 'a.less'));
      expect(errors).toEqual([]);
      const printed = files.map(file =>
        [path.relative(fs.realpathSync(dir), fs.realpathSync(file.source)), 'jess' in file ? file.jess : file.gaps.map(gap => gap.nodeType)]);
      expect(printed).toEqual([
        ['a.less', ['StyleImport']],
        ['b.less', ['Stylesheet']]
      ]);
    } finally {
      compiler.dispose();
    }
  });

  /*
   * The output prelude takes the CSS `@import`s of the entry and of every file it
   * imports (ledger N9); a `.jess` CSS `@import` is written where it stands, so
   * the entry's are written first, a web address among them, and an imported file's
   * is a gap.
   */
  it('writes the entry\'s prelude CSS imports first and reports the ones `.jess` cannot place', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-to-jess-'));
    fs.writeFileSync(path.join(dir, 'a.less'), '@import "t.less";\n@import "x.css";\n@import "x.css";\n.a { w: 1; }\n@import url("https://fonts.example/css");\n');
    fs.writeFileSync(path.join(dir, 't.less'), '@import "y.css";\n.t { x: 1; }\n');

    const compiler = new Compiler();
    try {
      const { files, errors } = await compiler.convertToJess(path.join(dir, 'a.less'));
      expect(errors).toEqual([]);
      expect(files.map(file => ('jess' in file ? file.jess : file.gaps.map(gap => gap.nodeType)))).toEqual([
        '@import "x.css";\n@import url("https://fonts.example/css");\n@-import "./t.jess";\n.a {\n  w: 1;\n}\n',
        ['AtRuleStatement']
      ]);

      fs.writeFileSync(path.join(dir, 'a.less'), '@import "theme.less";\n@import "x.css";\n@import "x.css";\n.a { w: 1; }\n');
      fs.writeFileSync(path.join(dir, 'theme.less'), '.t { x: 1; }\n');
      const converted = await compiler.convertToJess(path.join(dir, 'a.less'));
      const [entry] = converted.files;
      expect(entry && 'jess' in entry ? entry.jess : entry).toBe('@import "x.css";\n@-import "./theme.jess";\n.a {\n  w: 1;\n}\n');
    } finally {
      compiler.dispose();
    }
  });

  it.each([
    ['a web font', '@import "https://fonts.example/css";\n.t { x: 1; }\n', '@import "https://fonts.example/css";\n.t {\n  x: 1;\n}\n'],
    ['the order of the layers', '@layer reset, base;\n', '@layer reset, base;\n']
  ])('writes an import that did not move where it stands: %s first in an imported file', async (_name, sheet, jess) => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-to-jess-'));
    fs.writeFileSync(path.join(dir, 't.less'), sheet);
    fs.writeFileSync(path.join(dir, 'a.less'), '@import "t.less";\n.a { w: 1; }\n');

    const compiler = new Compiler();
    try {
      const { files } = await compiler.convertToJess(path.join(dir, 'a.less'));
      expect(files.map(file => ('jess' in file ? file.jess : file.gaps))).toEqual(['@-import "./t.jess";\n.a {\n  w: 1;\n}\n', jess]);
    } finally {
      compiler.dispose();
    }
  });

  /*
   * Ledger A19: a conversion whose render reaches a stylesheet script runs whole
   * in the sandbox, as `safeRender` does: the script reports where it ran.
   */
  it('converts in the sandbox once the render reaches a script', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-to-jess-'));
    fs.writeFileSync(path.join(dir, 'p.js'), `module.exports = { install(less, pm, functions) {
  functions.add('where', () => { throw new Error('in the engine: ' + String(globalThis[Symbol.for('@jesscss/plugin-js/engine')] === true)); });
} };\n`);
    fs.writeFileSync(path.join(dir, 'a.less'), '@plugin "./p.js";\n.a { w: where(); }\n');

    const compiler = new Compiler();
    try {
      const { files, errors, warnings } = await compiler.convertToJess(path.join(dir, 'a.less'));
      expect(errors).toEqual([]);
      expect(warnings.map(warning => warning.reason).join('\n')).toContain('in the engine: true');
      expect(files.map(file => file.jessPath)).toEqual([path.join(dir, 'a.jess')]);
    } finally {
      compiler.dispose();
    }
  }, 60_000);

  /*
   * A `.jess` path that already exists is never written without `overwrite`,
   * and never, even with it, when it is a symlink or a file the render loaded,
   * however the import spells it. The file that cannot be written, and its
   * importer, are gaps.
   */
  it.each([
    'font: 12px/@x Arial;',
    'b: 1 / @x;',
    'b: @x / 2;',
    'b: 100% - @x / 2;'
  ])('under `math: always` prints the CSS the `.less` does: %s', async (declaration) => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-to-jess-'));
    const less = path.join(dir, 'a.less');
    fs.writeFileSync(less, `@x: var(--x); .a { ${declaration} }`);

    const compiler = new Compiler({ compile: { mathMode: 'always' } });
    try {
      const { files, errors } = await compiler.convertToJess(less);
      expect(errors).toEqual([]);
      for (const file of files) {
        fs.writeFileSync(file.jessPath, 'jess' in file ? file.jess : '');
      }
      expect(await compiler.render(path.join(dir, 'a.jess'))).toBe(await compiler.render(less));
    } finally {
      compiler.dispose();
    }
  });

  describe('an existing `.jess` path', () => {
    const convert = async (overwrite: boolean) => {
      const compiler = new Compiler();
      try {
        const { files, errors } = await compiler.convertToJess(path.join(dir, 'a.less'), undefined, { overwrite });
        expect(errors).toEqual([]);
        return Object.fromEntries(files.map(file => [path.basename(file.source), 'jess' in file ? 'jess' : file.gaps.map(gap => gap.reason).join(' | ')]));
      } finally {
        compiler.dispose();
      }
    };
    const setUp = (entry: string, more: (at: string) => void) => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-to-jess-'));
      fs.writeFileSync(path.join(dir, 'a.less'), entry);
      fs.writeFileSync(path.join(dir, 'b.less'), '.b{x:1}\n');
      more(dir);
    };

    it.runIf(caseInsensitive)('is a gap when the render loaded it under another case', async () => {
      setUp('@import "b.less";\n@import "B.jess";\n.a{w:1}\n', at => fs.writeFileSync(path.join(at, 'b.jess'), '.authored-jess{y:2}\n'));
      expect((await convert(false))['b.less']).toContain('would overwrite an existing file');
      expect((await convert(true))['b.less']).toContain('is a file this render loaded');
      expect(fs.readFileSync(path.join(dir, 'b.jess'), 'utf8')).toBe('.authored-jess{y:2}\n');
    });

    it('is a gap when the render loaded it through a folder alias', async () => {
      setUp('@import "b.less";\n@import "alias/b.jess";\n.a{w:1}\n', (at) => {
        fs.writeFileSync(path.join(at, 'b.jess'), '.authored-jess{y:2}\n');
        fs.symlinkSync('.', path.join(at, 'alias'), 'dir');
      });
      expect((await convert(false))['b.less']).toContain('would overwrite an existing file');
      expect((await convert(true))['b.less']).toContain('is a file this render loaded');
    });

    it('is a gap when it is a symlink to a file the render loaded', async () => {
      setUp('@import "b.less";\n@import "real.jess";\n.a{w:1}\n', (at) => {
        fs.writeFileSync(path.join(at, 'real.jess'), '.authored-jess{y:2}\n');
        fs.symlinkSync('real.jess', path.join(at, 'b.jess'));
      });
      expect((await convert(false))['b.less']).toContain('is a symlink');
      expect((await convert(true))['b.less']).toContain('is a symlink');
    });

    /* Under pnpm a `node_modules/.pnpm` file is a hard link into the global store: writing it would change every project's copy. */
    it('is a gap, even with `overwrite`, when it is hard-linked', async () => {
      setUp('@import "b.less";\n.a{w:1}\n', (at) => {
        fs.writeFileSync(path.join(at, 'store.jess'), '.shared{y:2}\n');
        fs.linkSync(path.join(at, 'store.jess'), path.join(at, 'b.jess'));
      });
      expect((await convert(true))['b.less']).toContain('is a hard-linked file');
      expect(fs.readFileSync(path.join(dir, 'store.jess'), 'utf8')).toBe('.shared{y:2}\n');
    });

    it('is a gap unless `overwrite` is set when the render did not load it', async () => {
      setUp('@import "b.less";\n.a{w:1}\n', at => fs.writeFileSync(path.join(at, 'b.jess'), '.stale{y:2}\n'));
      const kept = await convert(false);
      expect(kept['a.less']).toContain('cannot be written');
      expect(kept['b.less']).toContain('would overwrite an existing file');
      const replaced = await convert(true);
      expect([replaced['a.less'], replaced['b.less']]).toEqual(['jess', 'jess']);
    });
  });

  /*
   * A partial reached through a symlink keeps the path the render spelled on
   * both routes, so the converted importer's `@-import` names the file written.
   */
  it('names a symlinked partial the same way in the sandbox as in this process', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-to-jess-'));
    fs.mkdirSync(path.join(dir, 'real'));
    fs.writeFileSync(path.join(dir, 'real', 'in.less'), '.r { x: 1; }\n');
    fs.symlinkSync(path.join('real', 'in.less'), path.join(dir, 'in-link.less'));
    fs.writeFileSync(path.join(dir, 'm.js'), 'export const dbl = (n) => n;\n');
    fs.writeFileSync(path.join(dir, 'here.less'), '@import "in-link.less";\n.a { w: 1; }\n');
    fs.writeFileSync(path.join(dir, 's2.less'), '@-use "./m.js";\n@import "in-link.less";\n.a { w: 1; }\n');

    const compiler = new Compiler();
    try {
      const partial = async (entry: string) => {
        const { files, errors } = await compiler.convertToJess(path.join(dir, entry), { suppressWarnings: true });
        expect(errors).toEqual([]);
        return files.find(file => path.basename(file.source) === 'in-link.less');
      };
      const here = await partial('here.less');
      const sandboxed = await partial('s2.less');
      expect(here).toEqual({ source: path.join(dir, 'in-link.less'), jessPath: path.join(dir, 'in-link.jess'), jess: '.r {\n  x: 1;\n}\n' });
      expect(sandboxed).toEqual(here);

      const { files } = await compiler.convertToJess(path.join(dir, 's2.less'), { suppressWarnings: true });
      for (const file of files) {
        fs.writeFileSync(file.jessPath, 'jess' in file ? file.jess : '', { flag: 'wx' });
      }
      const css = await compiler.render(path.join(dir, 's2.less'), { suppressWarnings: true });
      expect(css).toContain('.r {');
      expect(await compiler.render(path.join(dir, 's2.jess'), { suppressWarnings: true })).toBe(css);
    } finally {
      compiler.dispose();
    }
  }, 60_000);

  /* A lone grayscale(), invert() or contrast() goes by where it stands (docs/design/CSS-NATIVE-BUILTINS.md Q13); `$name(…)` is always the colour. */
  it.each([
    ['.scss', 'a { filter: grayscale(var(--x)); color: grayscale(var(--x)); }'],
    ['.scss', 'a { filter: blur(1px) invert(var(--x)); color: invert(var(--x)); }'],
    ['.scss', 'a { filter: grayscale(50%); color: invert(1); filter: saturate(50%); color: saturate(var(--x)); }'],
    ['.scss', '$f: grayscale(var(--x));\na { filter: $f; }'],
    ['.scss', 'a { color: grayscale(#800); filter: drop-shadow(0 0 1px grayscale(var(--x))); }'],
    ['.scss', '@use "sass:color";\na { color: color.grayscale(var(--x)); border-color: color.invert(var(--x)); }'],
    ['.scss', 'a { color: lighten(var(--a), 10%); color: mix(var(--a), #fff, 25%); color: transparentize(var(--a), .1); color: rgba(currentcolor, .5); }'],
    ['.less', '.a { filter: contrast(var(--x)); color: contrast(var(--x)); }'],
    ['.less', '@f: contrast(var(--x));\n.a { filter: @f; }'],
    ['.scss', '$c: var(--x);\na { filter: grayscale($c); }'],
    ['.scss', '$c: var(--x);\na { backdrop-filter: blur(1px) grayscale($c); }'],
    ['.scss', '@mixin m($c) { filter: grayscale($c); }\na { @include m(var(--x)); }'],
    ['.scss', '@each $c in var(--x), var(--y) { a { filter: invert($c); } }'],
    ['.scss', '$c: .5;\na { filter: grayscale($c); }'],
    ['.scss', '$c: var(--x);\na { filter: saturate($c); color: grayscale($c); }'],
    ['.less', '@c: var(--x);\n.a { filter: contrast(@c); color: contrast(@c); }'],
    ['.less', '.m(@c) { filter: contrast(@c); }\n.a { .m(var(--x)); }'],
    ['.scss', '$x: var(--x);\na { a: $x * 2; b: $x + 1px; c: 1 - $x; d: $x % 3; e: -$x; f: $x / 2; g: ($x * 2) + 1; h: ($x * 2) % 3; }'],
    ['.scss', 'a { a: percentage(var(--x)); b: ceil(var(--x)); c: floor(var(--x)); d: round(var(--x)); e: round(var(--x), 5px); f: round(16px, 5px); }'],
    ['.scss', '@use "sass:math";\na { a: math.div(var(--x), 2); b: math.sqrt(var(--x)); c: math.abs(var(--x)); d: math.min(var(--x), 1); e: math.clamp(0, var(--x), 1); f: math.div(6in, 3px); }'],
    ['.less', '@use "#less";\n.a { a: @less.sqrt(var(--x)); b: @less.abs(var(--x)); c: @less.min(var(--x), 1); }']
  ])('renders the same through .jess: %s %s', async (extension, source) => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-to-jess-'));
    const entry = path.join(dir, `a${extension}`);
    fs.writeFileSync(entry, source);
    const compiler = new Compiler({ output: { collapseNesting: true } });
    try {
      const { files, errors } = await compiler.convertToJess(entry, { suppressWarnings: true });
      expect(errors).toEqual([]);
      for (const file of files) {
        fs.writeFileSync(file.jessPath, 'jess' in file ? file.jess : '');
      }
      expect(await compiler.render(path.join(dir, 'a.jess'), { suppressWarnings: true })).toBe(await compiler.render(entry, { suppressWarnings: true }));
    } finally {
      compiler.dispose();
    }
  });
});
