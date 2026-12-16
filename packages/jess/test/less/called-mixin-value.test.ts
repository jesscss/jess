import { describe, it, expect } from 'vitest';
import { Compiler } from '../../src/index.js';

/*
 * A called mixin with no lookup (`@v: .m();`, `foo(.m())`, jess#707) is a set of
 * rules, not a CSS value. Written into a value it is an error at the read that
 * writes it, never an empty value (ledger P33, owner 2026-10-29: "we are
 * supposed to mark things as being errors when materialized in certain places";
 * P37, owner 2026-09-25: "we should not output nothing"). Called, looked into,
 * iterated, passed on or asked about, it writes nothing and is no error; unread,
 * it is lazy (ledger R1).
 */
const prelude = '.m() { c: d; e: f; }\n@v: .m();\n';

describe.each([false, true])('a called mixin held in a Less variable (collapseNesting: %s)', (collapseNesting) => {
  async function render(written: string) {
    return new Compiler({ output: { collapseNesting } }).renderToResult(
      { source: prelude + written, filePath: 'entry.less', extension: '.less' },
      { breakOnError: false }
    );
  }

  it.each([
    ['a declaration value', '.a { b: @v; }', 9],
    ['a function argument', '.a { x: foo(@v); }', 13],
    ['a built-in\'s argument', '.a { b: length(@v); }', 16],
    ['a list', '.a { b: 1 @v, 2; }', 11],
    ['an operation', '.a { b: (@v + 1); }', 10],
    ['an if() branch', '.a { b: if(true, @v, 1); }', 18],
    ['a url()', '.a { b: url(@v); }', 13],
    ['a variable variable', '@n: v; .a { b: @@n; }', 16],
    ['a variable that aliases it', '@w: @v; .a { b: @w; }', 17],
    ['a variable whose list holds it', '@w: 1 @v; .a { b: @w; }', 19],
    ['a quoted string', '.a { b: "@{v}"; }', 10],
    ['an escaped string', '.a { b: ~"x@{v}"; }', 12],
    ['a selector', '.a-@{v} { c: 1; }', 4],
    ['a property name', '.a { @{v}: 1; }', 6],
    ['a custom property', '.a { --x: @{v}; }', 11],
    ['a media feature', '@media (min-width: @v) { .a { b: c; } }', 20],
    ['a supports condition', '@supports (display: @v) { .a { b: c; } }', 21],
    ['an import', '@import url("@{v}.css");', 14],
    ['a namespaced call', '#ns { .q() { r: s; } } @q: #ns.q(); .a { b: @q; }', 45],
    ['a call marked !important', '@i: .m() !important; .a { b: @i; }', 30],
    ['a call of an undefined mixin', '@z: .nope(); .a { b: @z; }', 22],
    ['a mixin parameter', '.w(@x) { d: @x; } .a { .w(@v); }', 13],
    ['a mixin parameter given the call itself', '.w(@x) { d: @x; } .a { .w(.m()); }', 13],
    ['a parameter default', '.w(@x: @v) { d: @x; } .a { .w(); }', 17],
    ['@arguments', '.w(@x, @y) { d: @arguments; } .a { .w(@v, 2); }', 17],
    ['a call of the variable in a value', '.a { b: @v(); }', 9],
    ['a map member that holds it', '@r: { @foo: .m(); } .a { b: @r[@foo]; }', 29],
    ['a call written as a function argument', '.a { b: foo(.m()); }', 13],
    ['a call with arguments written as a function argument', '.a { b: foo(.m(1)); }', 13]
  ])('writing it into %s is an error at the read that writes it', async (_route, written, column) => {
    const result = await render(written);

    expect(result.css).toBe('');
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ code: 'eval/uncalled-mixin-reference', phase: 'eval', line: 3, column });
  });

  it.each([
    ['@v', '.a { b: @v; }'],
    ['.m()', '.a { b: foo(.m()); }']
  ])('says a mixin that is called has no value, and that a lookup gives one (%s)', async (name, written) => {
    expect((await render(written)).errors[0]).toMatchObject({
      message: 'A mixin is not a value',
      reason: `${name} writes out a mixin. Called or not, a mixin gives a set of rules, not a value.`,
      fix: 'Look up one of its members to get a value, as in `@ref[name]` or `.mixin()[name]`, or call the mixin as a statement to write its rules.'
    });
  });

  const body = '  c: d;\n  e: f;\n';
  const each = '{ x-@{key}: @value; }';
  it.each([
    ['unread, is silent', '.a { b: 1; }', '  b: 1;\n'],
    ['unread, is silent for an undefined mixin', '@z: .nope(); .a { b: 1; }', '  b: 1;\n'],
    ['in a branch not taken, is silent', '.a { b: if(false, @v, 1); }', '  b: 1;\n'],
    ['looked up', '.a { b: @v[c]; }', '  b: d;\n'],
    ['looked up through an alias', '@w: @v; .a { b: @w[c]; }', '  b: d;\n'],
    ['looked up where it is called', '.a { b: .m()[c]; }', '  b: d;\n'],
    ['looked up in a function argument', '.a { b: foo(@v[c], .m()[e]); }', '  b: foo(d, f);\n'],
    ['looked up in a map that holds it', '@r: { @foo: .m(); } .a { b: @r[@foo][c]; }', '  b: d;\n'],
    ['called as a statement', '.a { @v(); }', body],
    ['called through an alias', '@w: @v; .a { @w(); }', body],
    ['passed to a mixin that calls it', '.w(@x) { @x(); } .a { .w(@v); }', body],
    ['passed by name', '.w(@x) { @x(); } .a { .w(@x: @v); }', body],
    ['passed to a mixin that looks it up', '.w(@x) { b: @x[c]; } .a { .w(@v); }', '  b: d;\n'],
    ['passed to a mixin that does not read it', '.w(@x) { b: 1; } .a { .w(@v); }', '  b: 1;\n'],
    ['passed on to another mixin', '.n(@y) { b: @y[c]; } .w(@x) { .n(@x); } .a { .w(@v); }', '  b: d;\n'],
    ['passed through an alias', '@w: @v; .w(@x) { b: @x[c]; } .a { .w(@w); }', '  b: d;\n'],
    ['passed through an alias that is not read', '@w: @v; .w(@x) { b: 1; } .a { .w(@w); }', '  b: 1;\n'],
    ['a parameter default that is looked up', '.w(@x: @v) { b: @x[c]; } .a { .w(); }', '  b: d;\n'],
    ['a parameter default that is not read', '.w(@x: @v) { b: 1; } .a { .w(); }', '  b: 1;\n'],
    ['a parameter default through an alias', '@w: @v; .w(@x: @w) { @x(); } .a { .w(); }', body],
    ['iterated by each()', `.a { each(@v, ${each}); }`, '  x-c: d;\n  x-e: f;\n'],
    ['iterated by each() through an alias', `@w: @v; .a { each(@w, ${each}); }`, '  x-c: d;\n  x-e: f;\n'],
    ['iterated by each() where it is called', `.a { each(.m(), ${each}); }`, '  x-c: d;\n  x-e: f;\n'],
    ['asked by type predicates', '.a { a: isruleset(@v); b: iscolor(@v); c: iskeyword(@v); d: isnumber(@v); }', '  a: false;\n  b: false;\n  c: false;\n  d: false;\n'],
    ['asked by isdefined()', '.a { b: isdefined(@v); }', '  b: true;\n'],
    ['asked by an if() condition', '.a { b: if(isruleset(@v), yes, no); }', '  b: no;\n'],
    ['asked by a mixin guard', '.w(@x) when (isruleset(@x)) { r: yes; } .w(@x) when (default()) { r: no; } .a { .w(@v); }', '  r: no;\n'],
    ['compared by a mixin guard', '.w(@x) when (@x = 1) { r: yes; } .w(@x) when (default()) { r: no; } .a { .w(@v); }', '  r: no;\n']
  ])('%s', async (_case, written, declarations) => {
    const result = await render(written);

    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.css).toBe(`.a {\n${declarations}}\n`);
  });

  it('reads the call\'s arguments where the call is written, however it is reached', async () => {
    const result = await render('.p(@p) { g: @p; }\n@p: 1;\n@z: .p(@p);\n@w: @z;\n.q(@x) { q: @x[g]; }\n.r(@x) { r: @x[g]; }\n.d(@x: @w) { d: @x[g]; }\n'
      + '.a { @p: 2; .q(@z); .r(@w); .d(); each(@w, { e: @value; }); }');

    expect(result.errors).toEqual([]);
    expect(result.css).toBe('.a {\n  q: 1;\n  r: 1;\n  d: 1;\n  e: 1;\n}\n');
  });

  it('reports an undefined mixin each() iterates at the iterable', async () => {
    const result = await render(`@z: .nope(); .a { each(@z, ${each}); }`);

    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ code: 'resolve/name-not-found', line: 3, column: 24 });
  });
});
