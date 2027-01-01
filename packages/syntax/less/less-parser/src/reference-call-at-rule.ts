/*
 * What `ReferenceCallOrAtRule` builds when the token after its call head makes it
 * an at-rule: the head's bytes start the prelude and the rest continues it.
 */
import type { FieldMap, Span } from 'parseman';
import type { Any, AtRuleBlock, AtRuleStatement, ExtendInstruction, For, If, Interpolation, Reference, SourceSpan, Statement, UnknownAtRuleBlock, ValueNode } from '@jesscss/core/ast';
import { any, atRuleBlock, atRuleStatement, bodySpanFromRaw, holdsInterpolationOpener, interpolation, isInterpolation, isSpannedToken, semanticGapText, sourceEndOf, sourceStartOf, unknownAtRuleBlock, variableReference, withBodySpan, withoutLineComments, withSourceSpan } from '@jesscss/core/ast';
import { isAny, readBody, isLessTerminalText, isReferenceTailFact, isValueNode, isVarRef, referenceWithTails, requireSupportedVariableName, requireToken, staticText, variableNameText } from './grammar-helpers.js';
import { LessUnresolvedPreludeInterpolationError } from './parse-error.js';
import { statementFormFrom } from './special-forms.js';
import { dropBareVariables, endedCall, isImportedModule, MissingSemicolon, rejectBareVariable, reportRecovered } from './parse-state.js';

type BlockTail = {
  readonly rules: Statement[];
  readonly extensions: readonly ExtendInstruction[];
  readonly bodySpan: SourceSpan | undefined;
};
type OpaqueTail = { readonly rawBody: string };

export function atRuleBlockTailFrom(children: readonly unknown[], rawChildren: readonly unknown[], from = 0): BlockTail {
  const rules: Statement[] = [];
  const extensions = readBody(children, from, rules);
  return { rules, extensions, bodySpan: bodySpanFromRaw(rawChildren) };
}

/* The body capture emits no child when the block is empty. */
export function unknownAtRuleBlockTailFrom(children: readonly unknown[]): OpaqueTail {
  return { rawBody: children.length === 3 ? staticText(children[1]) : '' };
}

function isBlockTail(value: unknown): value is BlockTail {
  return typeof value === 'object' && value !== null && 'bodySpan' in value;
}

function isOpaqueTail(value: unknown): value is OpaqueTail {
  return typeof value === 'object' && value !== null && 'rawBody' in value;
}

/**
 * The head of an at-rule is its prelude, where a bare `@name` is an error (ledger
 * P7). Walks what the head read, not its bytes, so a string's `@x` is not one, and
 * neither is a `@{…}`. A named argument is a declaration value, which P7 exempts.
 * A value the head read may carry no span of its own; the error then points at the head.
 */
function rejectBareVariableIn(value: unknown, head: Span): void {
  if (Array.isArray(value)) {
    value.forEach(item => rejectBareVariableIn(item, head));
    return;
  }
  if (typeof value !== 'object' || value === null || isInterpolation(value)) {
    return;
  }
  if ('spread' in value && 'name' in value && value.name !== undefined) {
    return;
  }
  if (isVarRef(value)) {
    const start = sourceStartOf(value);
    if (start < 0) {
      rejectBareVariable(head.start, head.end, value.name);
    }
    rejectBareVariable(start, sourceEndOf(value), value.name);
  }
  Object.values(value).forEach(item => rejectBareVariableIn(item, head));
}

/** The variable a call names, unescaped; a name no variable can have is an error. */
const callNameFrom = (name: unknown, span: Span): string =>
  requireSupportedVariableName(name, span.start, span.start + variableNameText(name).length + 1);

/**
 * What `ReferenceCallOrAtRule` read past its head, as an at-rule, or `null` when
 * the head stayed a call. The name is its token's bytes, as for any generic
 * at-rule (ledger P39, P40). The head's source reads as a prelude group does, and
 * the rest continues it with a space if one was left. A `@{…}` these bytes cannot
 * resolve must not reach the CSS, so it is reported on the at-rule (ledger P52).
 */
