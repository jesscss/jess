/*
 * What `ReferenceCallOrAtRule` builds when the token after its call head makes it
 * an at-rule: the head's bytes start the prelude and the rest continues it.
 */
import type { FieldMap, Span } from 'parseman';
import type { Any, AtRuleBlock, AtRuleStatement, ExtendInstruction, InterpPart, Interpolation, Lookup, Operation, Reference, SourceSpan, Statement, UnknownAtRuleBlock, ValueNode } from '@jesscss/core/ast';
import { any, atRuleBlock, atRuleStatement, bodySpanFromRaw, interpolation, isInterpolation, isNameCode, isSpannedToken, sourceEndOf, sourceStartOf, unknownAtRuleBlock, withBodySpan, withSourceSpan } from '@jesscss/core/ast';
import { appendInterpolationLiteral, isAny, readBody, isLessTerminalText, isReferenceTailFact, isValueNode, isVarRef, requireToken, staticText, variableNameText } from './grammar-helpers.js';
import { preludeFromBytes, type PreludeHole } from './at-rule-prelude.js';
import { LessUnresolvedPreludeInterpolationError } from './parse-error.js';
import { rejectBareVariable, reportRecovered } from './parse-state.js';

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

/** The `(…)` or `[…]` a head value stands in: whether it is in the value of a `(name: value)`, and what the group opened with. */
interface HeadGroup {
  inValue: boolean;
  opening: 'start' | 'name' | 'past';
}

/** One call of a head: its bytes, and each variable to write there, by its source offset. */
interface HeadPiece {
  readonly source: string;
  readonly span: Span;
  readonly holes: Map<number, Omit<PreludeHole, 'at'>>;

  /** Set when the call reading kept a variable as text. */
  unread: boolean;
}

/** Whether text the call reading kept holds a variable a prelude group reads: a `@{`, or past no quote and in no `url(…)`, any `@`. */
function holdsVariable(text: string, inUrl: boolean): boolean {
  let quote = '';
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (char === '\\') {
      index++;
    } else if (char === '@' && (text[index + 1] === '{' || (quote === '' && !inUrl))) {
      return true;
    } else if (char === quote) {
      quote = '';
    } else if (quote === '' && (char === '"' || char === '\'')) {
      quote = char;
    }
  }
  return false;
}

function addHole(piece: HeadPiece, ref: ValueNode, unquote: boolean): void {
  const start = sourceStartOf(ref);
  piece.holes.set(start, { length: sourceEndOf(ref) - start, ref, unquote });
}

/** The character before a source offset of the piece, which opens with a `(` or a `[`. */
function charBefore({ source, span }: HeadPiece, start: number): string {
  return source[start - span.start - 1]!;
}

/** A reference in a head piece: a variable read, an error, or the text of another lookup. A value may carry no span; the error then points at the piece. */
function readHeadReference(value: Reference | Lookup, piece: HeadPiece, group: HeadGroup): void {
  const { source, span } = piece;
  const start = sourceStartOf(value);
  const variable = value.type === 'Reference' ? value.base : value;
  if (variable.type !== 'Lookup' || variable.kind !== 'var') {
    if (value.type === 'Reference') {
      readHead(value.base, piece, group);
      readHead(value.steps, piece, group);
    }
    return;
  }
  const located = start >= 0;
  const before = located ? charBefore(piece, start) : '@';
  if (!group.inValue || before === '@') {
    rejectBareVariable(located ? start : span.start, located ? sourceEndOf(value) : span.end, isVarRef(variable) ? variable.name : variable.raw);
  }
  if (isNameCode(before.charCodeAt(0))) {
    /* Text, but a group reads the arguments and the keys in it. */
    piece.unread ||= value.type === 'Reference' && value.steps.some(step => step.type !== 'LookupStep' || step.kind === 'var');
  } else {
    const after = sourceEndOf(value) - span.start;
    /* A `var()` fallback reads `@m[k]` as `@m` and text; a group reads the chain. */
    piece.unread ||= source[after] === '[' || source[after] === '(';
    addHole(piece, value, false);
  }
}

/** Whether a variable was written `@{…}`, whose token is longer than the name in it. */
function isBraced(ref: ValueNode): boolean {
  return 'raw' in ref && sourceEndOf(ref) - sourceStartOf(ref) > ref.raw.length;
}

/** Past no quote, a `url(…)` is text, and only `@{…}` is read in it. */
function readHeadUrl(value: ValueNode, piece: HeadPiece, group: HeadGroup): void {
  if (value.type === 'Quoted') {
    readHead(value, piece, group);
  } else if (isAny(value)) {
    piece.unread ||= holdsVariable(value.src, true);
  } else if (isInterpolation(value)) {
    for (const part of value.parts) {
      if ('lit' in part) {
        piece.unread ||= holdsVariable(part.lit, true);
      } else if (isBraced(part.ref)) {
        addHole(piece, part.ref, true);
      }
    }
  }
}

function readHeadInterpolation(value: Interpolation, piece: HeadPiece, group: HeadGroup): void {
  for (const part of value.parts) {
    if ('lit' in part) {
      /* A `var()` fallback keeps a string as text. */
      piece.unread ||= holdsVariable(part.lit, true);
    } else if (part.unquote) {
      addHole(piece, part.ref, true);
    } else {
      readHead(part.ref, piece, group);
    }
  }
}

/** Whether a `*` stands for the `-` of a name, as in `-@{x}`: the call reading negates it. */
function isDashedName(value: Operation, piece: HeadPiece): boolean {
  const name = value.operator === '*' && isInterpolation(value.right) ? value.right.parts.find(part => 'ref' in part) : undefined;
  return name !== undefined && 'ref' in name && charBefore(piece, sourceStartOf(name.ref)) === '-';
}

