/* The parse state of a `style()` query in an at-rule prelude, and the `$` it decides the meaning of. */
import type { Span } from 'parseman';
import { any, interpolation, reportRecovered } from '@jesscss/core/ast';
import type { Interpolation } from '@jesscss/core/ast';
import { JessBareVariableInterpolationError, type JessRecoveredError } from './parse-error.js';

/** The parse state inside a `style()` query in a prelude, or, with `styleValue`, inside a feature's value there, which is text ({@link bareDollarFrom}). */
export function enterStyleQuery(state: unknown, styleValue: boolean): object {
  return typeof state === 'object' && state !== null ? { ...state, styleValue } : { styleValue };
}

/** Whether the parse is inside a `style()` query in a prelude ({@link enterStyleQuery}). */
export function isInStyleQuery(state: unknown): boolean {
  return typeof state === 'object' && state !== null && 'styleValue' in state;
}

/** A `$` that opens no `${…}` in a prelude function: an error at it, and the `$` kept as text (P45); text in a style feature's value (P38). */
export function bareDollarFrom(span: Span, state: unknown): Interpolation {
  const text = any('$');
  if (typeof state === 'object' && state !== null && 'styleValue' in state && state.styleValue === true) {
    return interpolation([{ lit: '$' }]);
  }
  reportRecovered<JessRecoveredError>(new JessBareVariableInterpolationError(span.start, span.end, text), state);
  return interpolation([{ ref: text, unquote: false }]);
}
