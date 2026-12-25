import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { preludeUrlToken, withoutLineComments } from '@jesscss/core/ast';
import { parse } from '../src/index.js';

/**
 * What a `//` in an at-rule prelude is, which the grammar alone decides: a comment, which
 * leaves a gap and closes nothing, or text.
 */
const battery: ReadonlyArray<readonly [source: string, text: string]> = [
  ['(c // d\n e)', '(c e)'],
  ['(c // )\n e)', '(c e)'],
  ['(// d\n e)', '( e)'],
  ['(c, // )\n e)', '(c, e)'],
  ['("c" // )\n e)', '("c" e)'],
  ['[c // ]\n e]', '[c e]'],
  ['(http://a/b)', '(http://a/b)'],
  ['(a:b://c [d://e])', '(a:b://c [d://e])'],
  ['(c//d\n e)', '(c e)'],
  ['fn(//a)\n b)', 'fn( b)'],
  ['image-url(//a/b)\n)', 'image-url( )'],
  ['(c/d)', '(c/d)'],
  ['("c // d")', '("c // d")'],
  ['(c /* // */ d)', '(c /* // */ d)'],
  ['url(//a/b)', 'url(//a/b)'],
  ['URL(//a/b)', 'URL(//a/b)'],
  ['url( //a/b)', 'url( //a/b)'],
  ['(url( //a/b)\n)', '(url( //a/b) )'],
  ['(url(c //a/b))', '(url(c //a/b))'],
  ['(url("c" // d\n e))', '(url("c" e))'],
  ['url("a)b")', 'url("a)b")'],
  ['url(a\\)//b)', 'url(a\\)//b)'],
  ['(url(\\)//b))', '(url(\\)//b))'],
  ['url("a//b)")', 'url("a//b)")'],
  ['fn( // )\n a)', 'fn( a)']
];

describe('a `//` in a prelude', () => {
  it.each(battery)('%j', (source, text) => {
    const statement = parse(`@foo (a) z ${source} c;`).rules[0];
    expect(statement).toMatchObject({ type: 'AtRuleStatement', prelude: { raw: `(a) z ${text} c` } });
  });

  it.each(['(c//d)', '[c//d]', 'fn(//a)', 'image-url(//a/b)', 'xurl(//a)', '-url(//a)', '_url(//a)', 'a-url(//a)', '\\url(//a)'])(
    'takes the closer in `%s`, so the group is unclosed',
    (source) => {
      expect(() => parse(`@foo (a) z ${source} c;`)).toThrow(/Missing closing/);
    }
  );

  it('is address in the one `url(` the grammar and core both read', () => {
    const grammar = readFileSync(new URL('../src/grammar.ts', import.meta.url), 'utf8');
    const [urlOpen] = preludeUrlToken.source.split('(?:');
    expect(grammar).toContain(`regex(/${urlOpen}[ \\t\\n\\r\\f]*/)`);
  });

  it('is dropped from a call head outside a string and a `url(`', () => {
    expect(withoutLineComments('a//b')).toBe('a ');
    expect(withoutLineComments('url(http://a)')).toBe('url(http://a)');
    expect(withoutLineComments('"//" //')).toBe('"//"  ');
  });
});
