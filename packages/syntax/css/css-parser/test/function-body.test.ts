import { describe, expect, it } from 'vitest';
import { parse } from '@jesscss/css-parser';
import { serialize } from '@jesscss/core';
import type { Declaration, Ruleset, ValueSlot } from '@jesscss/core/ast';

/**
 * An unknown function's contents are component values up to the matching `)`
 * (css-syntax-3 §5.4.9), so a nested `;` is an ordinary token there, not a
 * declaration terminator. The function body carries three CSS constructs:
 *
 * - BRANCH arguments (ledger P38), css-values-5 §8.3's generic `if()` parse:
 *   `[ <if-args-branch> ; ]* <if-args-branch> ;?`, `<if-args-branch> =
 *   <declaration-value> : <declaration-value>?`, the first `<declaration-value>`
 *   excluding top-level colons. A body whose first argument ends at a top-level
 *   `:` is a branch list; each branch is a `Branch` node (condition, value), and
 *   its colon re-emits as written. A condition's `media()`, `supports()` and
 *   `style()` if-tests hold query syntax and are parsed with the query grammar.
 * - css-values-5 §3.1.1 `{}`-wrapped free-form arguments (`{a, b}`).
 * - css-mixins-1 `<dashed-function> = --*( <declaration-value>#? )`.
 *
 * A body with no branch shape keeps its `;` groups as a `;` List (`foo(a; b)`).
 */
