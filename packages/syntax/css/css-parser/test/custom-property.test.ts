import { describe, expect, it } from 'vitest';
import { parse } from '@jesscss/css-parser';

/**
 * A custom property is permissive at the CSS base, and valid CSS must parse in
 * every dialect. The same matrix is asserted in the less / scss / jess parser
 * packages, so a dialect that re-invents custom-property recognition instead of
 * composing the shared CSS leaves fails there rather than drifting silently.
 *
 * The value grammar is `<declaration-value>` (css-syntax-3 §7.2): any token
 * sequence without a bad string/url, an unmatched close delimiter, or a
 * top-level `;`. The name is a `<dashed-ident>` (css-syntax-3 §4.3.9) except
 * bare `--`, which css-variables-1 §2 reserves.
 */
const ACCEPTED: Array<[string, string, string, boolean?]> = [
  ['static keyword value', 'a { --x: red; }', 'red'],
  ['numeric value', 'a { --x: 0; }', '0'],
  ['multi-term value', 'a { --x: 1px solid black; }', '1px solid black'],
  ['empty value', 'a { --x:; }', ''],
  ['whitespace-only value', 'a { --x:   ; }', ''],
  ['nested parens', 'a { --x: foo(bar(1, 2)); }', 'foo(bar(1, 2))'],
  ['a brace block', 'a { --x: { color: red }; }', '{ color: red }'],
  ['a semicolon inside a string', 'a { --x: "a;b"; }', '"a;b"'],
  ['a semicolon inside a bracket group', 'a { --x: [a;b]; }', '[a;b]'],
  ['a protocol-relative url', 'a { --x: url(//e.com/a;b.png); }', 'url(//e.com/a;b.png)'],
  ['an escape and a non-ASCII byte', 'a { --x: \\2014 é; }', '\\2014 é'],
  ['a lone solidus', 'a { --x: a/b; }', 'a/b'],

  /*
   * css-syntax-3 §5.5.6 strips a trailing `!important` and sets the priority flag
   * before the custom-property original-text step, so the preserved value excludes
   * the marker and the whitespace in front of it. Asserted in all four dialects.
   */
  ['a trailing priority marker', 'a { --x: red !important; }', 'red', true],
  ['a bare priority marker', 'a { --x: !important; }', '', true],
  ['a non-final priority marker', 'a { --x: red !important b; }', 'red !important b']
];

const NAMES = ['--x', '--X', '--x-y', '--0', '---x', '--_x', '--é'];

describe('CSS custom properties', () => {
  for (const [label, source, expected, important = false] of ACCEPTED) {
    it(`accepts ${label}`, () => {
      expect(parse(source)).toMatchObject({
        rules: [{ type: 'Ruleset', rules: [{ type: 'Declaration', name: '--x', value: { type: 'Any', value: expected, raw: expected }, important }] }]
      });
    });
  }

  for (const name of NAMES) {
    it(`accepts the custom-property name \`${name}\``, () => {
      expect(parse(`a { ${name}: red; }`)).toMatchObject({
        rules: [{ type: 'Ruleset', rules: [{ type: 'Declaration', name, value: { type: 'Any', value: 'red', raw: 'red' } }] }]
      });
    });
  }

  it('rejects the reserved bare `--` name', () => {
    expect(() => parse('a { --: red; }')).toThrow();
  });

  it('accepts a custom property at root, nested, and inside @media', () => {
    expect(() => parse(':root { --x: red; }')).not.toThrow();
    expect(() => parse('a { b { --x: red; } }')).not.toThrow();
    expect(() => parse('@media screen { a { --x: red; } }')).not.toThrow();
  });

  it('accepts a custom-property reference in a var() consumer', () => {
    expect(parse('a { color: var(--x, blue); }')).toMatchObject({
      rules: [{ type: 'Ruleset', rules: [{ type: 'Declaration', name: 'color' }] }]
    });
  });

  /* A whitespace run inside the value is read once: a 64k run that took
   * quadratic time took seconds, linear time takes about a millisecond. */
  it('reads a long whitespace run inside the value in linear time', () => {
    const run = ' '.repeat(64_000);
    const start = performance.now();
    const root = parse(`a { --x: a${run}b; --y: a${run}; }`);
    expect(performance.now() - start).toBeLessThan(500);
    expect(root).toMatchObject({
      rules: [{ type: 'Ruleset', rules: [
        { type: 'Declaration', name: '--x', value: { type: 'Any', value: `a${run}b`, raw: `a${run}b` } },
        { type: 'Declaration', name: '--y', value: { type: 'Any', value: 'a', raw: 'a' } }
      ] }]
    });
  });

  /*
   * CSS has no `//` comment, and a custom-property value is CSS
   * `<declaration-value>` in every dialect: a `//` after the `:` is value text,
   * not a comment that hides the `;` after it.
   */
  it('reads a `//` that opens a custom-property value as value text', () => {
    expect(parse('a { --x: //b; c: d; }')).toMatchObject({
      rules: [{ type: 'Ruleset', rules: [
        { type: 'Declaration', name: '--x', value: { type: 'Any', value: '//b', raw: '//b' } },
        { type: 'Declaration', name: 'c' }
      ] }]
    });
  });
});
