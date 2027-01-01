/**
 * Reductions that several grammar rules share, in the CSS base and in the
 * dialects. A grammar artifact prints each rule's reducer where the rule uses
 * it, so a body written out in every rule is printed once per rule.
 */
import { LeadingSeparatorValueError } from '../error/diagnostics.js';
import { atRuleBlock, atRuleStatement } from './at-rule.js';
import {
  blockStatements,
  customValueFromChildren,
  isNthArgument,
  isValue,
  isValueSlotValue,
  functionOpenName,
  optionalValue,
  requireToken,
  rulesetStatements,
  selectorArgumentText,
  selectorBranches,
  tokenText,
  valueChildren,
  valueSlotChildren
} from './css-grammar-helpers.js';
import { reportRecovered, withBlockBody } from './grammar-helpers.js';
import { any, funcCall, keyword, list, selist, spaced, url } from './nodes.js';
import { withSourceSpan } from './provenance.js';
import type { AtRuleBlock, AtRuleStatement } from './at-rule.js';
import type { Any, FunctionCall, Keyword, SelectorList, Statement, Url, ValueNode, ValueSlot } from './nodes.js';
import type { AstSourceSpan } from './provenance.js';
import type { NthArgument } from './css-grammar-helpers.js';

/** The first child's text, as a keyword. */
export function tokenKeyword(children: readonly unknown[]): Keyword {
  return keyword(tokenText(children[0]));
}

/** The first child's text, as written. */
export function tokenAny(children: readonly unknown[]): Any {
  return any(tokenText(children[0]));
}

/** Every child's text, as written. */
export function joinedAny(children: readonly unknown[]): Any {
  return any(children.map(tokenText).join(''));
}

/** A prelude's text without the padding around it; `null` when nothing is left. */
export function preludeAny(children: readonly unknown[]): Any | null {
  const text = children.length === 0 ? '' : tokenText(children[0]).trim();
  return text === '' ? null : any(text);
}

/** One value as itself, several as a comma list. */
export function commaValues(children: readonly unknown[]): ValueNode {
  const values = valueChildren(children);
  return values.length === 1 ? values[0]! : list(values, ',');
}

/** One value as itself, several as a space list. */
export function spacedValues(children: readonly unknown[]): ValueNode {
  const values = valueChildren(children);
  return values.length === 1 ? values[0]! : spaced(values);
}

/** One value slot as itself, several as the slot array. */
export function valueSlots(children: readonly unknown[]): ValueSlot {
  const values = valueSlotChildren(children);
  return values.length === 1 ? values[0]! : values;
}

/** A `url(…)`: its one value, or empty. */
export function urlFrom(children: readonly unknown[]): Url {
  return url(children.find(isValue) ?? any(''));
}

/** A call whose first child is its glued `name(` opener and whose values are its arguments. */
export function openedCall(children: readonly unknown[]): FunctionCall {
  return funcCall(functionOpenName(children[0]), children.filter(isValueSlotValue));
}

/** A pseudo argument: an `An+B` fact as itself, else the argument's text. */
export function pseudoArgumentValue(children: readonly unknown[]): NthArgument | string {
  const argument = children[0];
  return isNthArgument(argument) ? argument : selectorArgumentText(argument);
}

export function selectorListFrom(children: readonly unknown[]): SelectorList {
  return selist(...selectorBranches(children));
}

/** An at-rule with no block: its keyword, then its prelude. */
export function atRuleStatementFrom(children: readonly unknown[]): AtRuleStatement {
  return atRuleStatement(tokenText(children[0]), optionalValue(children[1]));
}

/** An at-rule with a block: its keyword is the first child. */
export function atRuleBlockFrom(
  children: readonly unknown[],
  prelude: ValueNode | null,
  statements: Statement[],
  rawChildren: readonly unknown[],
  span: AstSourceSpan
): AtRuleBlock {
  return withSourceSpan(withBlockBody(atRuleBlock(tokenText(children[0]), prelude, statements), rawChildren), span);
}

/** An at-rule block of nested rules and statements, after its optional prelude. */
export function statementBlockFrom(children: readonly unknown[], rawChildren: readonly unknown[], span: AstSourceSpan): AtRuleBlock {
  return atRuleBlockFrom(children, optionalValue(children[1]), blockStatements(children), rawChildren, span);
}

/** An at-rule block with a declaration list body, after its optional prelude. */
export function rulesetBlockFrom(children: readonly unknown[], rawChildren: readonly unknown[], span: AstSourceSpan): AtRuleBlock {
  return atRuleBlockFrom(children, optionalValue(children[1]), rulesetStatements(children), rawChildren, span);
}

/**
 * A value led by a `/` or `*` (ledger P33): the separator, then the rest of
 * the value as written, and the error at the value it leads (P45).
 */
export function leadingSeparatorValue(children: readonly unknown[], span: AstSourceSpan, state: unknown, dialect: string): ValueSlot {
  const operator = any(requireToken(children[0], dialect).value);
  reportRecovered(new LeadingSeparatorValueError(span.start, span.end, operator.raw, operator), state);
  return [operator, customValueFromChildren(children.slice(1), dialect)];
}
