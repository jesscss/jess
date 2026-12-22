/* The reducer of a `style()` query in an at-rule prelude. */
import { any, cssBaseMathOutsideParens, funcCall, interpolation, keyword, operation } from './nodes.js';
import { functionOpenName, generalEnclosedGroup, isInterpolation, isValue, tokenText } from './css-grammar-helpers.js';
import type { FunctionCall } from './nodes.js';
import type { AstSourceSpan } from './provenance.js';

/**
 * A function in an at-rule prelude: its opener, then, in a `style()` query, one
 * `<style-feature>` — a name, `:` and its value — or, in any function, the
 * `<general-enclosed>` content its parentheses hold, after the name a style
 * query's first token may have been. A feature is structured, so its name and colon are
 * spaced as query syntax and its value is written as authored; the rest is
 * written as authored whole (ledger P2, N14).
 */
export function queryFunctionCall(children: readonly unknown[], span: AstSourceSpan, state: unknown): FunctionCall {
  const name = functionOpenName(children[0]);
  const at = children.findIndex(isValue);
  const content = children[at];
  if (!isValue(content)) {
    throw new TypeError('A style query lost its grammar-owned content.');
  }
  const lead = children.slice(1, at).map(tokenText);
  if (lead.includes(':')) {
    const feature = keyword(lead.find(text => text.trim() !== '')!);
    return funcCall(name, [operation(':', feature, content, false, cssBaseMathOutsideParens(':'))]);
  }
  if (!isInterpolation(content)) {
    throw new TypeError('A style query lost its general-enclosed content.');
  }
  const parts = lead.length === 0 ? content.parts : [{ lit: lead.join('') }, ...content.parts];
  const text = parts.some(part => 'ref' in part) ? interpolation(parts) : any(parts.map(part => 'lit' in part ? part.lit : '').join(''));
  return generalEnclosedGroup(funcCall(name, [text]), span, state);
}
