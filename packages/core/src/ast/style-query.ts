/* The reducers of a function in an at-rule prelude, a `style()` query included. */
import { any, funcCall } from './nodes.js';
import { functionOpenName, generalEnclosedGroup, interpolationFromTemplateChildren, isInterpolation, isNodeType } from './css-grammar-helpers.js';
import type { Any, Operation, ValueNode } from './nodes.js';
import type { AstSourceSpan } from './provenance.js';

/** `<general-enclosed>` content that holds no interpolation, as the text it is: what css reads a style query's value as. */
export function enclosedContentText(content: unknown): Any {
  if (!isInterpolation(content)) {
    throw new TypeError('General-enclosed content lost its grammar-owned text.');
  }
  return any(content.parts.map(part => 'lit' in part ? part.lit : '').join(''));
}

/**
 * A function in an at-rule prelude: its opener, then the one `<style-feature>` a
 * `style()` query holds, whose value is written as authored, or the
 * `<general-enclosed>` content of any function, the name a feature's rule read
 * first included, written as authored whole (ledger P2, N14).
 */
export function queryFunctionCall(children: readonly unknown[], span: AstSourceSpan, state: unknown): ValueNode {
  const name = functionOpenName(children[0]);
  const feature = children.find((child): child is Operation => isNodeType(child, 'Operation'));
  const content = interpolationFromTemplateChildren(children.slice(1, -1)
    .filter(child => child !== feature)
    .map(child => isNodeType(child, 'Keyword') && 'src' in child ? child.src : child));
  if (feature !== undefined) {
    if (content.parts.some(part => 'ref' in part || part.lit.trim() !== '')) {
      throw new TypeError('A style feature ends before its query does.');
    }
    return funcCall(name, [feature]);
  }
  return generalEnclosedGroup(funcCall(name, [content.parts.some(part => 'ref' in part) ? content : enclosedContentText(content)]), span, state);
}
