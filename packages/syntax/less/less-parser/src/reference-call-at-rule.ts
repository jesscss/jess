/*
 * What `ReferenceCallOrAtRule` builds when the token after its call head makes it
 * an at-rule: the head's bytes start the prelude and the rest continues it.
 */
import type { FieldMap, Span } from 'parseman';
import type { Any, AtRuleBlock, AtRuleStatement, ExtendInstruction, InterpPart, Interpolation, SourceSpan, Statement, UnknownAtRuleBlock, ValueNode } from '@jesscss/core/ast';
import { any, atRuleBlock, atRuleStatement, bodySpanFromRaw, interpolation, isInterpolation, isSpannedToken, sourceEndOf, sourceStartOf, unknownAtRuleBlock, withBodySpan, withSourceSpan } from '@jesscss/core/ast';
import { appendInterpolationLiteral, isAny, readBody, isLessTerminalText, isReferenceTailFact, isValueNode, isVarRef, requireToken, staticText, variableNameText } from './grammar-helpers.js';
import { preludeFromBytes, type PreludeHole } from './at-rule-prelude.js';
import { rejectBareVariable } from './parse-state.js';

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

/** Whether an argument opens with a name and a glued `:`, so the rest is its value (`a:@x`). */
function isDeclarationArgument(value: readonly unknown[]): boolean {
  const colon = value[1];
  return isValueNode(colon) && isAny(colon) && colon.src === ':';
}

/**
 * Each `@{…}` the head's values hold, by where it starts in the source, and each
 * variable in a `(name:value)`, which ledger P7 exempts. Any other bare `@name` there is
 * an error: the head of an at-rule is its prelude. The values are the head's own
 * reductions, so a string's `@x`, or a `@{…}` in a comment or an escape, is not here.
 * A value may carry no span of its own; the error then points at the head.
 */
function headHoles(value: unknown, head: Span, found: Map<number, Omit<PreludeHole, 'at'>>, inValue = false): void {
  if (Array.isArray(value)) {
    const declaration = isDeclarationArgument(value);
    value.forEach((item, index) => headHoles(item, head, found, inValue || (declaration && index > 1)));
    return;
  }
  if (typeof value !== 'object' || value === null) {
    return;
  }
  if (isInterpolation(value)) {
    for (const part of value.parts) {
      if ('ref' in part && sourceStartOf(part.ref) >= 0) {
        found.set(sourceStartOf(part.ref), { length: sourceEndOf(part.ref) - sourceStartOf(part.ref), ref: part.ref, unquote: true });
      }
    }
    return;
  }
  if ('spread' in value && 'name' in value && typeof value.name === 'string') {
    rejectBareVariable(head.start, head.end, value.name);
  }
  if (isValueNode(value) && (value.type === 'Reference' || value.type === 'Lookup')) {
    const start = sourceStartOf(value);
    if (inValue && start >= 0) {
      found.set(start, { length: sourceEndOf(value) - start, ref: value, unquote: false });
      return;
    }
    if (isVarRef(value)) {
      rejectBareVariable(start < 0 ? head.start : start, start < 0 ? head.end : sourceEndOf(value), value.name);
    }
  }
  Object.values(value).forEach(item => headHoles(item, head, found, inValue));
}

/**
 * What `ReferenceCallOrAtRule` read past its head, as an at-rule, or `null` when
 * the head stayed a call. The name is its token's bytes, as for any generic
 * at-rule (ledger P39, P40). The head's source reads as a prelude group does, with
 * each `@{…}` in it at the offset its token had, and the rest continues it with a
 * space if one was left.
 */
export function atRuleAfterReferenceCall(
  children: readonly unknown[],
  rawChildren: readonly unknown[],
  span: Span
): AtRuleBlock | UnknownAtRuleBlock | AtRuleStatement | null {
  let at = 2;
  while (isReferenceTailFact(children[at])) {
    at++;
  }
  const next = children[at];
  if (next === undefined || isLessTerminalText(next, ';') || (next === null && children[at + 1] === undefined)) {
    return null;
  }
  const raw = rawChildren[at];
  if (!isSpannedToken(raw)) {
    throw new TypeError('Less reference call lost the source of its head.');
  }
  const last = rawChildren[at - 1];
  const head = { start: span.start, end: isSpannedToken(last) ? last.span.end : span.end };
  const found = new Map<number, Omit<PreludeHole, 'at'>>();
  headHoles(children.slice(2, at), head, found);
  const starts = [...found.keys()].sort((a, b) => a - b);
  const holes: PreludeHole[] = [];
  let text = '';
  let end = -1;
  for (let index = 2; index < at; index++) {
    const piece = rawChildren[index];
    if (!isSpannedToken(piece)) {
      throw new TypeError('Less reference call lost the source of its head.');
    }
    text += end !== -1 && piece.span.start > end ? ' ' : '';
    for (const start of starts) {
      if (start >= piece.span.start && start < piece.span.end) {
        holes.push({ at: text.length + start - piece.span.start, ...found.get(start)! });
      }
    }
    text += piece.value;
    end = piece.span.end;
  }
  const prelude = joinPreludes(preludeFromBytes(text, holes, true), raw.span.start > end, next);
  return atRuleWithBody(`@${variableNameText(children[1])}`, prelude, children[at + 1], span);
}

/** The head's prelude and what `AtRulePrelude` read after it, as one. */
function joinPreludes(head: Any | Interpolation | null, spaced: boolean, rest: unknown): Any | Interpolation {
  const parts: InterpPart[] = [];
  const append = (prelude: unknown): void => {
    if (isAny(prelude)) {
      appendInterpolationLiteral(parts, prelude.src);
    } else if (isInterpolation(prelude)) {
      prelude.parts.forEach(part => 'lit' in part ? appendInterpolationLiteral(parts, part.lit) : parts.push(part));
    }
  };
  append(head);
  if (spaced && rest !== null) {
    appendInterpolationLiteral(parts, ' ');
  }
  append(rest);
  const [only] = parts;
  return parts.length === 1 && only !== undefined && 'lit' in only ? any(only.lit) : interpolation(parts);
}

/**
 * What an at-rule read: the name, the prelude when written, then a block, an opaque
 * block, a `;` or the end of input. A call is also a legal `@layer` prelude, so only the child before `{`
 * can be one.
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
    return unknownAtRuleBlock(name, prelude !== null && isAny(prelude) ? prelude.src : prelude, body.rawBody);
  }
  if (!isBlockTail(body)) {
    return atRuleStatement(name, prelude);
  }
  const atRule = atRuleBlock(name, prelude, body.rules, body.extensions);
  return withSourceSpan(body.bodySpan === undefined ? atRule : withBodySpan(atRule, body.bodySpan), span);
}