const ROUND_TRIP: Array<[name: string, css: string, emitted?: string]> = [
  ['a style() branch', 'if(style(--scheme: dark): white; else: black)'],
  ['media(), supports() and else branches', 'if(media(width > 600px): 10px; supports(display: grid): 5px; else: 0)'],
  ['a lone else branch', 'if(else: 1px)'],
  ['a trailing semicolon', 'if(media(print): 1px;)'],
  ['an empty branch value', 'if(media(print):; else: 1px)'],
  ['a boolean condition run', 'if(not media(print) and supports(display: grid): 1px 2px; else: 0)'],
  ['a {}-wrapped branch value', 'if(media(print): { a, b }; else: c)'],
  ['if() inside calc()', 'calc(if(media(width > 600px): 10px; else: 0px) + 1px)'],
  ['a comment beside a branch `;`', 'if(media(print): a /* c */ ; else: b)'],
  ['an unknown function with a nested semicolon', 'foo(a; b)'],
  ['empty semicolon groups', 'foo(a;; b)'],
  ['comments beside a `;`', 'foo(a /* c */ ; /* d */ b)'],
  ['an escaped colon, which is not a branch colon', 'foo(a\\:b)'],
  ['a colon inside a string, which is not a branch colon', 'foo("a:b", c)'],
  ['a later `;` group with no colon', 'if(a: 1; b)'],
  ['comma groups and empty groups after a branch', 'if(a: 1; b, c;; d: 2)'],
  ['a {}-wrapped argument', 'random-item(--x, { a, b }, c)'],
  ['a {}-wrapped argument with padding before a comma', 'foo({a , b})', 'foo({ a, b })'],
  ['a var() fallback group holding a nested `;`', 'var(--x, (a; b))'],
  ['a var() fallback group ending on a `;`', 'var(--x, (a;))'],
  ['a dashed function with a {}-wrapped argument', '--max-plus-x({ 1px, 7px, 2px }, 3px)'],
  ['a dashed function', '--foo(1px, 2px)'],
  ['a dashed function inside calc()', 'calc(--foo(1px) + 1px)'],
  ['an unknown function with a slash inside calc()', 'calc(foo(1px / 2) + 1px)'],
  ['a var() fallback holding a semicolon inside a function', 'var(--x, foo(a; b))'],
  ['a var() fallback holding a {}-block', 'var(--x, { a, b })'],
  ['if-tests joined by `or`', 'if(media(width > 600px) or media(print): 1px; else: 0)'],
  ['a supports() test holding a condition group', 'if(supports(not (display: grid)): 1px; else: 0)'],
  ['media(), supports() and style() holding a general-enclosed query', 'media(a, b) supports(a b c) style(a, b)'],
  ['if-tests holding component values', 'media(1px) media("a") media((1px)) supports(1px) style(1px) style((1px))'],
  ['empty if-tests and a bare not', 'media() supports() supports(not) style(not)'],
  ['a trailing comma in an if-test', 'media(a,)', 'media(a, )'],
  ['a colon with no value in an if-test', 'media(a:) supports(a:) style(a:)', 'media(a :) supports(a :) style(a :)'],
  ['a media condition and a not( function in media()', 'media((a) and (b)) media(not (a)) media(not(print))'],
  ['a media condition continued by component values', 'media((a) and b)'],
  ['style() queries: a feature, a boolean feature, a condition, a negation', 'style(--x: 1) style(--x) style((--x: 1) and (--y: 2)) style(not (--x: 1))'],
  ['a dashed function in style()', 'style(--f(x))'],
  ['a style() condition continued by component values', 'style((--x: 1) and b)'],
  ['a slash after a query part', 'media(a / b) media((a) / b) supports(not a / b) style(--x / 2)'],
  ['parenthesized queries continued by component values', 'media((a b)) media((a) and (b c)) media(not (a b)) style((a / b))'],
  ['an and/or with no operand', 'media((a) and) style((--x: 1) or) supports(foo(x) and)'],
  ['tokens a value run cannot start with, in the rest', 'media(a !) media((a !)) media(a; b)', 'media(a !) media((a !)) media(a ; b)'],
  ['a trailing comma after a value run', 'media(1px a,) supports(a: b,)', 'media(1px a, ) supports(a: b, )'],
  ['a function after a range comparison, which stays one function', 'media(1px < foo(x)) media(foo(x) < bar(y))'],
  ['url(), math and var() functions after a range comparison', 'media(1px < url(a)) media(1px < calc(1px + 2px)) media(1px < var(--x))'],
  ['a unicode range in media()', 'media(u+0025-00ff) media(1px < u+0025)'],
  ['escaped parentheses, which end a name and open no function', 'media(a\\(b) style(a\\(b) supports(a\\(b) supports(a\\(: b) supports(not a\\(b) supports(foo(x) and a\\(b)'],
  ['a non-parenthesized operand after not, and or or, which is the rest', 'media((a) and 1px) style(not 1px) style((--x: 1) or 2px) supports(not 1px) supports(a and 1px)'],
  ['supports() with a function chain, a negated operand and a declaration value list', 'supports(selector(a) and (display: grid)) supports(foo(x) and b) supports(not a) supports(transition: opacity 1s)'],
  ['a comment after a branch colon, whose padding is canonical', 'if(media(print):/*c*/ 1px)', 'if(media(print): 1px)'],
  ['an empty argument list', 'foo()'],
  ['a comment before a comma', 'foo(c /* z */, d)'],
  ['a comment and padding before a comma', 'foo(a /* z */ , b)'],
  ['a comment before a comma inside a branch value', 'if(a: 1 /* c */, 2; else: 3)'],
  ['a comment after a `;` before a comma group', 'foo(a; /* c */ b , c)', 'foo(a; /* c */ b, c)'],
  ['a comment before a `;` in a var() fallback group', 'var(--x, (a /* c */ ; b))'],
  ['a comment before a `;` in a var() fallback call', 'var(--x, foo(a /* c */ ; b))'],
  ['a comment in a branch value in a var() fallback call', 'var(--x, foo(a: 1 /* c */, 2; else: 3))'],
  ['a var() fallback function with `;` groups and empty groups', 'var(--x, foo(a;; b))'],
  ['a var() fallback function whose body is a branch list', 'var(--x, if(media(print): a; else: b))'],
  ['a var() fallback function whose first argument is followed by a `:`, a branch (P38)', 'var(--x, foo(a: b))'],
  ['a unicode range in a var() fallback', 'var(--x, U+0-7F)'],
  ['padding inside a var() fallback function', 'var(--c, rgb( 0 0 0 ))', 'var(--c, rgb(0 0 0))'],
  ['padding before a comma inside a var() fallback function', 'var(--x, color-mix(in srgb, red , blue))', 'var(--x, color-mix(in srgb, red, blue))'],
  ['a group left empty before a `;` in a var() fallback function', 'var(--x, foo(;a))', 'var(--x, foo(; a))'],
  ['a {}-wrapped condition', 'if({a}: 1)', 'if({ a }: 1)'],
  ['a trailing `;` in a var() fallback function', 'var(--x, foo(a;))'],
  ['a bare `--` identifier', '--'],
  ['a dashed identifier holding an escape', '--a\\:b']
];

