import { describe, expect, it } from 'vitest';
import { sourceStartOf } from '@jesscss/core/ast';
import type { AtRuleBlock, AtRuleStatement, Interpolation, Reference, UnknownAtRuleBlock } from '@jesscss/core/ast';
import { parse, safeParse } from '../src/index.js';

/**
 * `@name (…)` reads as one head, and the next token decides. `;`, `}`, the end of
 * input or an at-keyword leaves a call; a `{` or anything else makes it an at-rule,
 * whose prelude starts with the head's bytes (ledger P2, P52).
 */
type Statement = AtRuleBlock | AtRuleStatement | Reference | UnknownAtRuleBlock;

function first(source: string): Statement {
  const [statement] = parse(source).rules;
  return statement as Statement;
}

function preludeOf(statement: Statement): unknown {
  return statement.type === 'AtRuleBlock' || statement.type === 'AtRuleStatement'
    ? statement.prelude
    : undefined;
}

describe('Less `@name (…)` is an at-rule when a block or more prelude follows', () => {
  it.each([
    ['@foo (a) { c: d }', '@foo', '(a)'],
    ['@foo () { c: d }', '@foo', '()'],
    ['@foo ((a: b)) { c: d }', '@foo', '((a: b))'],
    ['@-moz-document (a) { a { b: c } }', '@-moz-document', '(a)'],
    ['@foo (a) b { c: d }', '@foo', '(a) b'],
    ['@foo (a: b) { c: d }', '@foo', '(a: b)'],
    ['@foo(a: b) { c: d }', '@foo', '(a: b)'],
    ['@foo (a: b) and (c: d) { e: f }', '@foo', '(a: b) and (c: d)'],
    ['@foo (a: b), (c: d) { e: f }', '@foo', '(a: b), (c: d)'],
    ['@document (a: b) { a { b: c } }', '@document', '(a: b)'],
    ['@-moz-whatever (foo: "(" bam ")") {\n  bar: foo;\n}', '@-moz-whatever', '(foo: "(" bam ")")'],
    ['@foo.bar (a) { c: d }', '@foo', '.bar (a)'],
    ['@foo(a)(b) { c: d }', '@foo', '(a)(b)'],
    ['@foo (a > b) { c: d }', '@foo', '(a > b)']
  ])('%s', (source, name, prelude) => {
    expect(first(source)).toMatchObject({
      type: 'AtRuleBlock',
      name,
      prelude: { type: 'Any', value: prelude, raw: prelude }
    });
  });

  it('keeps one statement and the whole body', () => {
    const { rules } = parse('@foo (a) b { c: d; e { f: g } } h { i: j }');
    expect(rules.map(rule => rule.type)).toEqual(['AtRuleBlock', 'Ruleset']);
    expect((rules[0] as AtRuleBlock).rules.map(rule => rule.type)).toEqual(['Declaration', 'Ruleset']);
  });

  it('reads the same inside a ruleset', () => {
    const [ruleset] = parse('.x { @foo (a) { c: d } }').rules;
    expect(ruleset).toMatchObject({ rules: [{ type: 'AtRuleBlock', name: '@foo', prelude: { raw: '(a)' } }] });
  });

  it('drops a comment and keeps one space for the gap, as any prelude does', () => {
    expect(preludeOf(first('@foo /* c */ (a) /* d */ b { c: d }'))).toMatchObject({ raw: '(a) b' });
    expect(preludeOf(first('@foo (a /* c */ b) { c: d }'))).toMatchObject({ raw: '(a /* c */ b)' });
  });

  it('keeps a glued continuation glued', () => {
    expect(preludeOf(first('@foo (a)b { c: d }'))).toMatchObject({ raw: '(a)b' });
    expect(preludeOf(first('@foo (a), (b);'))).toMatchObject({ raw: '(a), (b)' });
  });

  it('collapses the head\'s layout as a prelude group does', () => {
    expect(preludeOf(first('@foo (a   b) { c: d }'))).toMatchObject({ raw: '(a b)' });
  });

  it('interpolates `@{…}` in the rest of the prelude', () => {
    expect(preludeOf(first('@foo (a) @{b} { c: d }'))).toMatchObject({
      type: 'Interpolation',
      parts: [{ lit: '(a) ' }, { ref: { name: 'b' } }]
    });
    expect(preludeOf(first('@foo (a) b@{c} { d: e }'))).toMatchObject({ type: 'Interpolation' });
  });

  it.each([
    ['@foo (a) b (@{c}) { d: e }', ['(a) b (', 12, ')']],
    ['@foo (a) "@{b}";', ['(a) "', 10, '"']],
    ['@foo (a) url(@{b}) { c: d }', ['(a) url(', 13, ')']],
    ['@foo (a) fn(@{b}) { c: d }', ['(a) fn(', 12, ')']],
    ['@foo (a) @{b} (@{c}) { d: e }', ['(a) ', 9, ' (', 15, ')']],
    ['@foo z (a // @{c}\n  /* @{c} */ "x  @{b}  y") { d: e }', ['z (a /* @{c} */ "x  ', 35, '  y")']],
    ['@foo z (a: @{b}   c) { d: e }', ['z (a: ', 11, ' c)']],
    ['@foo z fn(@{b} 1 + 1) { c: d }', ['z fn(', 10, ' 1 + 1)']],
    ['@foo z fn("@{b}") { c: d }', ['z fn("', 11, '")']]
  ])('holds each `@{…}` where it stands, and its other bytes as written: %j', (source, parts) => {
    const prelude = preludeOf(first(source));
    if (typeof prelude !== 'object' || prelude === null || !('parts' in prelude)) {
      throw new Error('the prelude holds no interpolation');
    }
    const joined: Array<string | number> = [];
    for (const part of (prelude as Interpolation).parts) {
      const last = joined.length - 1;
      if ('ref' in part) {
        joined.push(sourceStartOf(part.ref));
      } else if (typeof joined[last] === 'string') {
        joined[last] += part.lit;
      } else {
        joined.push(part.lit);
      }
    }
    expect(joined).toEqual(parts);
  });

  it.each([
    '@foo (a) @{b} { $$$ @{c} }',
    '@foo z @{b} { $$$ @{c} }',
    '@foo z (@{b}) { $$$ @{c} }'
  ])('interpolates the prelude of an opaque body, never the body: %s', (source) => {
    expect(first(source)).toMatchObject({ type: 'UnknownAtRuleBlock', prelude: { type: 'Interpolation' }, rawBody: ' $$$ @{c} ' });
  });

  it.each([
    '@foo ("@{b}") c { d: e }',
    '@foo ("@{b}") { $$$ %% }',
    '@foo ("@{b}") fn(@{c}) { d: e }'
  ])('never keeps a `@{…}` of the head as text: %s', (source) => {
    expect(() => parse(source)).toThrow(expect.objectContaining({ code: 'parse/unresolved-prelude-interpolation', offset: 0 }));
  });

  it('drops the report with an at-rule the parse did not keep', () => {
    expect(first('@foo x { @bar ("@{b}") c; $$$ }')).toMatchObject({ type: 'UnknownAtRuleBlock' });
  });

  it.each([
    '@foo (@{b}) { c: d }',
    '@foo (@{b}, c) { d: e }',
    '@foo (@{b}...) { d: e }',
    '@foo (@{b}) { $$$ %% }',
    '@foo (url(@{b})) { c: d }'
  ])('stays the error a call\'s `@{…}` argument is: %s', (source) => {
    expect(() => parse(source)).toThrow(/cannot represent Interpolation/);
  });

  it('reports a bare `@name` in the rest of the prelude (ledger P7)', () => {
    expect(() => parse('@foo (a) c @b { d: e }')).toThrow(/Bare @variable/);
  });

  it.each([
    '@foo (@b) { c: d }',
    '@foo (a @b) { c: d }',
    '@foo (a, @b) { c: d }',
    '@foo (fn(@b)) { c: d }',
    '@foo (@b) c;'
  ])('reports a bare `@name` in the head of an at-rule (ledger P7): %s', (source) => {
    expect(() => parse(source)).toThrow(/Bare @variable/);
  });

  it('leaves a bare `@name` to the call when the head stays a call', () => {
    expect(first('@foo (@b);')).toMatchObject({ type: 'Reference' });
  });

  it('reads the variable in a `(name: value)` before a block (ledger P7)', () => {
    expect(preludeOf(first('@foo (a: @b) { c: d }'))).toMatchObject({ parts: [{ lit: '(a: ' }, { ref: { name: 'b' }, unquote: false }, { lit: ')' }] });
    expect(preludeOf(first('@foo z (a:@b) { c: d }'))).toMatchObject({ parts: [{ lit: 'z (a:' }, { ref: { name: 'b' } }, { lit: ')' }] });
  });

  it('keeps a named argument in the head as written, and rejects that name after it', () => {
    expect(preludeOf(first('@foo (@a: @b) { c: d }'))).toMatchObject({ raw: '(@a: @b)' });
    expect(() => parse('@foo z (@a: @b) { c: d }')).toThrow(/Bare @variable/);
  });

  it('is an at-rule statement when more prelude runs to `;`', () => {
    expect(first('@foo (a) b;')).toMatchObject({
      type: 'AtRuleStatement',
      name: '@foo',
      prelude: { type: 'Any', value: '(a) b', raw: '(a) b' }
    });
  });

  it.each([
    ['.a { @d() color: red }', '(…) color: red'],
    ['.a { @d()\n  color: red\n}', '(…) color: red'],
    ['.a { @d()\n  color: red;\n}', '(…) color: red']
  ])('runs to `}` or `;` alike: %j', (source) => {
    const [ruleset] = parse(source).rules;
    expect(ruleset).toMatchObject({ rules: [{ type: 'AtRuleStatement', name: '@d', prelude: { raw: '() color: red' } }] });
  });

  it('runs to `}` or the end of input with no `;`', () => {
    expect(parse('.x { @foo (a) b }').rules[0]).toMatchObject({ rules: [{ type: 'AtRuleStatement', prelude: { raw: '(a) b' } }] });
    expect(first('@foo (a) b')).toMatchObject({ type: 'AtRuleStatement', prelude: { raw: '(a) b' } });
  });

  it('reads a statement inside an at-rule body rather than leave the body opaque', () => {
    expect(first('@foo x { @bar (b) c; }')).toMatchObject({
      type: 'AtRuleBlock',
      rules: [{ type: 'AtRuleStatement', name: '@bar', prelude: { raw: '(b) c' } }]
    });
  });

  it('keeps a body that is not a block as opaque bytes', () => {
    expect(first('@foo (a) b { $$$ %% }')).toMatchObject({
      type: 'UnknownAtRuleBlock',
      name: '@foo',
      prelude: '(a) b',
      rawBody: ' $$$ %% '
    });
    expect(first('@foo (a) {}')).toMatchObject({ type: 'AtRuleBlock', prelude: { raw: '(a)' } });
  });
});

