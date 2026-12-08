import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { emitJess } from '@jesscss/core';
import { parse as parseLess } from '@jesscss/less-parser';
import { Compiler } from '../../src/index.js';
import lessPlugin from '@jesscss/plugin-less';
import jessPlugin from '@jesscss/plugin-jess';
import { lessCompatPlugin } from '@jesscss/plugin-less-compat';
import jsPlugin from '@jesscss/plugin-js';

/**
 * Ledger P37: a function call that is emitted as written may not lose content,
 * and a call standing alone in statement position may only leave a statement
 * (raw text, or nothing) behind; a value dumped there is an evaluation error.
 */
const compiler = new Compiler({
  output: { collapseNesting: true },
  compile: { plugins: [lessPlugin(), jessPlugin()] }
});

const less = (source: string) => compiler.renderString(source, { language: 'less' });
const jess = (source: string) => compiler.renderString(source, { language: 'jess' });
const notAStatement = expect.objectContaining({ code: 'eval/invalid-statement' });

describe('a ruleset argument to a call emitted as written (P37, jess#290)', () => {
  it('is written from its evaluated body while the other arguments evaluate', async () => {
    await expect(less('@c: red; @l: 1 2; a { x: foo(@l, { color: @c; }); }'))
      .resolves.toBe('a {\n  x: foo(1 2, { color: red; });\n}\n');
  });

  it('binds its own variable declarations silently, as a ruleset body does', async () => {
    await expect(less('a { x: foo({ @w: 2px; width: @w * 2; margin: 0 !important; }); }'))
      .resolves.toBe('a {\n  x: foo({ width: 4px; margin: 0 !important; });\n}\n');
  });

  it('evaluates a variable bound to a ruleset in the scope it was bound in', async () => {
    await expect(less('@c: red; @d: { color: @c; }; a { @c: blue; x: foo(@d); }'))
      .resolves.toBe('a {\n  x: foo({ color: red; });\n}\n');
  });

  it('modern: an unimported each() in a value writes its evaluated ruleset', async () => {
    await expect(less('@use "#less";\n@a: 2; @l: 1 2; a { x: each(@l, { v: @a; }); }'))
      .resolves.toBe('a {\n  x: each(1 2, { v: 2; });\n}\n');
  });

  it('follows the ruleset-body rules for merge, null and ruleset values', async () => {
    await expect(less('a { x: foo({ a+: 1; a+: 2; b+_: x; b+_: y; }); }'))
      .resolves.toBe('a {\n  x: foo({ a: 1, 2; b: x y; });\n}\n');
    await expect(jess('$d: @{ a: null; b: 1; }; a { x: foo($d); y: 2; }'))
      .resolves.toBe('a {\n  x: foo({ b: 1; });\n  y: 2;\n}\n');
    await expect(less('@r: { c: d; }; a { x: foo({ a: @r; }); }'))
      .rejects.toThrow(expect.objectContaining({ code: 'eval/ruleset-on-property' }));
  });

  it('is compressed with the output', async () => {
    const compressed = new Compiler({ output: { collapseNesting: true, compress: true }, compile: { plugins: [lessPlugin()] } });
    await expect(compressed.renderString('a { x: foo({ a: 1px; b: 2 !important; }); }', { language: 'less' }))
      .resolves.toBe('a{x:foo({a:1px;b:2!important})}');
  });

  /*
   * Ledger N16 (jess#294): a ruleset argument written out as-is follows the
   * output's formatting, not its authored layout — one line in pretty output,
   * compressed with compressed output.
   */
  it('writes an authored multi-line block on one line, comments included, compressed with the output', async () => {
    const source = 'a { x: foo({\n    v: 1;\n      /* c */ /*! k */\n    .n {\n      w: 2;\n    }\n  }); }';
    await expect(less(source))
      .resolves.toBe('a {\n  x: foo({ v: 1; /* c */ /*! k */ .n { w: 2; } });\n}\n');
    const compressed = new Compiler({ output: { collapseNesting: true, compress: true }, compile: { plugins: [lessPlugin()] } });
    await expect(compressed.renderString(source, { language: 'less' }))
      .resolves.toBe('a{x:foo({v:1;/*! k */.n{w:2}})}');
  });

  it('evaluates and keeps nested rules, at-rules, mixin calls and $prop reads', async () => {
    await expect(less('@c: red; a { x: foo({ .a { x: @c; } }); }'))
      .resolves.toBe('a {\n  x: foo({ .a { x: red; } });\n}\n');
    await expect(less('a { x: foo({ b: 1; @media (min-width: 1px) { c: 2; } }); }'))
      .resolves.toBe('a {\n  x: foo({ b: 1; @media (min-width: 1px) { c: 2; } });\n}\n');
    await expect(less('.m(@v) { a: @v; } a { x: foo({ .m(1); b: 2; }); }'))
      .resolves.toBe('a {\n  x: foo({ a: 1; b: 2; });\n}\n');
    await expect(less('a { x: foo({ a: 1; b: $a; }); }'))
      .resolves.toBe('a {\n  x: foo({ a: 1; b: 1; });\n}\n');
    await expect(less('@on: false; a { x: foo({ .a when (@on) { b: 1; } c: 2; }); }'))
      .resolves.toBe('a {\n  x: foo({ c: 2; });\n}\n');
  });

  it('keeps its block when a built-in fails and is written out as-is', async () => {
    await expect(less('@c: red; a { x: darken({ a: @c; }, 10%); }'))
      .resolves.toBe('a {\n  x: darken({ a: red; }, 10%);\n}\n');
  });

  it('a mixin call that would emit nested rules has no one-line form, so it raises rather than vanishing', async () => {
    await expect(less('.m() { .n { a: 1; } } a { x: foo({ .m(); }); }'))
      .rejects.toThrow(expect.objectContaining({ code: 'eval/ruleset-argument-with-rules' }));
  });

  it('.jess: a `@{ … }` block is written from its evaluated body, without the sigil', async () => {
    await expect(jess('$c: red; $l: 1 2; $d: @{ color: $c; }; a { x: foo($l, $d); }'))
      .resolves.toBe('a {\n  x: foo(1 2, { color: red; });\n}\n');
  });

  it('.jess: a block with params has no CSS spelling, so it raises rather than vanishing', async () => {
    await expect(jess('$f: @($x) { v: $x; }; a { x: foo($f); }'))
      .rejects.toThrow(expect.objectContaining({ code: 'eval/ruleset-argument-with-rules' }));
  });

  it('.jess: a `@{ … }` block is called in statement position', async () => {
    await expect(jess('$d: @{ color: red; }; a { $d(); }')).resolves.toBe('a {\n  color: red;\n}\n');
  });

  /* A ruleset in a declaration's value list has no CSS spelling either: it raises at the declaration, as the whole value does, rather than vanishing. */
  it('.jess: a `@{ … }` block in a declaration value list raises', async () => {
    await expect(jess('$d: @{ color: red; }; a { x: 1 $d; }'))
      .rejects.toThrow(expect.objectContaining({ code: 'eval/ruleset-on-property' }));
  });

  it('a Less ruleset in a declaration value list raises', async () => {
    await expect(less('@d: { v: 1; }; a { y: 1 @d; }'))
      .rejects.toThrow(expect.objectContaining({ code: 'eval/ruleset-on-property' }));
  });

  it('names an interpolated property by its evaluated name', async () => {
    await expect(less('@d: { v: 1; }; @p: x;\na {\n  @{p}: @d;\n}'))
      .rejects.toMatchObject({ code: 'eval/ruleset-on-property', line: 3, column: 3, reason: expect.stringContaining('"x"') });
  });

  /* Operands evaluate on the declaration's lane, so the ruleset is reported before the operation sees it. */
  it('raises for a ruleset operand at the declaration', async () => {
    await expect(less('@d: { v: 1; }; a { p: (1 + @d); }')).rejects.toMatchObject({ code: 'eval/ruleset-on-property', line: 1, column: 20 });
    await expect(jess('$d: @{ v: 1; }; a { p: $(1 + $d); }')).rejects.toMatchObject({ code: 'eval/ruleset-on-property', line: 1, column: 21 });
  });

  /* A declaration in a ruleset argument answers for what its value reaches (P47, P48). */
  it.each([
    ['css/legacy-ie-syntax', '@o: ~"x" progid:DX.Microsoft.Blur(pixelradius=2);'],
    ['css/invalid-value-punctuation', '@o: a~b;']
  ])('reports %s a variable reaches inside a ruleset argument at its declaration', async (code, variable) => {
    await expect(less(`${variable}\na {\n  x: foo({\n    filter: @o;\n  });\n}`)).rejects.toMatchObject({ code, line: 4, column: 5 });
  });

  it('a Less ruleset interpolated into an escaped string writes nothing', async () => {
    await expect(less('@d: { v: 1; }; a { x: ~"@{d}"; }')).resolves.toBe('a {\n  x: ;\n}\n');
  });

  it('any function receives a ruleset argument as its evaluated block', async () => {
    await expect(less('@d: { v: 1; }; a { z: e(@d); }')).resolves.toBe('a {\n  z: { v: 1; };\n}\n');
  });

  it('.less → .jess → .css equals .less → .css', async () => {
    const source = '@c: red; @d: { color: @c; }; @l: 1 2; a { x: foo(@l, @d); }';
    const direct = await less(source);
    const converted = emitJess(await parseLess(source));
    expect(direct).toBe('a {\n  x: foo(1 2, { color: red; });\n}\n');
    await expect(jess(converted)).resolves.toBe(direct);
  });
});

