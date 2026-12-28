import { describe, expect, it } from 'vitest';
import { parse } from '@jesscss/less-parser';
import { parseLessCst } from '@jesscss/less-parser/cst';

type CstNode = { readonly _tag: string; readonly grammarType?: string; readonly value?: string; readonly rules?: readonly CstNode[] };

/* The leaves of each at-rule prelude in the CST, in source order, without the gaps between them. */
function preludeLeaves(source: string): string[][] {
  const found: string[][] = [];
  const walk = (node: CstNode): void => {
    if (node.grammarType === 'AtRulePrelude') {
      found.push((node.rules ?? []).map(child => child.value ?? `<${child.grammarType}>`).filter(text => text.trim() !== ''));
      return;
    }
    for (const child of node.rules ?? []) {
      walk(child);
    }
  };
  walk(parseLessCst(source).tree as CstNode);
  return found;
}

/*
 * A `<page-selector>` (css-page-3 §3) is a page name and the `<pseudo-page>`s
 * glued to it, with no whitespace between them, so the parser reads the glued
 * run as one token and never rebuilds it from parts. The header is a prelude like
 * any other, read as tokens (ledger P2), and reduces to its bytes.
 */
describe('a @page header reads each page selector as one token', () => {
  it.each([
    ['@page Test:first {}', ['Test:first']],
    ['@page :left:blank {}', [':left:blank']],
    ['@page wide :left {}', ['wide', ':left']],
    ['@page wide:left, narrow :right {}', ['wide:left', ',', 'narrow', ':right']]
  ])('%s', (source, leaves) => {
    expect(preludeLeaves(source)).toEqual([leaves]);
    expect(parse(source).rules[0]).toMatchObject({ prelude: { type: 'Any', value: source.slice(6, -3), raw: source.slice(6, -3) } });
  });

  it('keeps a header word and its glued colon as written', () => {
    expect(parse('@foo bar: baz;').rules[0]).toMatchObject({ prelude: { type: 'Any', value: 'bar: baz', raw: 'bar: baz' } });
    expect(parse('@foo bar:baz;').rules[0]).toMatchObject({ prelude: { type: 'Any', value: 'bar:baz', raw: 'bar:baz' } });
  });
});