describe('an escaped at-rule name keeps its bytes, and a call its decoded name (ledger P39, P40)', () => {
  it.each([
    ['@\\6d edia (a) { c: d }', '@\\6d edia'],
    ['@\\69 mport (a) b;', '@\\69 mport'],
    ['@\\63 harset (a) b;', '@\\63 harset'],
    ['@foo\\ bar (a) { c: d }', '@foo\\ bar'],
    ['@a\\:b (a) { c: d }', '@a\\:b']
  ])('%s', (source, name) => {
    expect(first(source)).toMatchObject({ name });
  });

  it('decodes the name of a call', () => {
    expect(first('@\\66oo (a);')).toMatchObject({ type: 'Reference', base: { name: 'foo' } });
  });
});

describe('prelude bytes the head read past', () => {
  it.each([
    ['@foo ("a   b") { c: d }', '("a   b")'],
    ['@foo ("a\tb") { c: d }', '("a\tb")'],
    ['@foo (\'a   b\') { c: d }', '(\'a   b\')'],
    ['@foo (url("a  b.png")) { c: d }', '(url("a  b.png"))'],
    ['@foo (a: "b   c") { d: e }', '(a: "b   c")'],
    ['@foo (a) "b   c" { d: e }', '(a) "b   c"']
  ])('keeps a string\'s spaces: %s', (source, prelude) => {
    expect(preludeOf(first(source))).toMatchObject({ raw: prelude });
  });

  it('keeps a string\'s spaces beside `@{…}`', () => {
    expect(preludeOf(first('@foo @{x} "b   c" { d: e }'))).toMatchObject({ parts: [{ ref: { name: 'x' } }, { lit: ' "b   c"' }] });
  });

  it.each([
    ['@foo (a // c\n b) { d: e }', '(a b)'],
    ['@foo (a // )\n b) { d: e }', '(a b)'],
    ['@foo (a) // c\n b { d: e }', '(a) b'],
    ['@foo (a) b // c\n d { e: f }', '(a) b d'],
    ['@foo (a) (b // c\n d) { e: f }', '(a) (b d)'],
    ['@foo (a) b (c // d\n e) { f: g }', '(a) b (c e)'],
    ['@foo (a) b (c // )\n e) { f: g }', '(a) b (c e)'],
    ['@foo (a) b // it\'s; {\n c { d: e }', '(a) b c']
  ])('drops a `//` comment and keeps the gap: %j', (source, prelude) => {
    expect(preludeOf(first(source))).toMatchObject({ raw: prelude });
  });

  it('drops a `//` comment beside `@{…}`', () => {
    expect(preludeOf(first('@foo (a) b // c\n @{d};'))).toMatchObject({ parts: [{ lit: '(a) ' }, { lit: 'b ' }, { ref: { name: 'd' } }] });
  });

  it.each([
    ['@foo ("a // b") { c: d }', '("a // b")'],
    ['@foo (url(http://a.b/c)) { d: e }', '(url(http://a.b/c))'],
    ['@foo (a /* // */ b) { c: d }', '(a /* // */ b)'],
    ['@foo (a) http://b/c { d: e }', '(a) http://b/c'],
    ['@foo (a) url(http://b/c) d { e: f }', '(a) url(http://b/c) d'],
    ['@foo (a) url(//b/c) d { e: f }', '(a) url(//b/c) d'],
    ['@foo (a) b (http://c/d) { e: f }', '(a) b (http://c/d)'],
    ['@foo (a) b (c/d) { e: f }', '(a) b (c/d)']
  ])('leaves a `//` that is no comment: %s', (source, prelude) => {
    expect(preludeOf(first(source))).toMatchObject({ raw: prelude });
  });

  it.each([
    ['@foo z (c: url(http://a)) { g: h }', 'z (c: url(http://a))'],
    ['@foo (http://a) { c: d }', '(http://a)'],
    ['@foo z (c // d\n e: f) { g: h }', 'z (c e: f)'],
    ['@foo (a: b) // c\n { d: e }', '(a: b)'],
    ['@foo a:b (c/d{e}) { f: g }', 'a:b (c/d{e})']
  ])('reads a `//` the same way on the route with no call head: %j', (source, prelude) => {
    expect(preludeOf(first(source))).toMatchObject({ raw: prelude });
  });

  it('drops a `//` comment before `{ $$$ }` and beside `@{…}` with no call head', () => {
    expect(first('@foo x // c\n y { $$$ }')).toMatchObject({ type: 'UnknownAtRuleBlock', prelude: 'x y' });
    expect(preludeOf(first('@foo x // c\n @{y};'))).toMatchObject({ parts: [{ lit: 'x ' }, { ref: { name: 'y' } }] });
  });

  it.each([
    ['@foo (a /* " */ "b   c") { d: e }', '(a /* " */ "b   c")'],
    ['@foo (a /* it\'s */ "b   c" \'d   e\') { f: g }', '(a /* it\'s */ "b   c" \'d   e\')'],
    ['@foo (a /* it\'s   b */ c   d) { e: f }', '(a /* it\'s   b */ c d)']
  ])('reads a quote in a block comment as comment bytes: %j', (source, prelude) => {
    expect(preludeOf(first(source))).toMatchObject({ raw: prelude });
  });

  it.each([
    ['@foo (a /* @{x} */) { c: d }', '(a /* @{x} */)'],
    ['@foo ("\\@{x}") { c: d }', '("\\@{x}")']
  ])('does not take a `@{` in a comment or an escape for an interpolation: %s', (source, prelude) => {
    expect(preludeOf(first(source))).toMatchObject({ raw: prelude });
  });

  it('ends the statement at the `;` after a `//` in a group, with no block further on', () => {
    expect(parse('@foo url(http://a);\n.b { c: d }').rules.map(rule => rule.type)).toEqual(['AtRuleStatement', 'Ruleset']);
    expect(parse('@foo (a) url(http://b);\n.c { d: e }').rules.map(rule => rule.type)).toEqual(['AtRuleStatement', 'Ruleset']);
  });
});