describe('a call standing alone in statement position (P37)', () => {
  it('emits raw text, at the root and in a declaration list', async () => {
    await expect(less('e(\'/* x */\');\na { b: c; }')).resolves.toBe('/* x */\na {\n  b: c;\n}\n');
    await expect(less('a { b: c; e(\'/* y */\'); }')).resolves.toBe('a {\n  b: c;\n  /* y */\n}\n');
  });

  it('emits raw text from escape(), which returns raw text as e() does', async () => {
    await expect(less('a { b: c; escape(\'a b\'); }')).resolves.toBe('a {\n  b: c;\n  a%20b\n}\n');
  });

  it('emits nothing for a function that returns nothing', async () => {
    await expect(less('a { b: c; e(\'\'); }')).resolves.toBe('a {\n  b: c;\n}\n');
    await expect(less('e(\'\');\na { b: c; }')).resolves.toBe('a {\n  b: c;\n}\n');
  });

  it('is the first statement of an at-rule written without a prelude, not its prelude', async () => {
    await expect(less('@r: { a: b; }; @layer { @r(); }')).resolves.toBe('@layer {\n  a: b;\n}\n');
    await expect(less('@r: { a: b; }; @font-face { font-family: x; @r(); }'))
      .resolves.toBe('@font-face {\n  font-family: x;\n  a: b;\n}\n');
    await expect(less('@font-face { e(\'/* k */\'); }')).resolves.toBe('@font-face {\n  /* k */\n}\n');
    await expect(less('@font-face { foo(); }')).rejects.toThrow(notAStatement);
    await expect(less('@unknown { a: b; foo(); }')).rejects.toThrow(notAStatement);
  });

  it.each([
    ['a call to no function', 'foo(1);'],
    ['a function that failed and was preserved as written', 'darken(foo);'],
    ['a CSS colour call left as written', 'hsl(1 2% 3%);'],
    ['a CSS gradient call left as written', 'linear-gradient(red, blue);'],
    ['a keyword result', 'isdefined(@x);'],
    ['a dimension result', 'unit(1px, em);'],
    ['a colour result', 'rgba(0,0,0,0);']
  ])('raises for %s, at the root and in a declaration list', async (_label, statement) => {
    await expect(less(`${statement}\na { b: c; }`)).rejects.toThrow(notAStatement);
    await expect(less(`a { b: c; ${statement} }`)).rejects.toThrow(notAStatement);
  });

  /* A call last in its body needs no `;`: it is the same statement as with one (jess#657). */
  it.each([
    ['a ruleset', 'a { b: c; boolean(true) }'],
    ['@media', '@media screen { a { b: c; } boolean(true) }'],
    ['a detached ruleset', '@r: { b: c; and(true, false) }\na { @r(); }'],
    ['an each() callback', '@l: 1 2; a { each(@l, { v: @value; not(false) }); }']
  ])('raises for a condition call last in %s, without its `;`', async (_label, source) => {
    await expect(less(source)).rejects.toThrow(notAStatement);
  });

  /*
   * A statement call's keyword arguments read as a value call's do, so the call
   * evaluates: to a colour, which is not statement-legal, or, missing an
   * argument, to the call left as written (jess#657).
   */
  it('raises for a statement call with keyword arguments', async () => {
    const colour = expect.objectContaining({ code: 'eval/invalid-statement', reason: expect.stringContaining('a Color `#cc0000`') });
    await expect(less('.a { darken(@color: red, @amount: 10%) }')).rejects.toThrow(colour);
    await expect(less('.a { darken(@color: red, @amount: 10%); }')).rejects.toThrow(colour);
    await expect(less('.a { darken(@color: red) }')).rejects.toThrow(notAStatement);
  });

  it('modern: an unimported Less built-in in statement position raises', async () => {
    await expect(less('@use "#less";\n@a: 2; @l: 1 2; a { each(@l, { v: @a; }); }')).rejects.toThrow(notAStatement);
    await expect(less('@use "#less";\na { if((true), { color: red; }); }')).rejects.toThrow(notAStatement);
  });

  it('names the call, what it produced, and what to do', async () => {
    await expect(less('a { foo(1); }')).rejects.toThrow(expect.objectContaining({
      reason: expect.stringContaining('The result of "foo()", a Keyword `foo(1)`, is a value'),
      fix: expect.stringContaining('import or define the function')
    }));
  });

  /*
   * Less 4.x `tree/call.js`: a legacy `@plugin` function's `false`/`true`/falsy
   * result is empty, another non-node result is raw text, and `null`/`undefined`
   * declines, leaving the plain call.
   */
  it('converts a legacy plugin function result as Less 4.x does', async () => {
    const plugin = {
      install(api: { functions: { functionRegistry: { addMultiple(fns: Record<string, (...args: unknown[]) => unknown>): void } } }) {
        api.functions.functionRegistry.addMultiple({
          storeFalse: () => false,
          storeTrue: () => true,
          storeZero: () => 0,
          rawText: () => '/* raw */',
          declined: () => undefined
        });
      }
    };
    const withPlugin = new Compiler({
      output: { collapseNesting: true },
      compile: { plugins: [lessPlugin(), lessCompatPlugin({ plugins: [plugin] })] }
    });
    const render = (source: string) => withPlugin.renderString(source, { language: 'less' });
    await expect(render('a { b: c; storeFalse(); storeTrue(); storeZero(); }')).resolves.toBe('a {\n  b: c;\n}\n');
    await expect(render('storeFalse();\na { b: c; }')).resolves.toBe('a {\n  b: c;\n}\n');
    await expect(render('a { b: c; rawText(); }')).resolves.toBe('a {\n  b: c;\n  /* raw */\n}\n');
    await expect(render('a { x: declined(1); }')).resolves.toBe('a {\n  x: declined(1);\n}\n');
    await expect(render('a { b: c; declined(1); }')).rejects.toThrow(notAStatement);
    await expect(render('a { x: storeFalse() + 1px; }')).rejects.toThrow(expect.objectContaining({ code: 'eval/empty-operand' }));
  });

  /* The file-based (sandboxed) `@plugin` path takes the same Less 4.x conversion. */
  it('converts a file-based legacy plugin result as Less 4.x does', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-p37-plugin-'));
    try {
      fs.writeFileSync(path.join(dir, 'p.js'), [
        'functions.add(\'raw\', function () { return new tree.Anonymous(\'/* raw */\'); });',
        'functions.add(\'word\', function () { return new tree.Keyword(\'word\'); });',
        'functions.add(\'nothing\', function () { return false; });'
      ].join('\n'), 'utf8');
      const entry = path.join(dir, 'main.less');
      fs.writeFileSync(entry, '@plugin "./p.js";\nraw();\nnothing();\na { b: word(); }\n', 'utf8');
      const withFilePlugin = new Compiler({
        compile: { plugins: [lessPlugin(), jsPlugin({ jsReadRoot: dir, runtimeApi: 'less' }), lessCompatPlugin()] }
      });
      await expect(withFilePlugin.render(entry)).resolves.toBe('/* raw */\na {\n  b: word;\n}\n');
      fs.writeFileSync(entry, '@plugin "./p.js";\nword();\n', 'utf8');
      await expect(withFilePlugin.render(entry)).rejects.toThrow(notAStatement);

      /* A sandboxed call resolves asynchronously in a declaration list too, in source order (jess#300). */
      for (const collapseNesting of [false, true]) {
        const compiler = new Compiler({
          output: { collapseNesting },
          compile: { plugins: [lessPlugin(), jsPlugin({ jsReadRoot: dir, runtimeApi: 'less' }), lessCompatPlugin()] }
        });
        fs.writeFileSync(entry, '@plugin "./p.js";\na { b: c; nothing(); raw(); d: e; }\n', 'utf8');
        await expect(compiler.render(entry)).resolves.toBe('a {\n  b: c;\n  /* raw */\n  d: e;\n}\n');
        fs.writeFileSync(entry, '@plugin "./p.js";\na { b: c; word(); }\n', 'utf8');
        await expect(compiler.render(entry)).rejects.toThrow(notAStatement);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 30000);

  it('.jess: a bare call does not parse in statement position', async () => {
    await expect(jess('foo(1);\na { b: c; }')).rejects.toThrow(expect.objectContaining({ code: 'parse/syntax-error' }));
    await expect(jess('a { b: c; foo(1); }')).rejects.toThrow(expect.objectContaining({ code: 'parse/syntax-error' }));
  });
});

describe('legacy Less lowers statement-position each() and if() (P37, jess#285)', () => {
  it('each() at statement level still loops', async () => {
    await expect(less('@l: 1 2; a { each(@l, { v-@{value}: @value; }); }'))
      .resolves.toBe('a {\n  v-1: 1;\n  v-2: 2;\n}\n');
  });

  it('if() in a declaration list emits its taken branch', async () => {
    await expect(less('a { if((true), { color: red; }); }')).resolves.toBe('a {\n  color: red;\n}\n');
    await expect(less('a { if((false), { color: red; }, { color: blue; }); }')).resolves.toBe('a {\n  color: blue;\n}\n');
  });

  it('if() at the stylesheet root emits its taken branch', async () => {
    await expect(less('if((true), { a { color: red; } });')).resolves.toBe('a {\n  color: red;\n}\n');
  });

  it('an untaken if() with no else emits nothing', async () => {
    await expect(less('a { b: c; if((false), { g: 7; }); }')).resolves.toBe('a {\n  b: c;\n}\n');
  });
});
