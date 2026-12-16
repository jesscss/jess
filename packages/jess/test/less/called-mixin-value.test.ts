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

  /*
   * The call's argument `@p` reads where the call is written, so each route to the
   * call gives one answer whatever `@p` the scopes between hold: 1 for a call a root
   * variable holds, 2 for one written in `.a`. The callee's own `@p` (7, 8, 9) is
   * never it.
   */
  const callees = '.p(@p) { g: @p; }\n@p: 1;\n@z: .p(@p);\n@w: @z;\n'
    + '.look(@y) { @p: 8; g: @y[g]; }\n'
    + '.call(@y) { @p: 8; @y(); }\n'
    + '.items(@y) { @p: 8; each(@arguments, { .look(@value); }); }\n'
    + '.again(@y, @n) when (@n > 0) { @p: 9; @j: @y; .again(@j, (@n - 1)); }\n'
    + '.again(@y, @n) when (@n = 0) { @p: 9; @j: @y; g: @j[g]; }\n'
    + '.default(@y: @held) { @p: 8; g: @y[g]; }\n';
  const routes = [
    ['a lookup', 'g: @x[g];'],
    ['each()', 'each(@x, { @{key}: @value; });'],
    ['a statement call', '@x();'],
    ['a mixin it is passed to, which looks it up', '.look(@x);'],
    ['a mixin it is passed to, which calls it', '.call(@x);'],
    ['a lookup in an alias', '@j: @x; g: @j[g];'],
    ['a lookup in an alias of an alias', '@j: @x; @k: @j; g: @k[g];'],
    ['each() over an alias', '@j: @x; each(@j, { @{key}: @value; });'],
    ['a statement call of an alias', '@j: @x; @j();'],
    ['a mixin an alias is passed to', '@j: @x; .look(@j);'],
    ['a map that holds it', '@r: { @foo: @x; }; g: @r[@foo][g];'],
    ['an alias of a map member', '@r: { @foo: @x; }; @j: @r[@foo]; g: @j[g];'],
    ['a map member that looks it up', '@r: { q: @x[g]; }; g: @r[q];'],
    ['a detached ruleset', '@d: { g: @x[g]; }; @d();'],
    ['a detached ruleset with an alias', '@d: { @j: @x; g: @j[g]; }; @d();'],
    ['recursion through an alias', '.again(@x, 2);'],
    ['an @arguments item that is looked up', 'each(@arguments, { g: @value[g]; });'],
    ['an @arguments item that is called', 'each(@arguments, { @value(); });'],
    ['an @arguments item that is iterated', 'each(@arguments, { @j: @value; each(@j, { @{key}: @value; }); });'],
    ['an @arguments item that is passed on', 'each(@arguments, { .look(@value); });'],
    ['an @arguments item of an @arguments item', 'each(@arguments, { .items(@value); });'],
    ['an @arguments item through an alias', '@l: @arguments; each(@l, { @j: @value; g: @j[g]; });']
  ];
  it.each([
    ['a root variable holds', '@z', 1],
    ['a root variable holds through an alias', '@w', 1],
    ['the argument writes', '.p(@p)', 2]
  ].flatMap(([held, argument, value]) => routes.map(([route, body]) => [held, route, argument, body, value])))(
    'the call %s reads its arguments where it is written, reached by %s', async (_held, _route, argument, body, value) => {
      const result = await render(`${callees}.w(@x) { @p: 7; ${body} }\n.a { @p: 2; .w(${argument}); }`);

      expect(result.errors).toEqual([]);
      expect(result.css).toBe(`.a {\n  g: ${value};\n}\n`);
    });

  it.each([
    ['a direct lookup', '.a { @p: 2; g: @z[g]; }'],
    ['a lookup in an alias beside the read', '.a { @p: 2; @j: @z; g: @j[g]; }'],
    ['a parameter default', '@held: @w; .a { @p: 2; .default(); }'],
    ['a parameter default, as an @arguments item', '.o(@y: @w) { @p: 8; each(@arguments, { g: @value[g]; }); } .a { @p: 2; .o(); }'],
    ['a variable named as the parameter', '@x: @z; .a { @p: 2; @x: @x; g: @x[g]; }']
  ])('the call a root variable holds reads its arguments at the root, reached by %s', async (_route, written) => {
    const result = await render(callees + written);

    expect(result.errors).toEqual([]);
    expect(result.css).toBe('.a {\n  g: 1;\n}\n');
  });

  it('reads an argument named as a parameter of the mixin the call is passed to', async () => {
    const result = await render('.p(@size) { g: @size; }\n@size: 1px;\n@z: .p(@size);\n'
      + '.card(@theme, @size) { a: @theme[g]; each(@arguments, { b-@{index}: if(@index = 1, @value[g], @value); }); }\n.a { .card(@z, 5px); }');

    expect(result.errors).toEqual([]);
    expect(result.css).toBe('.a {\n  a: 1px;\n  b-1: 1px;\n  b-2: 5px;\n}\n');
  });

  it('keeps each @arguments item in its own scope when two hold one call', async () => {
    const result = await render('.p(@p) { g: @p; }\n.in(@a, @b) { @p: 9; x: @a[g]; y: @b[g]; each(@arguments, { v-@{index}: @value[g]; }); }\n'
      + '.out(@p) { @z: .p(@p); .out(2, @z); }\n.out(@p, @prev) { @z: .p(@p); .in(@prev, @z); }\n.a { .out(1); }');

    expect(result.errors).toEqual([]);
    expect(result.css).toBe('.a {\n  x: 1;\n  y: 2;\n  v-1: 1;\n  v-2: 2;\n}\n');
  });

  it.each([
    ['isdefined() of an alias whose target only the reading scope has', '@t: @brand; .a { @brand: red; b: isdefined(@t); }', 'false'],
    ['isdefined() of an alias whose target its own scope has', '@brand: red; @t: @brand; .a { b: isdefined(@t); }', 'true'],
    ['isruleset() of an alias the reading scope shadows with a ruleset', '@brand: red; @t: @brand; .a { @brand: { c: d; }; b: isruleset(@t); }', 'false'],
    ['isruleset() of an alias the reading scope shadows with a value', '@brand: { c: d; }; @t: @brand; .a { @brand: red; b: isruleset(@t); }', 'true']
  ])('answers %s where the alias is written', async (_case, written, answer) => {
    const result = await render(written);

    expect(result.errors).toEqual([]);
    expect(result.css).toBe(`.a {\n  b: ${answer};\n}\n`);
  });

  it.each([
    ['a spread of @arguments', '.i(@x) { } .w(@x) { .i(@arguments...); } .a { .w(@v); }', 24, '@arguments'],
    ['a variable named by it', '.a { b: @@v; }', 9, '@@v'],
    ['a map key named by it', '@r: { x: 1; } .a { b: @r[@@v]; }', 26, '@@v'],
    ['an inline :extend() target', '.q { r: s; } .a:extend(.@{v}) { x: y; }', 25, '@v'],
    ['a glued :extend() target', '.q { r: s; } .a:extend(.q-@{v} all) { x: y; }', 27, '@v'],
    ['a body :extend() target', '.q { r: s; } .a { &:extend(.@{v}); }', 29, '@v'],
    ['a body :extend() target under @media', '.q { r: s; } .a { @media print { &:extend(.@{v}); x: y; } }', 44, '@v'],
    ['an :extend() target in a mixin', '.q { r: s; } .w() { .a:extend(.@{v}) { x: y; } } .w();', 32, '@v'],
    ['a body :extend() target in a mixin', '.q { r: s; } .w() { &:extend(.@{v}); } .a { .w(); x: y; }', 31, '@v'],
    ['an :extend() target in a detached ruleset', '.q { r: s; } @d: { &:extend(.@{v}); }; .a { @d(); x: y; }', 30, '@v']
  ])('%s is an error where it is written', async (_route, written, column, name) => {
    const result = await render(written);

    expect(result.css).toBe('');
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ code: 'eval/uncalled-mixin-reference', line: 3, column });
    expect(result.errors[0]!.reason).toMatch(`${name} writes out a mixin.`);
  });

  it.each([
    ['in a rule whose guard is false', '.q { r: s; } .a when (1 = 2) { &:extend(.@{v}); x: y; }'],
    ['when the rule\'s own variable shadows it', '.q { r: s; } .a { @v: q; &:extend(.@{v}); }']
  ])('an :extend() target is no error %s', async (_case, written) => {
    expect((await render(written)).errors).toEqual([]);
  });

  it('reports an :extend() target that names an undefined variable', async () => {
    const result = await render('.q { r: s; } .a:extend(.@{nope}) { x: y; }');

    expect(result.css).toBe('');
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ code: 'resolve/name-not-found', line: 3, column: 25 });
  });

  it('reports an undefined mixin each() iterates at the iterable', async () => {
    const result = await render(`@z: .nope(); .a { each(@z, ${each}); }`);

    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ code: 'resolve/name-not-found', line: 3, column: 24 });
  });
});
