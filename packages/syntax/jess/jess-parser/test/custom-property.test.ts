import { describe, expect, it } from 'vitest';
import { parse } from '@jesscss/jess-parser';
import { serialize } from '../../../../core/src/ast/serialize.js';
import { triviaMapOf } from '../../../../core/src/ast/provenance.js';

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

describe('Jess custom properties', () => {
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

  it('accepts an interpolated custom-property name', () => {
    expect(parse('$p: q; a { --${p}x: red; }')).toMatchObject({
      rules: [
        { type: 'VariableDeclaration' },
        { type: 'Ruleset', rules: [{ type: 'Declaration', name: { type: 'Interpolation' } }] }
      ]
    });
  });

  it('accepts an interpolation as the whole custom-property tail', () => {
    expect(() => parse('$p: q; a { --${p}: red; }')).not.toThrow();
  });

  it('keeps a custom-property value verbatim rather than evaluating it', () => {
    expect(parse('a { --x: 1px+2px; --y: $notavariable; }')).toMatchObject({
      rules: [{ type: 'Ruleset', rules: [
        { type: 'Declaration', name: '--x', value: { type: 'Any', value: '1px+2px', raw: '1px+2px' } },
        { type: 'Declaration', name: '--y', value: { type: 'Any', value: '$notavariable', raw: '$notavariable' } }
      ] }]
    });
  });

  it('keeps a `${…}` segment inside a custom-property value structural', () => {
    expect(parse('$v: red; a { --x: 1px ${v}; }')).toMatchObject({
      rules: [
        { type: 'VariableDeclaration' },
        { type: 'Ruleset', rules: [{ type: 'Declaration', name: '--x', value: { type: 'Interpolation' } }] }
      ]
    });
  });

  it('accepts a custom-property reference in a var() consumer', () => {
    expect(parse('a { color: var(--x, blue); }')).toMatchObject({
      rules: [{ type: 'Ruleset', rules: [{ type: 'Declaration', name: 'color' }] }]
    });
  });

  it('keeps the CSS-defined empty var() fallback without relaxing trailing commas elsewhere', () => {
    expect(() => parse('a { font-family: var(--family,); }')).not.toThrow();
    expect(() => parse('a { font-family: 1,2,; }')).toThrow(SyntaxError);
    expect(() => parse('a { font-family: fn(1,); }')).toThrow(SyntaxError);
  });

  /*
   * An empty fallback is not a missing one: `var(--x,)` substitutes nothing
   * when `--x` is unset, `var(--x)` makes the declaration invalid at computed-
   * value time (css-variables-1 §3). The fallback is the empty `Any` css and
   * SCSS build for it, so the comma is written back.
   */
  it.each([
    ['a { b: var(--x,); }', 'a {\n  b: var(--x, );\n}\n'],
    ['a { b: var(--x, ); }', 'a {\n  b: var(--x, );\n}\n'],
    ['a { b: var(--x, // c\n); }', 'a {\n  b: var(--x, );\n}\n']
  ])('keeps an empty var() fallback: %j', (source, expected) => {
    expect(parse(source)).toMatchObject({
      rules: [{ rules: [{ value: { type: 'FunctionCall', name: 'var', args: [
        { value: { type: 'Keyword', value: '--x', raw: '--x' } },
        { value: { type: 'Any', value: '', raw: '' } }
      ] } }] }]
    });
    expect(serialize(parse(source)).css).toBe(expected);
  });

  it('keeps custom-property block comments as trivia and renders them inline', () => {
    const source = '.x { --a: red/* c */blue; --b: f(a/* inner */b); --c: [a/* square */b]; --d: { x: 1/* curly */ }; }';
    const document = parse(source);
    const comments = triviaMapOf(document)
      ?.commentRuns()
      .map(run => source.slice(run.start, run.end));

    expect(document).toMatchObject({
      rules: [{ type: 'Ruleset', rules: [
        { type: 'Declaration', name: '--a', value: { type: 'Any', value: 'redblue', raw: 'redblue' } },
        { type: 'Declaration', name: '--b', value: { type: 'Any', value: 'f(ab)', raw: 'f(ab)' } },
        { type: 'Declaration', name: '--c', value: { type: 'Any', value: '[ab]', raw: '[ab]' } },
        { type: 'Declaration', name: '--d', value: { type: 'Any', value: '{ x: 1 }', raw: '{ x: 1 }' } }
      ] }]
    });
    expect(comments).toEqual(expect.arrayContaining(['/* c */', '/* inner */', '/* square */', '/* curly */']));
    expect(serialize(document).css).toBe(
      '.x {\n'
      + '  --a: red/* c */blue;\n'
      + '  --b: f(a/* inner */b);\n'
      + '  --c: [a/* square */b];\n'
      + '  --d: { x: 1/* curly */ };\n'
      + '}\n'
    );
  });

  /*
   * Ledger F12: a comment at either edge of a custom-property value is kept in
   * the value, in place, and a comment-only value is not the empty value; only
   * the edge whitespace is dropped (css-syntax-3 §5.5.6). Asserted in all four
   * dialects.
   */
  it.each([
    ['a{--var:/* 1 */}', 'a {\n  --var: /* 1 */;\n}\n'],
    ['a { --x: /* lead */ red; }', 'a {\n  --x: /* lead */ red;\n}\n'],
    ['a { --x: red /* trail */ ; }', 'a {\n  --x: red /* trail */;\n}\n'],
    ['a { --x:/*g*/red/*h*/; }', 'a {\n  --x: /*g*/red/*h*/;\n}\n'],
    ['a { --x:   red   ; }', 'a {\n  --x: red;\n}\n'],
    ['a { --x: /* c */ red /* d */ !important; }', 'a {\n  --x: /* c */ red /* d */ !important;\n}\n']
  ])('keeps the comments at the edges of a custom-property value in place: %j', (source, expected) => {
    expect(serialize(parse(source)).css).toBe(expected);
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
    expect(serialize(parse('a {\n  --x: // b\n    red;\n}')).css).toBe('a {\n  --x: // b\n    red;\n}\n');
  });

  /*
   * The other side of that reading: a `//` "comment" that opens a value is now
   * value text, so a quote in it opens a string that the line ends unclosed (a
   * bad string, css-syntax-3 §4.3.5). dart-sass rejects this too.
   */
  it('rejects an unclosed quote in a `//` that opens a custom-property value', () => {
    expect(() => parse('a {\n  --x: // don\'t\n    red;\n}')).toThrow();
  });
});
