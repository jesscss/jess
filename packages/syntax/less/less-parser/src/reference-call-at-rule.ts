/*
 * What `ReferenceCallOrAtRule` builds when the token after its call head makes it
 * an at-rule: the head's bytes start the prelude and the rest continues it.
 */
import type { FieldMap, Span } from 'parseman';
import type { Any, AtRuleBlock, AtRuleStatement, ExtendInstruction, InterpPart, Interpolation, SourceSpan, Statement, UnknownAtRuleBlock, ValueNode } from '@jesscss/core/ast';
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
  piece.holes.set(sourceStartOf(ref), { ref, unquote });
}

/**
 * Finds the variables of a head piece by the rule `g.AtRulePreludeGroup` reads a later
 * group by: each `@{…}`, and a `@name` in the value of a `(name: value)` that is glued to
 * no name (ledger P7). All else is the bytes the author wrote, whatever the call reading
 * made of it, and a bare `@name` anywhere else is an error. A value may carry no span of
 * its own; the error then points at the piece. The values are visited as written.
 */
function readHead(value: unknown, piece: HeadPiece, group: HeadGroup): void {
  const { source, span } = piece;
  const before = (start: number): number => source.charCodeAt(start - span.start - 1);
  const visit = (child: unknown): void => readHead(child, piece, group);
  if (Array.isArray(value)) {
    value.forEach(visit);
    return;
  }
  if (typeof value !== 'object' || value === null) {
    return;
  }
  const past = (): void => {
    group.opening = 'past';
  };
  if (!isValueNode(value)) {
    /* An argument, a step of a chain, or a call that is no value. */
    if ('name' in value && typeof value.name === 'string' && ('spread' in value || ('kind' in value && value.kind === 'var'))) {
      rejectBareVariable(span.start, span.end, value.name);
    }
    Object.values(value).forEach(visit);
    past();
    return;
  }
  switch (value.type) {
    case 'Keyword':
      group.opening = group.opening === 'start' ? 'name' : 'past';
      return;
    case 'Interpolation':
      for (const part of value.parts) {
        if ('ref' in part && part.unquote) {
          addHole(piece, part.ref, true);
        } else if ('ref' in part) {
          visit(part.ref);
        }
      }
      group.opening = group.opening === 'start' ? 'name' : 'past';
      return;
    case 'Any':
      group.inValue ||= value.src === ':' && group.opening === 'name';
      piece.unread ||= holdsVariable(value.src, false);
      break;
    case 'Lookup':
    case 'Reference': {
      const start = sourceStartOf(value);
      if (start < 0 ? isVarRef(value) : source[start - span.start] === '@') {
        if (start < 0 || !group.inValue || before(start) === 0x40) {
          rejectBareVariable(start < 0 ? span.start : start, start < 0 ? span.end : sourceEndOf(value), isVarRef(value) ? value.name : source.slice(start - span.start + 1, sourceEndOf(value) - span.start));
        }
        const after = sourceEndOf(value) - span.start;
        if (isNameCode(before(start))) {
          /* Text, but a group reads the arguments of a call in it. */
          piece.unread ||= source.slice(start - span.start + 2, after).includes('@');
        } else {
          /* A `var()` fallback reads `@m[k]` as `@m` and text; a group reads the chain. */
          piece.unread ||= source[after] === '[' || source[after] === '(';
          addHole(piece, value, false);
        }
      } else if (value.type === 'Reference') {
        visit(value.base);
        visit(value.steps);
      }
      break;
    }
    case 'Url':
      /* Past no quote, a `url(…)` is text, and only `@{…}` is read in it. */
      if (isAny(value.value)) {
        piece.unread ||= holdsVariable(value.value.src, true);
      } else if (isInterpolation(value.value)) {
        for (const part of value.value.parts) {
          if ('lit' in part) {
            piece.unread ||= holdsVariable(part.lit, true);
          } else if (source[sourceStartOf(part.ref) - span.start + 1] === '{') {
            addHole(piece, part.ref, true);
          }
        }
      } else if (value.value.type === 'Quoted') {
        visit(value.value);
      }
      break;
    case 'Expression':
      visit(value.value);
      return;
    case 'Block':
    case 'FunctionCall':
      readHead(value.type === 'Block' ? value.value : value.args, piece, {
        inValue: group.inValue,
        opening: value.type === 'Block' && value.delimiter !== 'paren' ? 'past' : 'start'
      });
      break;
    case 'Branch':
      visit(value.condition);
      group.inValue ||= group.opening === 'name';
      visit(value.value);
      break;
    case 'Operation': {
      /* A `-` glued to an `@{…}` is part of the name, though the call reading negates it. */
      const name = value.operator === '*' && isInterpolation(value.right) ? value.right.parts.find(part => 'ref' in part) : undefined;
      if (name === undefined || !('ref' in name) || before(sourceStartOf(name.ref)) !== 0x2D) {
        visit(value.left);
      }
      if (value.operator === ':') {
        group.inValue ||= group.opening === 'name';
      }
      visit(value.right);
      return;
    }
    default:
      Object.values(value).forEach(visit);
  }
  past();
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
    let from = 0;
    for (const [start, hole] of [...piece.holes].sort(([a], [b]) => a - b)) {
      text += source.slice(from, start - pieceSpan.start);
      holes.push({ at: text.length, ...hole });
      text += '@';
      from = sourceEndOf(hole.ref) - pieceSpan.start;
    }
    text += source.slice(from);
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