function declarationValue(css: string): ValueSlot {
  const rule = parse(`a { b: ${css}; }`).rules[0] as Ruleset;
  return (rule.rules[0] as Declaration).value;
}

async function emitted(css: string): Promise<string> {
  const out = (await serialize(parse(`a { b: ${css}; }`))).css;
  return /b: (.*);/.exec(out)?.[1] ?? out;
}

describe('CSS function bodies: branches, `;` groups, `{}` arguments, dashed functions', () => {
  for (const [name, css, expected] of ROUND_TRIP) {
    it(`parses and re-emits ${name}`, async () => {
      expect(await emitted(css)).toBe(expected ?? css);
    });
  }

  /* Neither colon is a branch colon; the delim then fails the compile (ledger P48), so the parsed shape is what these pin. */
  it.each([
    ['a leading colon, which has no condition', 'foo(:x)', ':'],
    ['punctuation glued to a colon, which is not a branch colon', 'foo(a +: 1)', '+:']
  ])('parses %s as a run', (_name, css, delim) => {
    expect(declarationValue(css)).toMatchObject({
      type: 'FunctionCall',
      args: [{ value: expect.arrayContaining([expect.objectContaining({ type: 'Any', value: delim, raw: delim })]) }]
    });
  });

  it('keeps a function after a range comparison one FunctionCall', () => {
    expect(declarationValue('media(1px < foo(x))')).toMatchObject({
      type: 'FunctionCall',
      name: 'media',
      args: [{
        value: {
          type: 'Sequence',
          parts: [
            { type: 'Dimension' },
            { type: 'Any', value: '<', raw: '<' },
            { type: 'FunctionCall', name: 'foo' }
          ]
        }
      }]
    });
  });

  it('reduces if() branches to one `;` List of Branch nodes over structured values', () => {
    expect(declarationValue('if(style(--scheme: dark): white; else: black)')).toMatchObject({
      type: 'FunctionCall',
      name: 'if',
      args: [{
        value: {
          type: 'List',
          sep: ';',
          value: [
            {
              type: 'Branch',
              condition: {
                type: 'FunctionCall',
                name: 'style',
                args: [{
                  value: {
                    type: 'Operation',
                    operator: ':',
                    left: { type: 'Keyword', value: '--scheme', raw: '--scheme' },
                    right: { type: 'Any', value: 'dark', raw: 'dark' }
                  }
                }]
              },
              value: { type: 'Keyword', value: 'white', raw: 'white' }
            },
            { type: 'Branch', condition: { type: 'Keyword', value: 'else', raw: 'else' }, value: { type: 'Keyword', value: 'black', raw: 'black' } }
          ]
        }
      }]
    });
  });

  it('parses media() and supports() tests with the query grammar', () => {
    expect(declarationValue('if(media(width > 600px): 1; supports(display: grid): 2)')).toMatchObject({
      args: [{
        value: {
          type: 'List',
          sep: ';',
          value: [
            {
              type: 'Branch',
              condition: {
                type: 'FunctionCall',
                name: 'media',
                args: [{ value: { type: 'Operation', operator: '>', left: { raw: 'width' }, right: { raw: '600px' } } }]
              }
            },
            {
              type: 'Branch',
              condition: {
                type: 'FunctionCall',
                name: 'supports',
                args: [{ value: { type: 'Operation', operator: ':', left: { raw: 'display' }, right: { raw: 'grid' } } }]
              }
            }
          ]
        }
      }]
    });
  });

  /*
   * An if-test is decided at its opener, wherever it stands: its contents are a
   * query. One that is no media feature or condition is css-values-5's
   * `<general-enclosed>`, held as written.
   */
  /*
   * An if() condition is `<declaration-value>` when parsed (css-values-5 §8.3),
   * so a test that holds no query is still read: after the query, the rest of
   * its contents is the structured `<general-enclosed>` sequence, and a comma
   * makes it a comma List.
   */
  it('reads media() as an if-test at its opener, anywhere in a value', () => {
    expect(declarationValue('media(a, b)')).toMatchObject({
      type: 'FunctionCall',
      name: 'media',
      args: [{ value: { type: 'List', sep: ',', value: [{ type: 'Keyword', value: 'a', raw: 'a' }, { type: 'Keyword', value: 'b', raw: 'b' }] } }]
    });
    expect(declarationValue('supports(a b c)')).toMatchObject({
      type: 'FunctionCall',
      name: 'supports',
      args: [{ value: { type: 'Sequence', parts: [{ raw: 'a' }, { raw: 'b' }, { raw: 'c' }] } }]
    });
  });

  /*
   * P38 makes `http` followed by `:` a branch condition, and a value never
   * begins with `/` in this grammar (`b: //x` is rejected too), so the branch
   * has no value to read. Recorded, not decided here.
   */
  it('rejects an unquoted URL as a first argument', () => {
    expect(() => parse('a { b: foo(http://x); }')).toThrow();
  });

  it('builds the same Branch node in a var() fallback as in a generic call', () => {
    const inFallback = declarationValue('var(--x, if(media(print): a; else: b))') as { args: Array<{ value: unknown }> };
    expect(inFallback.args[1]!.value).toMatchObject({
      type: 'FunctionCall',
      name: 'if',
      args: [{
        value: {
          type: 'List',
          sep: ';',
          value: [
            { type: 'Branch', condition: { type: 'FunctionCall', name: 'media' }, value: { raw: 'a' } },
            { type: 'Branch', condition: { raw: 'else' }, value: { raw: 'b' } }
          ]
        }
      }]
    });
  });

  it('keeps a single branch as the one argument', () => {
    expect(declarationValue('if(else: 1px)')).toMatchObject({
      args: [{ value: { type: 'Branch', condition: { raw: 'else' }, value: { raw: '1px' } } }]
    });
  });

  it('keeps the spec\'s trailing `;` as an empty slot and an omitted value as the empty slot', () => {
    expect(declarationValue('if(media(print):;)')).toMatchObject({
      args: [{ value: { type: 'List', sep: ';', value: [{ type: 'Branch', condition: { name: 'media' }, value: [] }, []] } }]
    });
  });

  it('keeps a comma-only call as a flat argument vector', () => {
    expect(declarationValue('foo(a, b)')).toMatchObject({
      type: 'FunctionCall',
      args: [{ value: { type: 'Keyword', value: 'a', raw: 'a' } }, { value: { type: 'Keyword', value: 'b', raw: 'b' } }]
    });
  });

  it('keeps comma groups inside `;` groups as comma Lists', () => {
    expect(declarationValue('foo(a, b; c)')).toMatchObject({
      args: [{ value: { type: 'List', sep: ';', value: [{ type: 'List', sep: ',' }, { raw: 'c' }] } }]
    });
  });

  it('reduces a {}-wrapped argument to a curly Block holding the comma List', () => {
    expect(declarationValue('--max-plus-x({ 1px, 7px }, 3px)')).toMatchObject({
      type: 'FunctionCall',
      name: '--max-plus-x',
      args: [
        { value: { type: 'Block', delimiter: 'curly', value: { type: 'List', sep: ',' } } },
        { value: { type: 'Dimension', raw: '3px' } }
      ]
    });
  });

  it('keeps a bare dashed ident a value, not a call', () => {
    expect(declarationValue('--x')).toMatchObject({ type: 'Keyword', value: '--x', raw: '--x' });
  });

  it('does not admit a {}-block as a top-level declaration value', () => {
    expect(() => parse('a { b: { c }; }')).toThrow();
  });
});
