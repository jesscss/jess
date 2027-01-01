/*
 * The postlude of a Less `@import`, and what a loaded sheet is wrapped in for it.
 */
import { NO_SPAN, atRuleBlock, atRuleStatement, block, funcCall, generalEnclosedGroup, importOptionWords, isNodeType, spaced, valueLayoutOf, withFunctionScope, withImportSourceSpan, withImportTailStart, withSourceSpan, withValueLayout, isUrl, isInterpolation } from '@jesscss/core/ast';
import type { AtRuleBlock, AtRuleStatement, Block, FunctionCall, Interpolation, List, Quoted, StyleImport, StyleImportConfig, Url, ValueNode } from '@jesscss/core/ast';
import type { Span } from 'parseman';
import { factOf, functionNameFromOpener, has, isAny, isQuoted, isValueNode, keywordOrValue, lost, requireToken, isUrl } from './grammar-helpers.js';
import { LessImportPostludeError } from './parse-error.js';
import { functionScopeOf } from './parse-state.js';
import { valueRunSeparators } from './trivia-layout.js';

/** `layer(…)` or `supports(…)` of an `@import`: a function name and the text in its parens. */
export const importConditionFrom = (children: readonly unknown[], _fields: unknown, span: Span, _rawChildren: unknown, _triviaLog: unknown, state: unknown): FunctionCall | Block =>
  generalEnclosedGroup(withFunctionScope(funcCall(functionNameFromOpener(children[0]), children.filter(isValueNode)), functionScopeOf(state)), span, state);

/** Where a part of an `@import` postlude goes: `layer`, then `supports()`, then the media query list (css-cascade-5 §2). */
const importConditionRank = (part: unknown): number => {
  const name = has(part, 'name') ? part.name : has(part, 'value') ? part.value : part;
  const word = typeof name === 'string' ? name.toLowerCase() : '';
  return word === 'layer' ? 0 : word === 'supports' ? 1 : 2;
};

/** The postlude of an `@import`: its parts, each a value, with what is written between them, and where it starts. */
interface ImportTail {
  readonly fact: 'importTail';
  readonly parts: readonly ValueNode[];
  readonly start: number;
}

const NO_IMPORT_TAIL: ImportTail = { fact: 'importTail', parts: [], start: NO_SPAN };

const isImportTail = (value: unknown): value is ImportTail => factOf(value) === 'importTail';

const isImportOptions = (value: unknown): value is List => isNodeType(value, 'List');

export function importTailFrom(children: readonly unknown[], _fields: unknown, span: Span, _rawChildren: unknown, triviaLog: readonly number[], state: unknown): ImportTail {
  const parts = children.filter(child => child !== null).map(keywordOrValue);
  if (parts.length === 0) {
    return NO_IMPORT_TAIL;
  }
  return {
    fact: 'importTail',
    parts: withValueLayout(parts, valueRunSeparators(children, triviaLog, state, child => child === null ? 'other' : 'piece')),
    start: span.start
  };
}

/** The target among the children of an import directive. */
export function importTargetOf(children: readonly unknown[]): Quoted | Url | Interpolation {
  return children.find((child): child is Quoted | Url | Interpolation => isQuoted(child) || isUrl(child) || isInterpolation(child))
    ?? lost('No import target.');
}

/** What `@import` and `@compose` both take: a keyword, options, a target and a postlude; `css` is the `(css)` option, which keeps it in the output. */
export const importPartsOf = (children: readonly unknown[]): { name: string; options: List | null; css: boolean; target: Quoted | Url | Interpolation; tail: ImportTail } => {
  const options = children.find(isImportOptions) ?? null;
  return {
    name: requireToken(children[0]).value,
    options,
    css: importOptionWords(options).includes('css'),
    target: importTargetOf(children),
    tail: children.find(isImportTail) ?? NO_IMPORT_TAIL
  };
};

/** The `with` or `set` block of a `@compose`. */
export const isImportConfig = (value: unknown): value is StyleImportConfig => has(value, 'bindings');

/** An import that stays CSS: its target, then its postlude. */
export function cssImport(name: string, target: ValueNode, { parts, start }: ImportTail, span: Span): AtRuleStatement {
  const prelude = parts.length === 0 ? target : withValueLayout(spaced([target, ...parts]), [' ', ...valueLayoutOf(parts) ?? []]);
  return withImportSourceSpan(withImportTailStart(atRuleStatement(name, prelude), start), span.start, span.end);
}

/** Whether a media query list has a `layer` or a `supports()` among its terms, which is one written out of order. */
function holdsCondition(query: unknown): boolean {
  const terms = has(query, 'parts') ? query.parts : has(query, 'value') ? query.value : null;
  return Array.isArray(terms) ? terms.some(holdsCondition) : importConditionRank(query) < 2;
}

/**
 * A compile-time import under its postlude, a block for each part around the
 * loaded sheet: `@import "a" layer(x) supports(b: c) print` is
 * `@media print { @supports (b: c) { @layer x { … } } }`.
 */
export function wrapImport(statement: StyleImport, tail: ImportTail, span: Span): AtRuleBlock | StyleImport {
  let last = -1;
  return tail.parts.reduce<AtRuleBlock | StyleImport>((inner, part) => {
    const rank = importConditionRank(part);
    const content = part.type === 'FunctionCall' ? part.args[0]?.value : undefined;
    const prelude = isValueNode(content) ? content : null;
    // Text no media query reads (`screen layer`) is a condition written out of order too.
    if (rank <= last || isAny(part) || (rank === 1 && prelude === null) || (rank === 2 && holdsCondition(part))) {
      throw new LessImportPostludeError(span.start, span.end);
    }
    last = rank;
    if (rank === 1 && prelude !== null) {
      return withSourceSpan(atRuleBlock('@supports', block(prelude), [inner]), span);
    }
    return withSourceSpan(rank === 0 ? atRuleBlock('@layer', prelude, [inner]) : atRuleBlock('@media', part, [inner]), span);
  }, withSourceSpan(statement, span));
}