describe('Less `@name (…)` is a call before `;`, `}` or the end of input', () => {
  it.each([
    ['@rules();', '@rules()'],
    ['@rules ();', '@rules()'],
    ['@rules(1px);', '@rules(1px)'],
    ['@rules (1px);', '@rules(1px)'],
    ['@rules()', '@rules()'],
    ['@rules() ', '@rules()'],
    ['@rules()\n/* last */\n', '@rules()'],
    ['@theme.elevate(3px);', '@theme.elevate(3px)'],
    ['@map[key]();', '@map[key]()'],
    ['@rules()();', '@rules()()']
  ])('%s', (source, raw) => {
    expect(first(source)).toMatchObject({ type: 'Reference', raw });
  });

  it('reads a call before a closing brace', () => {
    const [ruleset] = parse('.x { @rules() }').rules;
    expect(ruleset).toMatchObject({ rules: [{ type: 'Reference', raw: '@rules()' }] });
  });

  it('reads two statements when `;` separates them', () => {
    expect(parse('@a(); @b { c: d }').rules.map(rule => rule.type)).toEqual(['Reference', 'AtRuleBlock']);
  });

  it.each([
    ['@d()\n@media (a) { b: c }', 'AtRuleBlock'],
    ['@t.lift(1, { b: c })\n@media (a) { b: c }', 'AtRuleBlock'],
    ['@d()\n@x: 1;', 'VariableDeclaration'],
    ['@d()\n@b();', 'Reference'],
    ['@d()\n@e;', 'AtRuleStatement'],
    ['@d()\n@import "q";', 'StyleImport'],
    ['@d()\n@charset "utf-8";', 'AtRuleStatement'],
    ['@d()\n@plugin "q";', 'Plugin'],
    ['@d() /* c */ @b();', 'Reference'],
    ['@d() // c\n@b();', 'Reference']
  ])('ends at an at-keyword, where its missing `;` is reported and the next statement still read: %j', (source, type) => {
    expect(() => parse(source)).toThrow('Missing semicolon.');
    const { document, errors } = safeParse('x.less', source);
    expect(errors).toEqual([expect.objectContaining({ code: 'parse/syntax-error', message: 'Missing semicolon.' })]);
    expect(document?.rules.map(rule => rule.type)).toEqual(['Reference', type]);
    expect(document?.rules[0]).toMatchObject({ raw: expect.stringMatching(/^@[^]*\)$/) });
  });
});