export function atRuleAfterReferenceCall(
  children: readonly unknown[],
  rawChildren: readonly unknown[],
  span: Span,
  state: unknown
): AtRuleBlock | UnknownAtRuleBlock | AtRuleStatement | null {
  let at = 2;
  while (isReferenceTailFact(children[at])) {
    at++;
  }
  const next = children[at];
  if (next === undefined || next === true || next instanceof MissingSemicolon || isLessTerminalText(next, ';') || (next === null && children[at + 1] === undefined)) {
    return null;
  }
  const raw = rawChildren[at];
  if (!isSpannedToken(raw)) {
    throw new TypeError('Less reference call lost the source of its head.');
  }
  let text = '';
  let end = -1;
  for (let index = 2; index < at; index++) {
    const piece = rawChildren[index];
    if (!isSpannedToken(piece)) {
      throw new TypeError('Less reference call lost the source of its head.');
    }
    text += end !== -1 && piece.span.start > end ? ` ${piece.value}` : piece.value;
    end = piece.span.end;
  }
  callNameFrom(children[1], span);
  const name = variableNameText(children[1]);
  const member = children[2];

  /* `@less.each(…)` with no `;`, where `@use` binds `@less`: evaluation reports the call. */
  const moduleCall = isReferenceTailFact(member) && member.src.startsWith('.') && isImportedModule(name, state);
  if (moduleCall) {
    dropBareVariables(span.start, state);
  } else {
    children.slice(2, at).forEach(value => rejectBareVariableIn(value, { start: span.start, end }));
  }
  const head = semanticGapText(withoutLineComments(text));
  const opener = raw.span.start > end ? `${head} ` : head;
  const prelude = isInterpolation(next) ? interpolation([{ lit: opener }, ...next.parts]) : any(isAny(next) ? opener + next.raw : head);
  const body = children[at + 1];

  /* With no block it can be a call that lost its `;`: the prelude's span says where. */
  const atRule = atRuleWithBody(`@${name}`, isBlockTail(body) || isOpaqueTail(body) ? prelude : withSourceSpan(prelude, span), body, span);
  if (!moduleCall && holdsInterpolationOpener(head)) {
    reportRecovered(new LessUnresolvedPreludeInterpolationError(span.start, end, atRule), state);
  }
  return atRule;
}

/** A statement call of a variable or a member, or the loop or choice it spells. */
export function callStatementFrom(children: readonly unknown[], span: Span, state: unknown): Reference | For | If {
  const name = callNameFrom(children[1], span);
  return endedCall(
    statementFormFrom(withSourceSpan(referenceWithTails(variableReference(name, 'scoped'), `@${name}`, children.filter(isReferenceTailFact), children.includes(true)), span), state),
    children,
    state
  );
}

/**
 * What an at-rule read: the name, the prelude when written, then a block, an opaque
 * block, a `;` or the end of input.
 */
export function genericAtRuleFrom(
  children: readonly unknown[],
  fields: FieldMap | undefined,
  span: Span,
  rawChildren: readonly unknown[]
): AtRuleBlock | UnknownAtRuleBlock | AtRuleStatement {
  const tail = isLessTerminalText(children[1], '{') ? 1 : 2;
  const head = children[1];
  const prelude = tail === 2 && isValueNode(head) ? head : null;
  const body = !isLessTerminalText(children[tail], '{')
    ? undefined
    : fields?.opaque === undefined
      ? atRuleBlockTailFrom(children, rawChildren, tail + 1)
      : { rawBody: staticText(children[tail + 1]) };
  return atRuleWithBody(requireToken(children[0]).value, prelude, body, span);
}

function atRuleWithBody(name: string, prelude: ValueNode | null, body: unknown, span: Span): AtRuleBlock | UnknownAtRuleBlock | AtRuleStatement {
  if (isOpaqueTail(body)) {
    if (prelude !== null && !isAny(prelude) && !isInterpolation(prelude)) {
      throw new TypeError('Less opaque at-rule block lost its grammar-owned prelude.');
    }
    return unknownAtRuleBlock(name, prelude !== null && isAny(prelude) ? prelude.raw : prelude, body.rawBody);
  }
  if (!isBlockTail(body)) {
    /* A statement's own span would write it as authored. Its prelude's says where `@less.each(…)`, no at-rule, is. */
    return atRuleStatement(name, prelude !== null && isAny(prelude) && prelude.raw.startsWith('.') ? withSourceSpan(prelude, span) : prelude);
  }
  const atRule = atRuleBlock(name, prelude, body.rules, body.extensions);
  return withSourceSpan(body.bodySpan === undefined ? atRule : withBodySpan(atRule, body.bodySpan), span);
}
