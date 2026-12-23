/* The parse state of a `style()` query in an at-rule prelude, and the `$` it decides the meaning of. */
import type { Span } from 'parseman';
import { any, interpolation } from '@jesscss/core/ast';
import type { Interpolation } from '@jesscss/core/ast';
import { JessBareVariableInterpolationError } from './parse-error.js';
import { reportRecovered } from './grammar-helpers.js';

/** The state inside a prelude's `style()` query, or its feature's value (`styleValue`). */
export function enterStyleQuery(state: unknown, styleValue: boolean): object {
  return typeof state === 'object' && state !== null ? { ...state, styleValue } : { styleValue };
}

/** Inside a prelude's `style()` query. */
export function isInStyleQuery(state: unknown): boolean {
  return typeof state === 'object' && state !== null && 'styleValue' in state;
}

/** A `$` that opens no `${…}`: text in a style feature's value (P38), else an error, kept as text (P45). */
export function bareDollarFrom(span: Span, state: unknown): Interpolation {
  const text = any('$');
  if (typeof state === 'object' && state !== null && 'styleValue' in state && state.styleValue === true) {
    return interpolation([{ lit: '$' }]);
  }
  reportRecovered(new JessBareVariableInterpolationError(span.start, span.end, text), state);
  return interpolation([{ ref: text, unquote: false }]);
}