/** A head value that is no value node: an argument, a step of a chain, or a mixin call. */
function readHeadFact(value: object, piece: HeadPiece, group: HeadGroup): void {
  if ('name' in value && typeof value.name === 'string' && ('spread' in value || ('kind' in value && value.kind === 'var'))) {
    rejectBareVariable(piece.span.start, piece.span.end, value.name);
  }
  Object.values(value).forEach(item => readHead(item, piece, group));
}

/**
 * Finds the variables of a head piece by the rule `g.AtRulePreludeGroup` reads a later
 * group by: each `@{…}`, and a `@name` in the value of a `(name: value)` that is glued to
 * no name (ledger P7). All else is the bytes the author wrote, whatever the call reading
 * made of it, and a bare `@name` anywhere else is an error. The values are visited as
 * written, so `group` knows what stood before each.
 */
function readHead(value: unknown, piece: HeadPiece, group: HeadGroup): void {
  if (Array.isArray(value)) {
    value.forEach(item => readHead(item, piece, group));
    return;
  }
  if (typeof value !== 'object' || value === null) {
    return;
  }
  if (!isValueNode(value)) {
    readHeadFact(value, piece, group);
    group.opening = 'past';
    return;
  }
  const opensValue = group.opening === 'name';
  let next: HeadGroup['opening'] = 'past';
  switch (value.type) {
    case 'Interpolation':
      readHeadInterpolation(value, piece, group);
      next = group.opening === 'start' ? 'name' : 'past';
      break;
    case 'Keyword':
      next = group.opening === 'start' ? 'name' : 'past';
      break;
    case 'Any':
      group.inValue ||= value.src === ':' && opensValue;
      piece.unread ||= holdsVariable(value.src, false);
      break;
    case 'Lookup':
    case 'Reference':
      readHeadReference(value, piece, group);
      break;
    case 'Url':
      readHeadUrl(value.value, piece, group);
      break;
    case 'Block':
      readHead(value.value, piece, { inValue: group.inValue, opening: value.delimiter === 'paren' ? 'start' : 'past' });
      break;
    case 'FunctionCall':
      readHead(value.args, piece, { inValue: group.inValue, opening: 'start' });
      break;
    case 'Expression':
      readHead(value.value, piece, group);
      return;
    case 'Branch':
      readHeadPair(value.condition, true, value.value, piece, group);
      break;
    case 'Operation':
      readHeadPair(isDashedName(value, piece) ? null : value.left, value.operator === ':', value.right, piece, group);
      return;
    default:
      Object.values(value).forEach(item => readHead(item, piece, group));
  }
  group.opening = next;
}

/** Two values with an operator between them; a `:` after a name opens its value. */
function readHeadPair(left: unknown, colon: boolean, right: unknown, piece: HeadPiece, group: HeadGroup): void {
  readHead(left, piece, group);
  group.inValue ||= colon && group.opening === 'name';
  readHead(right, piece, group);
}

/**
 * What `ReferenceCallOrAtRule` read past its head, as an at-rule, or `null` when
 * the head stayed a call. The name is its token's bytes, as for any generic
 * at-rule (ledger P39, P40). The head's source reads as a prelude group does, with
 * each `@{…}` in it at the offset its token had, and the rest continues it with a
 * space if one was left. A variable the call reading kept as text is reported on the
 * at-rule: it must not reach the CSS unread (ledger P52).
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
  if (next === undefined || isLessTerminalText(next, ';') || (next === null && children[at + 1] === undefined)) {
    return null;
  }
  const raw = rawChildren[at];
  if (!isSpannedToken(raw)) {
    throw new TypeError('Less reference call lost the source of its head.');
  }
  const holes: PreludeHole[] = [];
  let unread = false;
  let text = '';
  let end = -1;
  for (let index = 2; index < at; index++) {
    const token = rawChildren[index];
    if (!isSpannedToken(token) || typeof token.value !== 'string') {
      throw new TypeError('Less reference call lost the source of its head.');
    }
    const { span: pieceSpan, value: source } = token;
    text += end !== -1 && pieceSpan.start > end ? ' ' : '';
    const piece: HeadPiece = { source, span: pieceSpan, holes: new Map(), unread: false };
    readHead(children[index], piece, { inValue: false, opening: source.startsWith('(') ? 'start' : 'past' });
    unread ||= piece.unread;
    for (const [start, hole] of [...piece.holes].sort(([a], [b]) => a - b)) {
      holes.push({ at: text.length + start - pieceSpan.start, ...hole });
    }
    text += source;
    end = pieceSpan.end;
  }
  const prelude = joinPreludes(preludeFromBytes(text, holes, true), raw.span.start > end, next);
  const atRule = atRuleWithBody(`@${variableNameText(children[1])}`, prelude, children[at + 1], span);
  if (unread) {
    reportRecovered(new LessUnresolvedPreludeInterpolationError(span.start, end, atRule), state);
  }
  return atRule;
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
    return unknownAtRuleBlock(name, prelude !== null && isAny(prelude) ? prelude.src : prelude, body.rawBody);
  }
  if (!isBlockTail(body)) {
    return atRuleStatement(name, prelude);
  }
  const atRule = atRuleBlock(name, prelude, body.rules, body.extensions);
  return withSourceSpan(body.bodySpan === undefined ? atRule : withBodySpan(atRule, body.bodySpan), span);
}
