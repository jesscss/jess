import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Compiler } from '../src/index.js';

/**
 * Ledger P36: a `.less` document that writes `@use` or `@compose` is in MODERN
 * MODE. Its Less built-ins are not ambient — a built-in reaches it only by
 * import, and an unimported call takes the unknown-call path, the way `.jess`
 * treats an unimported name (P17): its name and call shape stay, and its
 * arguments are evaluated like any other value. A document with neither is LEGACY and its built-ins
 * compute as the author asked. The mode is decided per document, and
 * `moduleMode: 'modern'` puts every `.less` document in modern mode.
 */

const tempDirs: string[] = [];

afterEach(() => {
  for (const directory of tempDirs.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function project(...files: Array<[name: string, source: string]>): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jess-modern-mode-'));
  tempDirs.push(directory);
  for (const [name, source] of files) {
    fs.writeFileSync(path.join(directory, name), source, 'utf8');
  }
  return directory;
}

/** `#less` is a trusted built-in module; no script runtime is involved. */
function compiler(): Compiler {
  const created = new Compiler();
  created['createJsPluginProxy'] = () => undefined;
  return created;
}

const less = (source: string, moduleMode?: 'auto' | 'modern') => compiler().renderString(source, {
  extension: '.less',
  ...(moduleMode === undefined ? {} : { config: { language: { less: { moduleMode } } } })
});

const BODY = 'a { padding: min(-5px, 1px); color: darken(red, 10%); }';

describe('Less modern mode (P36)', () => {
  it('legacy: a document with no module directive computes its built-ins', async () => {
    await expect(less(BODY)).resolves.toBe('a {\n  padding: -5px;\n  color: #cc0000;\n}\n');
  });

  it('modern: an unimported built-in keeps its name and call shape', async () => {
    await expect(less(`@use "#less";\n${BODY}`)).resolves.toBe(
      'a {\n  padding: min(-5px, 1px);\n  color: darken(red, 10%);\n}\n'
    );
  });

  it('modern: an unimported call still evaluates its arguments', async () => {
    await expect(less('@use "#less";\n@c: red;\n@n: 10%;\na { color: darken(@c, @n * 2); }'))
      .resolves.toBe('a {\n  color: darken(red, 20%);\n}\n');
  });

  it('modern: an imported built-in computes', async () => {
    await expect(less('@use "#less";\na { color: @less.darken(red, 10%); padding: @less.min(-5px, 1px); }'))
      .resolves.toBe('a {\n  color: #cc0000;\n  padding: -5px;\n}\n');
  });

  /*
   * A call made through a namespace can never be a CSS function, so when it
   * cannot produce a value there is nothing to write out as-is: it is an eval
   * error under every functionMode (jess#280), named where it was written. The
   * namespace is a stylesheet binding and never reaches the CSS.
   */
  describe('a failed namespaced call', () => {
    const failing = '@use "#less";\na {\n  color: @less.darken(10px, 10%);\n}\n';

    it.each(['preserve', 'error'] as const)('is an eval error under functionMode %s', async (functionMode) => {
      const rendered = compiler().renderString(failing, { extension: '.less', config: { compile: { functionMode } } });
      await expect(rendered).rejects.toThrow(expect.objectContaining({
        code: 'eval/invalid-function',
        line: 3,
        column: 10
      }));
    });

    it('is an eval error in .jess, named where it was written', async () => {
      await expect(compiler().renderString('@-use "#less";\na {\n  color: $less.darken(10px, 10%);\n}\n', { extension: '.jess' }))
        .rejects.toThrow(expect.objectContaining({ code: 'eval/invalid-function', line: 3, column: 10 }));
    });

    /* Ruling J1 extended: a bare imported function is no CSS function either. */
    it.each(['preserve', 'error'] as const)('is an eval error through a bare imported binding under functionMode %s', async (functionMode) => {
      const rendered = compiler().renderString('@-from "#less" import (darken);\na {\n  color: $darken(10px, 10%);\n}\n', {
        extension: '.jess',
        config: { compile: { functionMode } }
      });
      await expect(rendered).rejects.toThrow(expect.objectContaining({ code: 'eval/invalid-function', line: 3, column: 10 }));
    });

    /* A built-in with a CSS form prints it over what only the browser knows (Q7). */
    it('prints the form of an imported built-in', async () => {
      await expect(less('@use "#less";\na { color: @less.darken(var(--x), 10%); }'))
        .resolves.toContain('color: hsl(from var(--x) h s clamp(0, l - 10, 100));');
      await expect(compiler().renderString('@-use "#less";\na {\n  color: $less.darken(var(--x), 10%);\n}\n', { extension: '.jess' }))
        .resolves.toContain('color: hsl(from var(--x) h s clamp(0, l - 10, 100));');
      await expect(compiler().renderString('@-from "#less" import (darken);\na {\n  color: $darken(var(--x), 10%);\n}\n', { extension: '.jess' }))
        .resolves.toContain('color: hsl(from var(--x) h s clamp(0, l - 10, 100));');
    });

    it('reads a comma hsl() as it does a space-separated one, and a Sass hsl() keeps its callable', async () => {
      const out = await less('@use "#less";\na { h: @less.hue(hsl(120, 0%, 50%)); s: @less.saturate(hsl(120, 0%, 50%), 20%); d: @less.desaturate(hsl(120, 150%, 50%), 20%); e: @less.desaturate(hsl(120 150% 50%), 20%); }');
      expect(out).toContain('h: 120;');
      expect(out).toContain('s: hsl(120, 20%, 50%);');
      expect(out).toContain('d: hsl(120, 80%, 50%);');
      expect(out).toContain('e: hsl(from hsl(120 150% 50%) h clamp(0, s - 20, 100) l);');

      /* Invalid CSS in the comma spelling (Chrome 152), so not known. */
      await expect(less('@use "#less";\na { h: @less.hue(hsl(120, 50, 50)); }')).rejects.toThrow(expect.objectContaining({ code: 'eval/invalid-function' }));
      await expect(less('@use "#less";\na { h: @less.hue(hsl(none, 50%, 50%)); }')).rejects.toThrow(expect.objectContaining({ code: 'eval/invalid-function' }));
      await expect(compiler().renderString('@use "sass:color";\na { h: color.hue(hsl(120, 0%, 50%)); }', { extension: '.scss' }))
        .resolves.toContain('h: 120deg;');
    });

    it('reads the call inside a paren group', async () => {
      await expect(less('@use "#less";\na { color: @less.lighten((var(--x)), 5%); }'))
        .resolves.toContain('color: hsl(from var(--x) h s clamp(0, l + 5, 100));');
      await expect(less('@use "#less";\n@expose brand;\n@brand: #c00;\na { color: @less.darken((@brand), 10%); }'))
        .resolves.toContain('color: hsl(from var(--brand, #c00) h s clamp(0, l - 10, 100));');
      await expect(compiler().renderString('@-use "#less";\na {\n  color: $less.lighten((var(--x)), 5%);\n}\n', { extension: '.jess' }))
        .resolves.toContain('color: hsl(from var(--x) h s clamp(0, l + 5, 100));');
    });

    it('prints the alpha family as relative rgb(), and computes it over any known spelling', async () => {
      await expect(less('@use "#less";\na { color: @less.fade(var(--x), 50%); }'))
        .resolves.toContain('color: rgb(from var(--x) r g b / 0.5);');
      await expect(less('@use "#less";\n@expose brand;\n@brand: #c00;\na { color: @less.fade(@brand, 50%); }'))
        .resolves.toContain('color: rgb(from var(--brand, #c00) r g b / 0.5);');
      for (const color of ['#010203', 'rgb(1, 2, 3)', 'rgb(1 2 3)', 'rgb(from rgb(1 2 3) r g b)']) {
        await expect(less(`@use "#less";\na { color: @less.red(@less.fade(${color}, 50%)); }`)).resolves.toContain('color: 1;');
      }
      await expect(less('@use "#less";\na { color: @less.fade(hsl(from hsl(120 50% 50%) h s l), 50%); }'))
        .resolves.toContain('color: rgb(64 191 64 / 0.5);');
    });

    it('is an eval error for a method only the browser knows', async () => {
      await expect(less('@use "#less";\na { color: @less.darken(var(--c), 10%, var(--m)); }'))
        .rejects.toThrow(expect.objectContaining({ code: 'eval/invalid-function' }));
    });

    it('is an eval error for a declined argument shape that a CSS call would keep', async () => {
      await expect(less('@use "#less";\na { w: @less.min(1px, 1em); }'))
        .rejects.toThrow(expect.objectContaining({ code: 'eval/invalid-function' }));
    });
  });

  it.each(['#less', '@jesscss/fns/less'])('modern: `@use "%s"` binds `less` and computes', async (specifier) => {
    await expect(less(`@use "${specifier}";\na { color: @less.darken(red, 10%); padding: min(-5px, 1px); }`))
      .resolves.toBe('a {\n  color: #cc0000;\n  padding: min(-5px, 1px);\n}\n');
  });

  it.each(['#less', '@jesscss/fns/less'])('.jess: `@-use "%s"` binds `$less` and computes', async (specifier) => {
    await expect(compiler().renderString(`@-use "${specifier}";\na { color: $less.darken(red, 10%); }`, { extension: '.jess' }))
      .resolves.toBe('a {\n  color: #cc0000;\n}\n');
  });

  it.each(['#less', '@jesscss/fns/less'])('.jess: `@-from "%s"` binds its import and computes', async (specifier) => {
    await expect(compiler().renderString(`@-from "${specifier}" import (darken);\na { color: $darken(red, 10%); }`, { extension: '.jess' }))
      .resolves.toBe('a {\n  color: #cc0000;\n}\n');
  });

  it('modern: a directive after the call still decides the document', async () => {
    await expect(less(`${BODY}\n@use "#less";`)).resolves.toBe(
      'a {\n  padding: min(-5px, 1px);\n  color: darken(red, 10%);\n}\n'
    );
  });

  it('modern: a call inside a mixin argument keeps its call shape', async () => {
    await expect(less('@use "#less";\n.m(@c) { color: @c; }\n.x { .m(darken(red, 10%)); }'))
      .resolves.toBe('.x {\n  color: darken(red, 10%);\n}\n');
  });

  describe('if(), boolean() and each()', () => {
    const VALUES = '@a: 2;\n@l: 1 2;\n';
    const CALLS = 'x { b: if(@a > 1, @a * 1px, 2px); c: boolean(@a > 1); d: if( (@a > 1) ,  1px,2px ); e: each(@l, { v: @a; }); }';

    /*
     * The unknown-call path, not a copy of the source: variables substituted,
     * arithmetic computed, the comparison evaluated like any other argument
     * (ledger V11: a comparison in a call argument evaluates), and a
     * detached-ruleset argument written from its evaluated body (ledger P37,
     * jess#290).
     */
    const EVALUATED = 'x {\n  b: if(true, 2px, 2px);\n  c: boolean(true);\n  d: if(true, 1px, 2px);\n  e: each(1 2, { v: 2; });\n}\n';

    it('legacy: they are lowered into language structure and compute', async () => {
      await expect(less('@a: 2;\n@l: 1 2;\nx { b: if(@a > 1, 1px, 2px); c: boolean(@a > 1); }\n.y { each(@l, { v: @value; }); }'))
        .resolves.toBe('x {\n  b: 1px;\n  c: true;\n}\n.y {\n  v: 1;\n  v: 2;\n}\n');
    });

    it('modern: they are ordinary unimported calls, their arguments evaluated', async () => {
      await expect(less(`@use "#less";\n${VALUES}${CALLS}`)).resolves.toBe(EVALUATED);
    });

    it('modern: they take exactly the path any unknown call takes', async () => {
      const renamed = CALLS.replace(/\b(if|boolean|each)\(/g, 'unknown_$1(');
      const unknown = await less(`@use "#less";\n${VALUES}${renamed}`);
      expect(unknown.replace(/unknown_/g, '')).toBe(EVALUATED);
    });

    it('modern: a directive after the calls still decides the document', async () => {
      await expect(less(`${VALUES}${CALLS}\n@use "#less";`)).resolves.toBe(EVALUATED);
    });

    /* Ledger P37: not lowered, a bare call statement is an eval error, not output. */
    it.each([
      ['each()', '.y { each(@l, { v: @a; }); }'],
      ['if()', '.y { if((true), { color: red; }); }'],
      ['if() at the root', 'if((true), { color: red; });']
    ])('modern: a bare %s statement raises', async (_label, statement) => {
      await expect(less(`@use "#less";\n${VALUES}${statement}`))
        .rejects.toThrow(expect.objectContaining({ code: 'eval/invalid-statement' }));
    });

    /*
     * An unimported call is written as written, so its keyword arguments keep
     * their names (#279). `each()` has no keyword spelling to compare.
     */
    it('modern: an unimported call keeps its keyword arguments (#279)', async () => {
      await expect(less('@use "#less";\n@a: 2;\n@c: red;\nx { a: darken(@color: @c, 10%); b: if(@k: @a, 2px); c: boolean(@k: @a); }'))
        .resolves.toBe('x {\n  a: darken(@color: red, 10%);\n  b: if(@k: 2, 2px);\n  c: boolean(@k: 2);\n}\n');
    });
  });

  /*
   * `if()`, `boolean()`, `each()` and the rest are syntax, lowered by the
   * grammar. An imported call is the same lowering, so it writes what the
   * ambient call of a legacy document writes.
   */
  describe('the special forms, imported', () => {
    /** `$name(` is an ambient call in the legacy document and `@less.name(` in the modern one. */
    const legacy = (source: string) => source.replaceAll('$', '');
    const modern = (source: string) => source.replaceAll('$', '@less.');

    it.each([
      ['if()', 'a { b: $if((2 > 1), 1px, 2px); c: $if((1 > 2), 1px, 2px); d: $if(true, 1px, 2px); }', 'a {\n  b: 1px;\n  c: 2px;\n  d: 1px;\n}\n'],
      ['an arm not taken', '@bad: @nope; a { b: $if((true), 1px, @bad); c: $if((false), @nope, 2px); }', 'a {\n  b: 1px;\n  c: 2px;\n}\n'],
      ['boolean(), not(), and(), or()', 'a { b: $boolean(2 > 1); c: $not(true); d: $and(true, false); e: $or(false, true); }', 'a {\n  b: true;\n  c: false;\n  d: false;\n  e: true;\n}\n'],
      ['isdefined()', '@x: 1; a { b: $isdefined(@x); c: $isdefined(@nope); }', 'a {\n  b: true;\n  c: false;\n}\n'],
      ['isruleset()', '@r: { b: c }; @x: 1; a { b: $isruleset(@r); c: $isruleset(@x); }', 'a {\n  b: true;\n  c: false;\n}\n'],
      ['isdefined() as a condition', '@x: 1; a { b: $if($isdefined(@x), y, n); c: $boolean($isdefined(@x)); d: $not($isdefined(@nope)); e: $if(($isdefined(@x) = true), y, n); }', 'a {\n  b: y;\n  c: true;\n  d: true;\n  e: y;\n}\n'],
      ['a variable holding isdefined()', '@x: 1; @h: $isdefined(@x); a { b: $if(@h, y, n); c: @h; }', 'a {\n  b: y;\n  c: true;\n}\n'],
      ['isdefined() and isruleset() in guards', '@x: 1; @r: { b: c }; a when ($isdefined(@x)) { b: c; } .m() when ($isruleset(@r)) { d: e; } a { .m(); }', 'a {\n  b: c;\n}\na {\n  d: e;\n}\n'],
      ['isruleset() in an if() statement', '@r: { b: c }; a { $if(($isruleset(@r)), { x: y; }, { z: w; }); }', 'a {\n  x: y;\n}\n'],
      ['if() inside a condition', '@w: 5px; a { b: $if((@w > $if((true), 1px, 2px)), y, n); c: $if(not $if(true, true, false), y, n); d: $boolean($if((true), 2, 3) > 1); }', 'a {\n  b: y;\n  c: n;\n  d: true;\n}\n'],
      ['a call as a query feature', '@bp: $unit(5, px); @media (min-width: $unit(5, px)) and (width > $unit(6, px)) { a { b: c; } } @container (min-width: @bp) { a { b: c; } }', '@media (min-width: 5px) and (width > 6px) {\n  a {\n    b: c;\n  }\n}\n@container (min-width: 5px) {\n  a {\n    b: c;\n  }\n}\n'],
      ['a query in a called ruleset', '@d: { @media (min-width: $unit(5, px)) { b: c; } } a { @d(); }', 'a {\n  @media (min-width: 5px) {\n    b: c;\n  }\n}\n'],
      ['words in a condition', '@a: 2; @t: true; a { b: $if((@a > 1) and (@t), y, n); c: $if(not (@a = 2), y, n); d: $if(@a > 1 and @a < 2, y, n); e: $if((@a = 1) or (@t) and not (@a = 3), y, n); f: $boolean(@t and @a = 2); h: $if(not(@a = 3) and (@t), y, n); }', 'a {\n  b: y;\n  c: n;\n  d: n;\n  e: y;\n  f: true;\n  h: y;\n}\n'],
      ['nested calls', 'a { b: $darken($if($boolean(2 > 1), red, blue), 10%); }', 'a {\n  b: #cc0000;\n}\n'],
      ['a call as an operand', 'a { b: ($if((true), 2px, 3px) * 2); }', 'a {\n  b: 4px;\n}\n'],
      ['each() at the root', '$each(1 2, { .a-@{value} { v: @value @key @index; } });', '.a-1 {\n  v: 1 1 1;\n}\n.a-2 {\n  v: 2 2 2;\n}\n'],
      ['each() in a rule', 'a { $each(x y, { @{value}: @index; }); }', 'a {\n  x: 1;\n  y: 2;\n}\n'],
      ['each() in a mixin', '.m(@l) { $each(@l, { @{value}: @index; }); } a { .m(x y); }', 'a {\n  x: 1;\n  y: 2;\n}\n'],
      ['each() with a # callback', '@r: { x: 1; y: 2 }; $each(@r, #(@v, @k, @i) { .@{k} { v: @v @i; } });', '.x {\n  v: 1 1;\n}\n.y {\n  v: 2 2;\n}\n'],
      ['each() with a . callback', '$each(1 2, .(@v) { .a-@{v} { v: @v; } });', '.a-1 {\n  v: 1;\n}\n.a-2 {\n  v: 2;\n}\n'],
      ['each() over a call', '$each($range(2), { .a-@{value} { v: 1; } });', '.a-1 {\n  v: 1;\n}\n.a-2 {\n  v: 1;\n}\n'],
      ['an extended each() body', 'a { &:extend(.b-1); } $each(1, { .b-@{value} { v: 1; } });', '.b-1,\na {\n  v: 1;\n}\n'],
      ['an if() statement whose condition ends in a variable', '@t: true; @f: false; a { $if(@t and @f, { x: 1; }, { x: 2; }); $if(not @f, { y: 1; }); }', 'a {\n  x: 2;\n  y: 1;\n}\n'],
      ['an if() statement', 'a { $if((1 > 2), { x: 1; }, { x: 2; }); $if((true), { y: 1; }); }', 'a {\n  x: 2;\n  y: 1;\n}\n'],
      ['a dashed name', 'a { b: $get-unit(5px); }', 'a {\n  b: px;\n}\n'],
      ['an e() statement', 'a { $e("b: c;"); }', 'a {\n  b: c;\n}\n']
    ])('%s writes what the ambient call does', async (_what, source, expected) => {
      await expect(less(legacy(source))).resolves.toBe(expected);
      await expect(less(`@use "#less";\n${modern(source)}`)).resolves.toBe(expected);
      await expect(less(`${modern(source)}\n@use "@jesscss/fns/less";`)).resolves.toBe(expected);
    });

    it('computes in a var() or env() fallback, beside text and nested', async () => {
      await expect(less('@use "#less";\na { b: var(--b, @less.if((true), 1, 2)); c: var(--b, var(--c, @less.unit(5, px) 2px)); d: env(x, @less.darken(red, 10%)); }'))
        .resolves.toBe('a {\n  b: var(--b, 1);\n  c: var(--b, var(--c, 5px 2px));\n  d: env(x, #cc0000);\n}\n');
      await expect(less('@use "#less";\n@m: 2; a { b: var(--b, @m); c: var(--b, @media (x)); }'))
        .resolves.toBe('a {\n  b: var(--b, 2);\n  c: var(--b, @media (x));\n}\n');
    });

    it.each([
      ['a { b: @less.if(); }', 'expected `if(condition, value, value)`', 7],
      ['a { b: @less.if((true), 1, 2, 3); }', 'expected `if(condition, value, value)`', 7],
      ['a { @less.if((true), 1px, 2px); }', 'expected `if(condition, value, value)`', 4],
      ['a { b: @less.boolean(true, false); }', 'expected `boolean(condition)`', 7],
      ['a { b: @less.isdefined(); }', 'expected `isdefined(@name)`', 7],
      ['a { b: @less.each(1 2, {}); }', 'expected `each(list, { … });`', 7],
      ['a { @less.each(1 2); }', 'expected `each(list, { … });`', 4],
      ['a { @less.each({}); }', 'expected `each(list, { … });`', 4]
    ])('%s is an error where it is written, never CSS (J1)', async (source, reason, column) => {
      await expect(less(`@use "#less";\n${source}`)).rejects.toMatchObject({
        code: 'eval/invalid-function', reason: expect.stringContaining(reason), line: 2, column: column + 1
      });
    });

    it.each([
      ['@less.each(1 2, #() { b: c });', 'less.each', 'expected `each(list, { … });`'],
      ['@less.if((true) { b: c });', 'less.if', 'expected `if(condition, value, value)` or `if(condition, { … }, { … });`'],
      ['@less.pad(1 !important);', 'less.pad', 'expected a call that ends with `;`'],
      ['a { @less.e("a: b") c: d; }', 'less.e', 'expected a call that ends with `;`'],
      ['@less.e("a: b") .q { c: d; }', 'less.e', 'expected a call that ends with `;`'],
      ['@less.each(1 2, { b: c }) .q { r: s }', 'less.each', 'expected `each(list, { … });`'],
      ['a { @less.if((true), { b: c }) d: e }', 'less.if', 'expected `if(condition, value, value)` or `if(condition, { … }, { … });`'],
      ['@media (x) { @less.boolean(2 > 1); }', 'less.boolean', 'expected `boolean(condition)`']
    ])('%s, no call the grammar reads, is an evaluation error, not an at-rule (J1)', async (source, name, reason) => {
      await expect(less(`@use "#less";\n${source}`)).rejects.toMatchObject({
        code: 'eval/invalid-function', line: 2, reason: `"${name}" could not be evaluated: ${reason}`
      });
    });

    describe.each([
      ['at the root', (body: string) => body],
      ['in a rule', (body: string) => `a { ${body} }`],
      ['in a mixin body', (body: string) => `.mixin() { ${body} } .mixin();`]
    ])('a missing `;` %s', (_where, place) => {
      it.each([
        ['@list, { .n { v: @value; } }', '.q { c: d; }'],
        ['1 2, { .n { v: @value; } }', '.q { c: d; }'],
        ['@map, { .n { v: @value; } }', '.q { c: d; }'],
        ['@list, { .x-@{value} { a: b } }', '.q { c: d; }'],
        ['@list, #(@v, @k) { .n-@{v} { a: @k } }', '.q { c: d; }'],
        ['1 2, { b+: @value }', 'c: @c;'],
        ['@list, { b+: @value }', 'c: calc(@c + 1px) @c;'],
        ['@list, { b+: @value }', '.q(@c);'],
        ['@list, { b+: @value }', '.q when (@c = 1) { c: d }']
      ])('after @less.each(%s) and before %s names the call', async (args, next) => {
        const source = `@use "#less"; @list: 1 2; @map: { k: v }; @c: 1; .q(@x) { y: z }\n${place(`@less.each(${args})\n${next}`)}`;
        await expect(less(source)).rejects.toMatchObject({
          code: 'eval/invalid-function', line: 2, column: place('^').indexOf('^') + 1,
          reason: '"less.each" could not be evaluated: expected `each(list, { … });`'
        });
      });
    });

    it('leaves a bare variable after any other call head the error it was', async () => {
      for (const statement of ['@foo.bar(@c) .q { c: d }', '@foo.bar(1) .q @c { c: d }', '@foo.bar(1) { @less.each(1 2, {}); } @foo (1) c: @c;', '@foo (1) c @c { @foo (@c) d { e: f } }', '@foo (@c) .q { c: d }']) {
        await expect(less(`@use "#less"; @c: 1; @foo: { x: y };\n${statement}`)).rejects.toMatchObject({
          code: 'parse/unsupported-bare-variable-interpolation', line: 2, column: statement.indexOf('@c') + 1
        });
      }
    });

    it('is no at-rule where a variable hides the module', async () => {
      for (const source of ['a { @less: { x: y }; @less.each(@list, { b: c }) .q { c: d } }', '.m(@less) { @less.each(@list, { b: c }) .q { c: d } } .m({});']) {
        await expect(less(`@use "#less"; @list: 1 2;\n${source}`)).rejects.toMatchObject({ code: 'eval/invalid-function' });
      }
    });

    it('is an at-rule, as before, where the name is no module', async () => {
      await expect(less('@use "#less";\nx { @foo.each(a) { b: c } }\n@foo.if(a > b) { x { y: z } }\n@foo.each(a) b { x: y }'))
        .resolves.toBe('x {\n  @foo .each(a) {\n    b: c;\n  }\n}\n@foo .if(a > b) {\n  x {\n    y: z;\n  }\n}\n@foo .each(a) b {\n  x: y;\n}\n');
      await expect(less('@foo.bar(a) /* b */ c;')).resolves.toBe('@foo .bar(a) c;\n/* b */\n');
    });

    it.each([
      ['a { $each(1, { b: c }) }', 'a {\n  b: c;\n}\n'],
      ['a { $if((true), { b: c }) }', 'a {\n  b: c;\n}\n']
    ])('%s, last in its block, needs no `;`', async (source, expected) => {
      await expect(less(legacy(source))).resolves.toBe(expected);
      await expect(less(`@use "#less";\n${modern(source)}`)).resolves.toBe(expected);
    });

    /* Owner 2026-12-26: a call's `;` is "only missing if another independent statement follows". */
    it.each(['@media print { .q { r: s } }', '@x: 1;', '.q { r: s }', 'color: red;'])('needs a `;` before %s', async (next) => {
      const loop = '@less.each(1 2, { b: c })';
      await expect(less(`@use "#less";\na { ${loop}\n${next} }`)).rejects.toThrow();
      await expect(less(`@use "#less";\na { ${loop};\n${next} }`)).resolves.toContain('b: c;');
    });

    it('reaches the %() format function as string-format()', async () => {
      const expected = 'a {\n  b: "1/2";\n}\n';
      await expect(less('a { b: %("%d/%d", 1, 2); }')).resolves.toBe(expected);
      await expect(less('@use "#less";\na { b: @less.string-format("%d/%d", 1, 2); }')).resolves.toBe(expected);
    });

    it('loops in @keyframes', async () => {
      await expect(less('@use "#less";\n@keyframes k { @less.each(0% 100%, { @{value} { top: 0 } }) }'))
        .resolves.toBe('@keyframes k {\n  0% {\n    top: 0;\n  }\n  100% {\n    top: 0;\n  }\n}\n');
      await expect(less('@use "#less";\n@keyframes k { @less.each(1 2, #() { b: c }); }')).rejects.toMatchObject({ code: 'parse/syntax-error' });
    });

    it.each([
      ['no import', '@expose x;\n@x: 1;\na { b: @less.if((true), 1, 2); }'],
      ['no import, a statement', '@expose x;\n@x: 1;\na { @less.each(1 2, { b: c; }); }'],
      ['a variable of that name', '@use "#less";\n.m(@less) { b: @less.if((true), 1, 2); }\na { .m(3); }']
    ])('is no form with %s', async (_what, source) => {
      await expect(less(source)).rejects.toMatchObject({ code: 'resolve/name-not-found' });
    });

    it('says how the form is written when its result is looked into', async () => {
      await expect(less('@use "#less";\na { b: @less.if((true), { x: y })[x]; }')).rejects.toMatchObject({
        code: 'eval/invalid-function', reason: expect.stringContaining('expected `if(condition, value, value)`')
      });
    });

    it('reads the member itself where @less is a map or another module', async () => {
      await expect(less('@less: { if: 3 }; @expose x;\n@x: 1;\na { b: @less.if((true), 1, 2); }')).resolves.toBe('a {\n  b: 3;\n}\n');
      const directory = project(
        ['less.less', '.if(@a, @b, @c: 0) { r: @a @b @c; }\n.each(@l, @body) { l: @l; @body(); }\n'],
        ['less.json', '{ "if": "json" }'],
        ['mixins.less', '@compose "./less.less";\na { @less.if(1, 2); @less.each(1 2, { x: y; }); }\n'],
        ['json.less', '@use "./less.json";\na { b: @less.if; }\n']
      );
      await expect(compiler().render(path.join(directory, 'mixins.less'))).resolves.toBe('a {\n  r: 1 2 0;\n  l: 1 2;\n  x: y;\n}\n');
      await expect(compiler().render(path.join(directory, 'json.less'))).resolves.toBe('a {\n  b: json;\n}\n');
    });
  });

  it('modern: a call in an at-rule prelude keeps its call shape', async () => {
    await expect(less('@use "#less";\n@media screen and round(1.5) { a { b: c; } }'))
      .resolves.toBe('@media screen and round(1.5) {\n  a {\n    b: c;\n  }\n}\n');
  });

  /*
   * A `@compose` nested in a block still puts its document in modern mode as it is
   * parsed (`less-parser/test/module-mode.test.ts`), but rendering it is an error:
   * `@compose` is document-root only (owner 2026-10-09; `less-modules.test.ts`).
   */
  it.each([
    ['@use', '@use "#less";'],
    ['@-use', '@-use "#less";'],
    ['@compose', '@compose "./theme.less";'],
    ['@-compose', '@-compose "./theme.less";']
  ])('%s switches the document to modern mode', async (_label, directive) => {
    const directory = project(
      ['theme.less', '@gap: 1px;'],
      ['entry.less', `${directive}\na { padding: min(-5px, 1px); }\n`]
    );
    const css = await compiler().render(path.join(directory, 'entry.less'));
    expect(css).toContain('padding: min(-5px, 1px);');
  });

  it('decides the mode per document: a legacy partial computes inside a modern document', async () => {
    const directory = project(
      ['legacy.less', '.legacy { p: min(-5px, 1px); }\n@legacy-color: darken(red, 10%);\n.legacy-mixin() { q: min(-5px, 1px); }\n'],
      ['entry.less', '@use "#less";\n@import "./legacy.less";\n.entry { p: min(-5px, 1px); v: @legacy-color; .legacy-mixin(); }\n']
    );
    await expect(compiler().render(path.join(directory, 'entry.less'))).resolves.toBe(
      '.legacy {\n  p: -5px;\n}\n.entry {\n  p: min(-5px, 1px);\n  v: #cc0000;\n  q: -5px;\n}\n'
    );
  });

  it('decides the mode per document: a modern partial stays modern inside a legacy document', async () => {
    const directory = project(
      ['modern.less', '@use "#less";\n.modern { p: min(-5px, 1px); }\n@modern-color: darken(red, 10%);\n.modern-mixin() { q: min(-5px, 1px); }\n'],
      ['entry.less', '@import "./modern.less";\n.entry { p: min(-5px, 1px); v: @modern-color; .modern-mixin(); }\n']
    );
    await expect(compiler().render(path.join(directory, 'entry.less'))).resolves.toBe(
      '.modern {\n  p: min(-5px, 1px);\n}\n.entry {\n  p: -5px;\n  v: darken(red, 10%);\n  q: min(-5px, 1px);\n}\n'
    );
  });

  describe('moduleMode option', () => {
    it('modern puts a document with no module directive in modern mode', async () => {
      await expect(less(BODY, 'modern')).resolves.toBe(
        'a {\n  padding: min(-5px, 1px);\n  color: darken(red, 10%);\n}\n'
      );
    });

    it('modern still computes an imported built-in', async () => {
      await expect(less('@use "#less";\na { color: @less.darken(red, 10%); }', 'modern'))
        .resolves.toBe('a {\n  color: #cc0000;\n}\n');
    });

    it('auto (the default) changes nothing', async () => {
      await expect(less(BODY, 'auto')).resolves.toBe('a {\n  padding: -5px;\n  color: #cc0000;\n}\n');
    });
  });
});
