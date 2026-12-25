import { block, commaListWithComments, parenGroupBlock } from '@jesscss/core/ast';
import type { Block, ValueSlot } from '@jesscss/core/ast';
import type { FieldMap } from 'parseman';
import { isLessTerminalText, isLessValueSlotValue, lessParenFrom, separatorsFromFields } from './grammar-helpers.js';
import { separatorRawIndexes } from './trivia-layout.js';

/**
 * A value-position `Paren` whose items commas separate (`(1, 2)`,
 * `foo((c, d), e)`): the comma list `ValueList` builds, its separators'
 * comments kept as `ValueList` keeps them. The separators are the grammar's
 * `separator` captures; each item between them is read as a lone group's
 * content is, its math folded as a value's.
 */
function lessParenListFrom(children: readonly unknown[], rawChildren: readonly unknown[], fields: FieldMap, triviaLog: readonly number[], state: unknown): ValueSlot {
  const items: ValueSlot[] = [];
  let from = 0;
  for (const at of [...separatorRawIndexes(rawChildren, separatorsFromFields(fields)), children.length]) {
    items.push(lessParenFrom(children.slice(from, at), rawChildren.slice(from, at), state, true));
    from = at + 1;
  }
  return commaListWithComments(items, fields, triviaLog, state, isLessValueSlotValue);
}

/** A `(…)` group. In a `var()` fallback it may have `;` parts, as css's does. */
export function lessParenBlock(children: readonly unknown[], rawChildren: readonly unknown[], fields: FieldMap | undefined, triviaLog: readonly number[], state: unknown): Block {
  const at = children.findIndex(child => isLessTerminalText(child, ';'));
  const head = at < 0 ? children : children.slice(0, at);
  const value = fields?.separator === undefined
    ? lessParenFrom(head, rawChildren, state, false)
    : lessParenListFrom(head, rawChildren, fields, triviaLog, state);
  return at < 0 ? block(value) : parenGroupBlock([children[0], value, ...children.slice(at)]);
}
