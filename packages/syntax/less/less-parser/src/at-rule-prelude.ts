/*
 * The prelude reductions a Less at-rule adds to CSS: bytes with each `@{…}` in them
 * resolved, and nothing else (ledger P2).
 */
import { any, interpolation, semanticGapText, withoutLineComments } from '@jesscss/core/ast';
import type { Any, Interpolation, ValueNode } from '@jesscss/core/ast';
import { appendInterpolationLiteral, isInterp, isInterpolationFact, isValueNode, lessTriviaEntryCount, lessTriviaEntryInsertIndex, requireToken, staticText } from './grammar-helpers.js';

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

/** A `@{…}` in prelude bytes: where it starts, how many bytes spell it, and what it reads. */
export interface PreludeHole {
  readonly at: number;
  readonly length: number;
  readonly ref: ValueNode;
}

/**
 * Prelude bytes as a prelude: line comments dropped, one space per gap, trimmed. A
 * `@{…}` makes it an interpolation over those bytes (ledger P2), and each is cut out
 * at the offset its token had, so bytes that only spell one stay text.
 */
export function preludeFromBytes(text: string, holes: readonly PreludeHole[], gluedComments = false): Any | Interpolation | null {
  const marks = holes.map(hole => hole.at);
  const bytes = semanticGapText(withoutLineComments(text, gluedComments, marks), marks).trimEnd();
  const start = bytes.length - bytes.trimStart().length;
  if (holes.length === 0) {
    return bytes === '' ? null : any(bytes.slice(start));
  }
  const parts: Interpolation['parts'] = [];
  let end = start;
  holes.forEach((hole, index) => {
    if (marks[index]! > end) {
      parts.push({ lit: bytes.slice(end, marks[index]) });
    }
    parts.push({ ref: hole.ref, unquote: true });
    end = marks[index]! + hole.length;
  });
  if (end < bytes.length) {
    parts.push({ lit: bytes.slice(end) });
  }
  return interpolation(parts);
}

/** A generic at-rule prelude ({@link preludeFromBytes}): its tokens, with a space for each trivia gap. */
export function atRulePreludeFrom(children: readonly unknown[], triviaLog: readonly number[]): Any | Interpolation | null {
  const gapBefore = new Set<number>();
  for (let index = 0; index < lessTriviaEntryCount(triviaLog); index += 1) {
    gapBefore.add(lessTriviaEntryInsertIndex(triviaLog, index));
  }
  const holes: PreludeHole[] = [];
  let text = '';
  const append = (child: unknown): void => {
    if (isPreludePieces(child)) {
      child.preludePieces.forEach(append);
    } else if (isInterpolationFact(child)) {
      holes.push({ at: text.length, length: child.src.length, ref: child.ref });
      text += child.src;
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

/** One media term from what is glued together: `scr@{s}` is one identifier, not two (css-syntax-3 §4.3.11). */
export function gluedTerm(children: readonly unknown[]): Interpolation {
  const parts: Interpolation['parts'] = [];
  for (const child of children) {
    if (isInterp(child)) {
      parts.push(...child.parts);
    } else if (isValueNode(child) && child.type !== 'Keyword') {
      parts.push({ ref: child, unquote: false });
    } else {
      appendInterpolationLiteral(parts, isValueNode(child) && child.type === 'Keyword' ? child.src : requireToken(child).value);
    }
  }
  return interpolation(parts);
}