describe('a `!` after the head', () => {
  it.each(['@d() !important;', '@d() ! important', '@t.lift(1px)[@r]() !important;'])('marks the last call: %s', (source) => {
    const call = first(source);
    expect(call).toMatchObject({ type: 'Reference' });
    expect('steps' in call && call.steps.map(step => 'important' in step)).toEqual(source.startsWith('@t') ? [false, false, false, true] : [true]);
  });

  it.each(['.a { @d() !default; }', '@d() !;'])('is an error before anything but `important`: %s', (source) => {
    expect(() => parse(source)).toThrow();
  });

  it('is no stop anywhere else in the prelude', () => {
    expect(first('@d() x !important;')).toMatchObject({ type: 'AtRuleStatement', prelude: { raw: '() x !important' } });
  });
});

describe('at-keywords with statements of their own stay out of the generic reading', () => {
  it.each([
    ['@import (a) b;'],
    ['@compose (a) b;'],
    ['@use (a) b;'],
    ['@charset (a) b;']
  ])('%s is still refused', (source) => {
    expect(() => parse(source)).toThrow();
  });

  it.each([
    ['@import (a);', '@import(a)'],
    ['@charset (a);', '@charset(a)']
  ])('%s still reads as it did', (source, raw) => {
    expect(first(source)).toMatchObject({ type: 'Reference', raw });
  });
});
