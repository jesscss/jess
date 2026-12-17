/*
 * The prelude reductions a Less at-rule adds to CSS: bytes with each `@{…}` in them
 * resolved, and nothing else (ledger P2) but the variable in a `(name: value)` (ledger P7).
 */
import { any, interpolation, keyword, semanticGapText } from '@jesscss/core/ast';
import type { FieldMap, Span } from 'parseman';
import type { Any, Interpolation, Keyword, ValueNode } from '@jesscss/core/ast';
import { appendInterpolationLiteral, isAny, isInterp, isInterpolationFact, isValueNode, lessTriviaEntryCount, lessTriviaEntryInsertIndex, requireToken, staticText } from './grammar-helpers.js';

/** What a byte-prelude group, string or `url(…)` read: its tokens, and the `@{…}`s between them. */
interface PreludePieces {
  readonly preludePieces: readonly unknown[];
}

export function preludePiecesFrom(children: readonly unknown[]): PreludePieces {
  return { preludePieces: children };
}

function isPreludePieces(value: unknown): value is PreludePieces {
  return typeof value === 'object' && value !== null && 'preludePieces' in value;
}

/** A `@{…}` or a variable read in prelude bytes: where the one `@` that stands for it is, and what it reads. */
interface PreludeHole {
  readonly at: number;
  readonly ref: ValueNode;
  /** A `@{…}` writes a string without its quotes; a variable read keeps them. */
  readonly unquote: boolean;
}

/**
 * Prelude bytes as a prelude: one space per gap, trimmed. A
 * `@{…}` makes it an interpolation over those bytes (ledger P2), and each is cut out
 * at the offset its token had, so bytes that only spell one stay text.
 */
function preludeFromBytes(text: string, holes: readonly PreludeHole[]): Any | Interpolation | null {
  const marks = holes.map(hole => hole.at);
  const bytes = semanticGapText(text, marks).trimEnd();
  const start = bytes.length - bytes.trimStart().length;
  if (holes.length === 0) {
    return bytes === '' ? null : any(bytes.slice(start));
  }
  const parts: Interpolation['parts'] = [];
  let end = start;
  holes.forEach((hole, index) => {
    const at = marks[index]!;
    if (at > end) {
      parts.push({ lit: bytes.slice(end, at) });
    }
    parts.push({ ref: hole.ref, unquote: hole.unquote });
    end = at + 1;
  });
  if (end < bytes.length) {
    parts.push({ lit: bytes.slice(end) });
  }
  return interpolation(parts);
}

/** A generic at-rule prelude ({@link preludeFromBytes}): its tokens, with a space for each trivia gap. */
export function atRulePreludeFrom(
  children: readonly unknown[],
  _fields: FieldMap | undefined,
  _span: Span,
  _rawChildren: readonly unknown[],
  triviaLog: readonly number[]
): Any | Interpolation | null {
  const gapBefore = new Set<number>();
  for (let index = 0; index < lessTriviaEntryCount(triviaLog); index += 1) {
    gapBefore.add(lessTriviaEntryInsertIndex(triviaLog, index));
  }
  return preludeFromPieces(children, gapBefore);
}

function preludeFromPieces(children: readonly unknown[], gapBefore: ReadonlySet<number>): Any | Interpolation | null {
  const holes: PreludeHole[] = [];
  let text = '';
  const append = (child: unknown): void => {
    if (isPreludePieces(child)) {
      child.preludePieces.forEach(append);
    } else if (isInterpolationFact(child)) {
      holes.push({ at: text.length, ref: child.ref, unquote: true });
      text += '@';
    } else if (isValueNode(child)) {
      holes.push({ at: text.length, ref: child, unquote: false });
      text += '@';
    } else {
      text += staticText(child);
    }
  };
  children.forEach((child, index) => {
    text += gapBefore.has(index) ? ' ' : '';
    append(child);
  });
  return preludeFromBytes(text, holes);
}

/** The names between two commas of an `@layer` header, one space apart. */
export function layerNameFrom(children: readonly unknown[]): Keyword | Interpolation | null {
  const name = preludeFromPieces(children, new Set(children.keys()));
  return isAny(name) ? keyword(name.src) : name;
}

/** One media term from what is glued together: `scr@{s}` is one identifier, not two (css-syntax-3 §4.3.11). */
export function gluedTerm(children: readonly unknown[]): Interpolation {
  const parts: Interpolation['parts'] = [];
  for (const child of children) {
    const item = isPreludePieces(child) ? preludeFromPieces([child], new Set()) : child;
    if (isInterp(item)) {
      parts.push(...item.parts);
    } else if (!isValueNode(item)) {
      appendInterpolationLiteral(parts, requireToken(item).value);
    } else if (item.type === 'Keyword' || item.type === 'Any') {
      appendInterpolationLiteral(parts, item.src);
    } else {
      parts.push({ ref: item, unquote: false });
    }
  }
  return interpolation(parts);
}
